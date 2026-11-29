'use client';

import { useRef, useState } from 'react';
import type { BuildItem } from '@/lib/item-analyzer';
import { formatPct } from '@/lib/swap-impact';
import { findUpgrades, bestBuys, itemModLines, FoundSlot, FoundListing, FinderProgress } from '@/lib/upgrade-finder';
import { slotLabel } from '@/lib/slot-labels';

type Props = {
  xml: string;
  currentItems: BuildItem[];
  league: string;
  divineRate: number;
  defaultMaxDivine: number;
  results: FoundSlot[] | null;
  onResults: (r: FoundSlot[] | null) => void;
};

function price(l: FoundListing, divineRate: number) {
  return l.priceChaos >= divineRate ? `${(l.priceChaos / divineRate).toFixed(1)} div` : `${Math.round(l.priceChaos)}c`;
}
const pctCls = (x: number) => (x >= 0.5 ? 'text-green-400' : x <= -0.5 ? 'text-red-400' : 'text-slate-500');

function Gains({ l }: { l: FoundListing }) {
  return (
    <span className="font-black">
      <span className={pctCls(l.impact.dpsPct)}>{formatPct(l.impact.dpsPct)} DPS</span>
      <span className="text-slate-600"> · </span>
      <span className={pctCls(l.impact.ehpPct)}>{formatPct(l.impact.ehpPct)} EHP</span>
    </span>
  );
}

