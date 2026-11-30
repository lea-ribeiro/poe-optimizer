'use client';

import { formatPct, type SwapImpact } from '@/lib/swap-impact';
import { impactVs, worthOf, type BuildAdviceState } from '@/lib/build-advice';

type Props = { state: BuildAdviceState };

const pctCls = (x: number) => (x >= 0.5 ? 'text-green-400' : x <= -0.5 ? 'text-red-400' : 'text-slate-500');

function Gains({ i }: { i: SwapImpact }) {
  return (
    <span className="font-black whitespace-nowrap">
      <span className={pctCls(i.dpsPct)}>{formatPct(i.dpsPct)} DPS</span>
      <span className="text-slate-600"> · </span>
      <span className={pctCls(i.ehpPct)}>{formatPct(i.ehpPct)} EHP</span>
    </span>
  );
}

/** Support gems of the main skill's link group: what each adds, and better ones to swap in. */
export default function GemAdviceSection({ state }: Props) {
  const a = state.data;
  if (state.status !== 'pending' && !a?.gems.supports.length) return null;
  const supports = a ? [...a.gems.supports].sort((x, y) => worthOf(x.stats, a.afterPlan).power - worthOf(y.stats, a.afterPlan).power) : [];

  return (
    <section className="bg-slate-900 rounded-3xl border border-sky-900/30 shadow-xl">
      <div className="p-8 space-y-5">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-full bg-sky-700 flex items-center justify-center shadow-lg text-2xl">💎</div>
          <div>
            <h2 className="text-3xl font-black text-white uppercase tracking-tighter leading-none">Support Gems</h2>
            <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1">
              {a?.gems.skill ? `${a.gems.skill} link, tested in your build` : 'Main skill link, tested in your build'}
            </p>
          </div>
        </div>
        {state.status === 'pending' && (
          <p className="text-[11px] text-sky-400/80 font-bold animate-pulse">Path of Building is trying every support gem that fits your main skill…</p>
        )}

        {a && a.gems.supports.length > 0 && (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <div className="p-5 bg-slate-950 rounded-2xl border border-white/5 space-y-2">
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">What each support adds (weakest first)</p>
              {supports.map(s => (
                <div key={s.name} className="flex justify-between gap-3 text-[12px]">
                  <span className="truncate text-slate-200">{s.name}<span className="text-slate-600"> · {s.level}/{s.quality}</span></span>
                  <span className="text-[11px] shrink-0"><Gains i={worthOf(s.stats, a.afterPlan)} /></span>
                </div>
              ))}
              <p className="text-[10px] text-slate-600 pt-1">Measured by switching that gem off in Path of Building{a.plan.steps.length > 0 ? ', with the tree plan applied' : ''}.</p>
            </div>

            <div className="p-5 bg-slate-950 rounded-2xl border border-sky-900/30 space-y-2">
              <p className="text-[10px] font-black text-sky-400 uppercase tracking-widest">Better supports</p>
              {a.gems.swaps.length === 0 ? (
                <p className="text-[12px] text-slate-400">No support gem beats the ones you use. Your link is already well chosen.</p>
              ) : a.gems.swaps.map(s => (
                <div key={s.add + s.remove} className="flex justify-between gap-3 text-[12px]">
                  <span className="min-w-0">
                    <span className="text-red-400/90">{s.remove}</span>
                    <span className="text-slate-600"> → </span>
                    <span className="font-bold text-green-400">{s.add}</span>
                    <span className="text-slate-600"> · {s.level}/{s.quality}</span>
                  </span>
                  <span className="text-[11px] shrink-0"><Gains i={impactVs(s.stats, a.afterPlan)} /></span>
                </div>
              ))}
              {a.gems.swaps.length > 0 && (
                <p className="text-[10px] text-slate-600 pt-1">
                  Each swap tested on its own{a.plan.steps.length > 0 ? ' (with the tree plan applied)' : ''} at the level shown and your gem&apos;s quality. Awakened and exceptional gems are included,
                  so check prices before buying.
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
