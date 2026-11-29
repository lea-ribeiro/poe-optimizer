'use client';

import type { GemGroup } from '@/lib/gem-analyzer';
import { diffGems } from '@/lib/gem-diff';

type Props = {
  gemGroups: GemGroup[];
  targetGemGroups: GemGroup[];
  isOpen: boolean;
  onToggle: () => void;
};

export default function SocketLinksSection({ gemGroups, targetGemGroups, isOpen, onToggle }: Props) {
  const hasTarget = targetGemGroups.length > 0;
  const { rows, extraCurrent, upgradeCount } = diffGems(gemGroups, targetGemGroups);

  return (
    <section className="bg-slate-900 rounded-3xl border border-slate-800 shadow-xl overflow-visible">
      <button
        onClick={onToggle}
        className="w-full p-8 flex justify-between items-center hover:bg-white/5 transition-colors rounded-t-3xl"
      >
        <div className="flex items-center gap-4 text-left">
          <div className="w-12 h-12 rounded-full bg-blue-600 flex items-center justify-center shadow-lg text-2xl">💎</div>
          <div>
            <h2 className="text-3xl font-black text-white uppercase tracking-tighter leading-none">Socket Links</h2>
            <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1">
              {hasTarget
                ? upgradeCount > 0
                  ? `${upgradeCount} gem improvement${upgradeCount !== 1 ? 's' : ''} available`
                  : 'All gems match target'
                : 'Gem Configuration'}
            </p>
          </div>
        </div>
        <span className="text-2xl text-slate-600">{isOpen ? '−' : '+'}</span>
      </button>

      {isOpen && (
        <div className="p-8 pt-0 animate-in slide-in-from-top-4 duration-500">
          {!hasTarget ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {gemGroups.map((group, idx) => (
                <div key={idx} className="bg-slate-950 border border-slate-800 rounded-2xl overflow-hidden">
                  <div className="px-4 py-3 bg-slate-900 border-b border-slate-800 flex justify-between items-center">
                    <span className="text-[10px] font-black text-amber-500 uppercase tracking-wider">{group.slot}</span>
                    <span className="text-[10px] font-black text-blue-500 uppercase">{group.links}L</span>
                  </div>
                  <div className="p-4 space-y-2">
                    {group.gems.map((gem, j) => (
                      <div key={j} className="flex justify-between items-center text-[11px]">
                        <span className="font-bold text-slate-200 truncate">{gem.name}</span>
                        <span className="text-slate-500 font-mono shrink-0 ml-2">{gem.level}/{gem.quality}%</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-0.5">
              <div className="grid grid-cols-[1fr_60px_60px_64px_56px] gap-2 px-3 pb-2 border-b border-slate-800">
                <span className="text-[9px] font-black text-slate-600 uppercase tracking-widest">Gem</span>
                <span className="text-[9px] font-black text-slate-600 uppercase tracking-widest text-center">Links</span>
                <span className="text-[9px] font-black text-slate-600 uppercase tracking-widest text-center">Level</span>
                <span className="text-[9px] font-black text-slate-600 uppercase tracking-widest text-center">Quality</span>
                <span className="text-[9px] font-black text-slate-600 uppercase tracking-widest text-right">Price</span>
              </div>

              {rows.map(({ tGem, cGem, levelUp, qualityUp, linksUp, missing }, idx) => {
                const anyChange = levelUp || qualityUp || linksUp || missing;
                return (
                  <div
                    key={idx}
                    className={`grid grid-cols-[1fr_60px_60px_64px_56px] gap-2 px-3 py-2 rounded-lg items-center ${
                      missing ? 'bg-red-950/10' : anyChange ? 'bg-amber-950/10' : ''
                    }`}
                  >
                    <span className={`text-[11px] font-bold truncate ${
                      missing ? 'text-red-400' : anyChange ? 'text-amber-300' : 'text-slate-500'
                    }`}>
                      {missing && '+ '}{tGem.name}
                    </span>

                    <div className="text-center">
                      {linksUp ? (
                        <span className="text-[10px] font-black text-amber-400 whitespace-nowrap">{cGem!.groupLinks}L→{tGem.groupLinks}L</span>
                      ) : missing ? (
                        <span className="text-[10px] font-black text-red-400">{tGem.groupLinks}L</span>
                      ) : (
                        <span className="text-[10px] text-slate-700">{tGem.groupLinks}L</span>
                      )}
                    </div>

                    <div className="text-center">
                      {levelUp ? (
                        <span className="text-[10px] font-black text-amber-400 whitespace-nowrap">{cGem!.level}→{tGem.level}</span>
                      ) : missing ? (
                        <span className="text-[10px] font-black text-red-400">{tGem.level}</span>
                      ) : (
                        <span className="text-[10px] text-slate-700">{cGem!.level}</span>
                      )}
                    </div>

                    <div className="text-center">
                      {qualityUp ? (
                        <span className="text-[10px] font-black text-amber-400 whitespace-nowrap">{cGem!.quality}%→{tGem.quality}%</span>
                      ) : missing ? (
                        <span className="text-[10px] font-black text-red-400">{tGem.quality}%</span>
                      ) : (
                        <span className="text-[10px] text-slate-700">{cGem!.quality}%</span>
                      )}
                    </div>

                    <div className="text-right">
                      {anyChange && (tGem.price ?? 0) > 1 && (
                        <span className="text-[9px] text-amber-500/70 font-mono whitespace-nowrap">~{Math.round(tGem.price!)}c</span>
                      )}
                    </div>
                  </div>
                );
              })}

              {extraCurrent.length > 0 && (
                <div className="mt-4 pt-4 border-t border-slate-800/60">
                  <p className="text-[9px] font-black text-slate-700 uppercase tracking-widest px-3 mb-1">
                    In your build · not in target
                  </p>
                  {extraCurrent.map((gem, idx) => (
                    <div key={idx} className="grid grid-cols-[1fr_60px_60px_64px_56px] gap-2 px-3 py-1.5 items-center opacity-30">
                      <span className="text-[11px] text-slate-400 truncate">{gem.name}</span>
                      <span className="text-[10px] text-slate-600 text-center">{gem.groupLinks}L</span>
                      <span className="text-[10px] text-slate-600 text-center">{gem.level}</span>
                      <span className="text-[10px] text-slate-600 text-center">{gem.quality}%</span>
                      <span />
                    </div>
                  ))}
                </div>
              )}

              {upgradeCount === 0 && (
                <p className="text-[11px] text-slate-600 italic text-center py-6">
                  All gems match or exceed the target setup.
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