function PickCard({ f, rank, divineRate }: { f: FoundSlot; rank: number; divineRate: number }) {
  const [copied, setCopied] = useState(false);
  const [showMods, setShowMods] = useState(false);
  const best = f.picks[0];
  const alts = f.picks.slice(1, 4);
  const copyWhisper = async () => {
    if (!best.whisper) return;
    await navigator.clipboard.writeText(best.whisper);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div className="p-5 bg-slate-950 rounded-2xl border border-white/5 space-y-3">
      <div className="flex items-center gap-3 flex-wrap">
        <span className="text-amber-500 font-black">#{rank}</span>
        <span className="text-[11px] font-black text-slate-300 uppercase tracking-widest">{slotLabel(f.slot)}</span>
        <span className="ml-auto text-[13px] font-black text-amber-400">{price(best, divineRate)}</span>
      </div>
      <div className="flex items-center gap-2 flex-wrap text-[13px] font-bold">
        <span className="text-slate-500">{f.current?.name ?? 'Empty'}</span>
        <span className="text-slate-600">→</span>
        <span className="text-[#ffff77]">{best.name}</span>
      </div>
      <div className="flex items-baseline gap-4 flex-wrap text-[12px]">
        <Gains l={best} />
        <span className="text-[10px] text-slate-500 font-bold">{best.value.toFixed(best.value >= 10 ? 0 : 1)}% power per divine</span>
      </div>
      {best.impact.warnings.map(w => <p key={w} className="text-[10px] font-bold text-red-400/80">⚠ {w}</p>)}
      {showMods && (
        <ul className="text-[11px] text-slate-300 space-y-0.5 pl-4 list-disc">
          {itemModLines(best.itemString).map((m, i) => <li key={i}>{m}</li>)}
        </ul>
      )}
      <div className="flex gap-4 flex-wrap text-[10px] font-black uppercase tracking-widest">
        <button onClick={() => setShowMods(s => !s)} className="text-slate-400 hover:text-slate-200">{showMods ? 'Hide mods' : 'Show mods'}</button>
        {best.whisper && (
          <button onClick={copyWhisper} className="text-green-400/80 hover:text-green-300" title="Paste this in game chat to message the seller">
            {copied ? '✓ Copied' : 'Copy whisper'}
          </button>
        )}
        {best.instantBuyout && !best.whisper && (
          <span className="text-slate-500 normal-case tracking-normal font-bold">Instant buyout: buy it on the trade site</span>
        )}
        {f.searchUrl && (
          <a href={f.searchUrl} target="_blank" rel="noopener noreferrer" className="text-blue-400/70 hover:text-blue-400">↗ More like this</a>
        )}
      </div>
      {alts.length > 0 && (
        <div className="pt-2 border-t border-white/5 space-y-1">
          <p className="text-[9px] font-black text-slate-600 uppercase tracking-widest">Other options</p>
          {alts.map(a => (
            <div key={a.id} className="flex justify-between gap-3 text-[11px]">
              <span className="text-slate-400 truncate">{a.name}</span>
              <span className="shrink-0"><Gains l={a} /> <span className="text-amber-400/80 font-black ml-2">{price(a, divineRate)}</span></span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function FindUpgradesSection({ xml, currentItems, league, divineRate, defaultMaxDivine, results, onResults }: Props) {
  const [maxDiv, setMaxDiv] = useState(defaultMaxDivine);
  const [progress, setProgress] = useState<FinderProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cancelled = useRef(false);
  const running = progress !== null;

  const run = async () => {
    cancelled.current = false;
    setError(null);
    onResults(null);
    try {
      const found = await findUpgrades({
        xml, league, divineRate, maxPriceDivine: maxDiv, currentItems,
        onProgress: setProgress, isCancelled: () => cancelled.current,
      });
      if (!cancelled.current) onResults(found);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setProgress(null);
    }
  };

  const buys = results ? bestBuys(results) : [];
  const noGain = results ? results.filter(f => !f.picks.length) : [];

  const progressText = !progress ? '' :
    progress.stage === 'weights' ? 'Path of Building is working out which stats matter most for each slot…' :
    progress.stage === 'search' ? `Searching the trade site: ${slotLabel(progress.slot)} (${progress.done + 1}/${progress.total})…` :
    `Testing ${progress.listings} listings in your build with Path of Building…`;

  return (
    <section className="bg-slate-900 rounded-3xl border border-green-900/30 shadow-xl">
      <div className="p-8 space-y-5">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-full bg-green-700 flex items-center justify-center shadow-lg text-2xl">🛒</div>
          <div>
            <h2 className="text-3xl font-black text-white uppercase tracking-tighter leading-none">Find Upgrades</h2>
            <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1">Real trade listings, tested in your build</p>
          </div>
        </div>
        <p className="text-[12px] text-slate-400 max-w-3xl">
          Path of Building works out which stats are worth the most in each gear slot. Then the trade site is searched for items
          that keep what your current item gives and add more of those stats. Finally, every listing found is equipped in your
          build to measure the real gain. No goal build needed. Takes about a minute.
        </p>
        <div className="flex items-center gap-3 flex-wrap">
          <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest">Max price per item</label>
          <input type="number" min="0.5" step="0.5" value={maxDiv} disabled={running}
            onChange={e => setMaxDiv(Math.max(0.5, Number(e.target.value) || 0.5))}
            className="w-20 bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white text-xs focus:outline-none focus:border-green-500/50" />
          <span className="text-[10px] text-slate-500 font-bold">divine</span>
          {!running ? (
            <button onClick={run} disabled={!xml || !league}
              className="px-5 py-2.5 bg-green-700 hover:bg-green-600 disabled:opacity-50 text-white text-[11px] font-black uppercase tracking-widest rounded-xl transition-colors">
              {results ? 'Search again' : 'Find upgrades'}
            </button>
          ) : (
            <button onClick={() => { cancelled.current = true; }}
              className="px-5 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-black uppercase tracking-widest rounded-xl">
              Cancel
            </button>
          )}
        </div>
        {running && <p className="text-[11px] text-green-400/80 font-bold animate-pulse">{progressText}</p>}
        {error && <p className="text-red-400 text-[12px] font-bold bg-red-900/10 border border-red-900/30 rounded-xl px-4 py-3">{error}</p>}

        {results && (
          <div className="space-y-4">
            {buys.length ? (
              <>
                <p className="text-[10px] font-black text-green-500 uppercase tracking-widest">Best buys, ranked by power per divine</p>
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                  {buys.map((f, i) => <PickCard key={f.slot} f={f} rank={i + 1} divineRate={divineRate} />)}
                </div>
              </>
            ) : (
              <p className="text-[12px] text-slate-400">No listing under {maxDiv} div beat your current gear. Try a higher max price.</p>
            )}
            {noGain.length > 0 && (
              <p className="text-[11px] text-slate-500">
                No upgrade found under {maxDiv} div for: {noGain.map(f => `${slotLabel(f.slot)}${f.error ? ` (${f.error})` : f.checked ? ` (${f.checked} checked)` : ''}`).join(', ')}.
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
