'use client';

import { useMemo, useState } from 'react';
import type { TreeNodeMap } from '@/lib/tree-data';
import { formatPct, type SwapImpact } from '@/lib/swap-impact';
import { impactVs, worthOf, oilName, plannedTreeIds, type BuildAdviceState } from '@/lib/build-advice';
import TreeDiagram from './TreeDiagram';

type Props = {
  state: BuildAdviceState;
  nodeMap: TreeNodeMap;
  currentIds: string[];
  onRetry: () => void;
};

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

const pts = (n: number) => `${n} pt${n === 1 ? '' : 's'}`;

export default function TreeAdviceSection({ state, nodeMap, currentIds, onRetry }: Props) {
  const [showTree, setShowTree] = useState(false);
  const a = state.data;
  const plannedIds = useMemo(() => (a ? plannedTreeIds(currentIds, a) : []), [a, currentIds]);
  // Hover text: the node's own stats from the tree data.
  const statsOf = (id: string) => nodeMap[id]?.stats?.join('\n');

  const valued = a?.removals.filter(r => !r.noValue).slice(0, 6) ?? [];
  const noValue = a?.removals.filter(r => r.noValue) ?? [];
  const moved = a ? a.plan.steps.reduce((s, st) => s + st.remove.reduce((t, r) => t + r.refund, 0), 0) : 0;
  const spentFree = a ? a.plan.steps.reduce((s, st) => s + st.cost, 0) - moved : 0;

  return (
    <section className="bg-slate-900 rounded-3xl border border-emerald-900/30 shadow-xl">
      <div className="p-8 space-y-5">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-full bg-emerald-700 flex items-center justify-center shadow-lg text-2xl">🌱</div>
          <div>
            <h2 className="text-3xl font-black text-white uppercase tracking-tighter leading-none">Tree Advice</h2>
            <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1">Passive changes, tested in your build</p>
          </div>
        </div>
        <p className="text-[12px] text-slate-400 max-w-3xl">
          Path of Building tries every passive within 8 points of your tree, every mastery choice, amulet anoints and every small branch you
          could refund, measuring each one in your build. No goal build needed.
        </p>

        {state.status === 'pending' && (
          <p className="text-[11px] text-emerald-400/80 font-bold animate-pulse">Path of Building is testing your passive tree, anoint and gems… (about 20 seconds)</p>
        )}
        {state.status === 'error' && (
          <div className="text-red-400 text-[12px] font-bold bg-red-900/10 border border-red-900/30 rounded-xl px-4 py-3 flex items-center gap-4">
            <span>Tree advice unavailable: {state.error}</span>
            <button onClick={onRetry} className="ml-auto text-[10px] uppercase tracking-widest text-slate-300 hover:text-white">Retry</button>
          </div>
        )}

        {a && (
          <div className="space-y-6">
            <p className="text-[11px] text-slate-400 font-bold">
              {a.points.used} / {a.points.available} passive points used
              {a.points.free > 0 && <span className="ml-2 px-2 py-0.5 rounded-full bg-amber-900/30 border border-amber-700/30 text-amber-400">{a.points.free} unspent</span>}
            </p>

            {/* ── Plan ── */}
            <div className="p-5 bg-slate-950 rounded-2xl border border-emerald-900/30 space-y-4">
              <div className="flex items-baseline gap-4 flex-wrap">
                <p className="text-[10px] font-black text-emerald-400 uppercase tracking-widest">Respec plan</p>
                {a.plan.stats && <span className="text-[13px]"><Gains i={impactVs(a.plan.stats, a.base)} /></span>}
                {a.plan.steps.length > 0 && (
                  <span className="text-[10px] text-slate-500 font-bold">
                    {spentFree > 0 && `${pts(spentFree)} unspent`}{spentFree > 0 && moved > 0 && ' + '}{moved > 0 && `${pts(moved)} moved`}
                  </span>
                )}
              </div>
              {a.plan.steps.length === 0 ? (
                <p className="text-[12px] text-slate-400">
                  No change found that is clearly stronger without giving up more than 5% DPS or EHP. By Path of Building&apos;s measure your tree is already efficient.
                </p>
              ) : (
                <>
                  <ol className="space-y-2">
                    {a.plan.steps.map((s, i) => (
                      <li key={s.id + i} className="flex gap-3 text-[12px]">
                        <span className="text-emerald-500 font-black w-5 shrink-0">{i + 1}.</span>
                        <div className="flex-1 min-w-0">
                          <p>
                            <span className="text-slate-400">Take </span>
                            <span className="font-bold text-green-400" title={statsOf(s.id)}>{s.name}</span>
                            <span className="text-slate-500"> ({pts(s.cost)})</span>
                            {s.remove.length > 0 && (
                              <>
                                <span className="text-slate-400"> · refund </span>
                                {s.remove.map((r, j) => (
                                  <span key={r.id} className="text-red-400/90" title={statsOf(r.id)}>
                                    {j > 0 && ', '}{r.name}{r.refund > 1 ? ` (${r.refund})` : ''}
                                  </span>
                                ))}
                              </>
                            )}
                          </p>
                        </div>
                        <span className="text-[11px] shrink-0 opacity-80"><Gains i={impactVs(s.stats, a.base)} /></span>
                      </li>
                    ))}
                  </ol>
                  <p className="text-[10px] text-slate-500">
                    Gains are cumulative: each step was tested with every earlier step applied. No step loses more than 5% DPS or EHP,
                    and passives Path of Building can&apos;t measure are never refunded.
                  </p>
                  <div className="flex gap-4 flex-wrap text-[10px] font-black uppercase tracking-widest">
                    <button onClick={() => setShowTree(v => !v)} className="text-slate-400 hover:text-slate-200">
                      {showTree ? 'Hide tree' : 'Show on tree'}
                    </button>
                    {a.plan.url && (
                      <a href={a.plan.url} target="_blank" rel="noopener noreferrer" className="text-blue-400/70 hover:text-blue-400"
                        title="The official passive tree with the whole plan applied. Path of Building can import this link too.">
                        ↗ Open planned tree
                      </a>
                    )}
                  </div>
                  {showTree && (
                    <div className="space-y-2">
                      <TreeDiagram nodeMap={nodeMap} currentIds={currentIds} targetIds={plannedIds} />
                      <p className="text-[10px] text-slate-500"><span className="text-green-400">Green</span> = take, <span className="text-red-400">red</span> = refund.</p>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {/* ── Next passives ── */}
              {a.adds.length > 0 && (
                <div className="p-5 bg-slate-950 rounded-2xl border border-white/5 space-y-2">
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                    Best next passives{a.plan.steps.length > 0 ? ' (after the plan)' : ''}
                  </p>
                  {a.adds.slice(0, 8).map(n => {
                    const i = impactVs(n.stats, a.afterPlan);
                    return (
                      <div key={n.id} className="flex justify-between gap-3 text-[12px]">
                        <span className="truncate" title={statsOf(n.id)}>
                          <span className={n.type === 'Notable' || n.type === 'Keystone' ? 'font-bold text-slate-200' : 'text-slate-400'}>{n.name}</span>
                          <span className="text-slate-600"> · {pts(n.cost)}</span>
                        </span>
                        <span className="text-[11px] shrink-0"><Gains i={i} /></span>
                      </div>
                    );
                  })}
                  <p className="text-[10px] text-slate-600 pt-1">
                    {a.plan.steps.length > 0 ? 'Each one measured on top of the plan. ' : ''}Point costs include the travel nodes to reach it.
                  </p>
                </div>
              )}

              {/* ── Masteries ── */}
              {a.masteries.length > 0 && (
                <div className="p-5 bg-slate-950 rounded-2xl border border-white/5 space-y-3">
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Masteries</p>
                  {a.masteries.slice(0, 6).map((m, k) => (
                    <div key={m.id + k} className="text-[12px] space-y-0.5">
                      <div className="flex justify-between gap-3">
                        <span className="font-bold text-amber-400/90">
                          {m.name}<span className="text-slate-600 font-normal"> · {m.cost === 0 ? 'switch' : pts(m.cost)}</span>
                        </span>
                        <span className="text-[11px] shrink-0"><Gains i={impactVs(m.stats, a.base)} /></span>
                      </div>
                      {m.from && <p className="text-[10px] text-slate-500 line-through">{m.from}</p>}
                      <p className="text-[11px] text-slate-300">{m.effect}</p>
                    </div>
                  ))}
                </div>
              )}

              {/* ── Anoint ── */}
              {(a.anoints.options.length > 0 || a.anoints.current.length > 0) && (
                <div className="p-5 bg-slate-950 rounded-2xl border border-white/5 space-y-3">
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Amulet anoint</p>
                  {a.anoints.current.length > 0 && (
                    <p className="text-[11px] text-slate-400">
                      Now: <span className="font-bold text-slate-200">{a.anoints.current.join(', ')}</span>
                      {a.anoints.withoutStats && (Math.abs(worthOf(a.anoints.withoutStats, a.afterPlan).power) < 0.05
                        ? <span className="ml-2 text-amber-400 font-bold">does nothing in this build (already allocated, or removed from the game?)</span>
                        : <span className="ml-2">worth <Gains i={worthOf(a.anoints.withoutStats, a.afterPlan)} /></span>)}
                    </p>
                  )}
                  {a.anoints.options.length === 0 ? (
                    <p className="text-[11px] text-slate-500">No anoint found that beats your current one.</p>
                  ) : a.anoints.options.slice(0, 5).map(o => (
                    <div key={o.id} className="text-[12px] space-y-0.5">
                      <div className="flex justify-between gap-3">
                        <span className="font-bold text-slate-200" title={statsOf(o.id)}>{o.name}</span>
                        <span className="text-[11px] shrink-0"><Gains i={impactVs(o.stats, a.afterPlan)} /></span>
                      </div>
                      <p className="text-[10px] text-slate-500">{o.oils.map(oilName).join(' + ')}</p>
                    </div>
                  ))}
                  {a.anoints.options.length > 0 && (
                    <p className="text-[10px] text-slate-600">
                      {a.anoints.current.length > 0 ? 'Gains include losing your current anoint. ' : ''}Tested with the anointed amulet equipped{a.plan.steps.length > 0 ? ' and the tree plan applied' : ''}.
                    </p>
                  )}
                </div>
              )}

              {/* ── Weakest points ── */}
              {valued.length > 0 && (
                <div className="p-5 bg-slate-950 rounded-2xl border border-white/5 space-y-2">
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Weakest points (cheapest to refund)</p>
                  {valued.map(r => (
                    <div key={r.id + r.refund} className="flex justify-between gap-3 text-[12px]">
                      <span className="truncate text-slate-300" title={statsOf(r.id)}>
                        {r.name}<span className="text-slate-600"> · {pts(r.refund)}</span>
                      </span>
                      <span className="text-[11px] shrink-0"><Gains i={impactVs(r.stats, a.base)} /></span>
                    </div>
                  ))}
                </div>
              )}

              {noValue.length > 0 && (
                <div className="p-5 bg-slate-950 rounded-2xl border border-white/5 space-y-2">
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Path of Building sees no value in</p>
                  <p className="text-[12px] text-slate-300">
                    {noValue.map((r, k) => <span key={r.id + k} title={statsOf(r.id)}>{k > 0 && ', '}{r.name}{r.refund > 1 ? ` (${r.refund})` : ''}</span>)}
                  </p>
                  <p className="text-[10px] text-slate-500">
                    Often utility it can&apos;t measure (instant warcries, flask or movement effects, ailment immunity…). Keep them
                    if they do something for you; otherwise they&apos;re free points to move.
                  </p>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
