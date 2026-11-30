'use client';

import { slotLabel } from '@/lib/slot-labels';
import { useState } from 'react';
import { TreeNodeMap } from '@/lib/tree-data';
import { ReverseStage } from '@/lib/tree-engine';
import { BuildArchetype } from '@/lib/pob-analyzer';
import { BuildItem } from '@/lib/item-analyzer';
import { GemGroup } from '@/lib/gem-analyzer';
import TreeDiagram from '@/components/TreeDiagram';
import type { GemPlan, GemAcquisition } from '@/lib/gem-plan';
import type { LevellingPob } from '@/lib/levelling-pob';
import { stageReminders, levellingUniquesFor, type BuildChoices } from '@/lib/levelling-tips';

export type LevellingPobState = { status: 'idle' | 'building' | 'ready' | 'error'; data?: LevellingPob; error?: string };

const fmtNum = (n?: number) => (n === undefined ? '?' : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : Math.round(n).toLocaleString());

function LevellingPobCard({ state }: { state?: LevellingPobState }) {
  const [copied, setCopied] = useState(false);
  if (!state || state.status === 'idle') return null;
  const copy = async () => {
    if (!state.data) return;
    try { await navigator.clipboard.writeText(state.data.code); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* clipboard blocked */ }
  };
  return (
    <div className="bg-slate-900 rounded-2xl border border-green-900/40 p-6 flex items-start justify-between gap-4 flex-wrap">
      <div className="space-y-1 max-w-2xl">
        <h3 className="text-sm font-black text-green-400 uppercase tracking-widest">Levelling PoB</h3>
        <p className="text-[11px] text-slate-400">
          This build rewritten for levelling: one loadout per stage below (passive tree, gem setup with the gem levels you&apos;d have
          then, and gear: levelling uniques for the campaign, the finished gear from maps on). In Path of Building: Import/Export
          Build → Import from code, then switch stages with the Loadout dropdown at the top. The character level there stays at the
          finished build&apos;s; set it to the stage&apos;s level to match the numbers below.
        </p>
        {state.status === 'building' && <p className="text-[11px] text-green-300 font-bold animate-pulse">Path of Building is writing the stages…</p>}
        {state.status === 'error' && <p className="text-[11px] text-red-400 font-bold">Couldn&apos;t build it: {state.error}</p>}
        {state.data && state.data.stages.some(s => s.stats) && (
          <div className="pt-2 space-y-1">
            <div className="flex flex-wrap gap-2">
              {state.data.stages.map((s, i) => s.stats && (
                <span key={s.title} className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-[10px]">
                  <span className="text-slate-500 font-bold">Stage {i + 1}{s.level ? ` · lvl ${s.level}` : ''}:</span>{' '}
                  <span className="text-red-300 font-bold">{fmtNum(s.stats.Life)} life</span>{' · '}
                  <span className="text-amber-300 font-bold">{fmtNum(s.stats.CombinedDPS)} DPS</span>
                </span>
              ))}
            </div>
            <p className="text-[10px] text-slate-500">
              Stages 1–3 use only the levelling uniques below and a plain white weapon, no rares: treat them as a floor, the gear you
              find adds on top. Stages 4–5 use the finished build&apos;s gear.
            </p>
          </div>
        )}
        {state.data && state.data.stages.some(s => s.missing.length) && (
          <p className="text-[10px] text-amber-400/80">
            Left out (Path of Building didn&apos;t recognise): {[...new Set(state.data.stages.flatMap(s => s.missing))].join(', ')}
          </p>
        )}
      </div>
      {state.data && (
        <button onClick={copy} className="px-4 py-2 text-[10px] font-black uppercase tracking-widest text-green-300 bg-green-900/20 hover:bg-green-900/40 border border-green-800/40 rounded-lg transition-colors shrink-0">
          {copied ? '✓ Copied' : 'Copy PoB code'}
        </button>
      )}
    </div>
  );
}

type Props = {
  className: string;
  ascendancyName: string;
  buildLevel: number;
  archetype: BuildArchetype;
  items: BuildItem[];
  gemGroups: GemGroup[];
  stages: ReverseStage[];
  nodeMap: TreeNodeMap;
  /** % DPS + % EHP each passive is worth to the finished build (from Path of Building). */
  nodeValues?: Record<string, number> | null;
  treeOrder?: 'pending' | 'value' | 'distance';
  gemPlan?: GemPlan | null;
  /** Bandit / pantheon picks from the PoB. */
  choices?: BuildChoices | null;
  levellingPob?: LevellingPobState;
  /** Rendered under the build overview (e.g. the progress check). */
  children?: React.ReactNode;
};

function ValueBadge({ v }: { v?: number }) {
  if (v === undefined || v < 0.5) return null;
  return <span className="text-[9px] font-black text-green-400 shrink-0" title="DPS + EHP this passive adds to the finished build">+{v >= 10 ? Math.round(v) : v.toFixed(1)}%</span>;
}

function GemChip({ g, dim }: { g: GemAcquisition; dim?: boolean }) {
  const cls = g.isSupport ? 'border-blue-800/40 text-blue-300' : 'border-amber-700/50 text-amber-300';
  return (
    <span title={g.how + (g.reqLevel ? ` · requires level ${g.reqLevel}` : '')}
      className={`px-2.5 py-1 rounded-lg border bg-slate-950 text-[11px] font-bold ${dim ? 'border-slate-800 text-slate-600' : cls}`}>
      {g.name}
    </span>
  );
}

const STAGE_RING = [
  'border-green-500/50',
  'border-blue-500/50',
  'border-purple-500/50',
  'border-amber-500/50',
  'border-red-500/50',
];
const STAGE_BG = [
  'bg-green-500/5',
  'bg-blue-500/5',
  'bg-purple-500/5',
  'bg-amber-500/5',
  'bg-red-500/5',
];
const STAGE_TEXT = [
  'text-green-400',
  'text-blue-400',
  'text-purple-400',
  'text-amber-400',
  'text-red-400',
];

export default function ReverseEngineerPanel({
  className,
  ascendancyName,
  buildLevel,
  archetype,
  items,
  gemGroups,
  stages,
  nodeMap,
  nodeValues,
  treeOrder = 'distance',
  gemPlan,
  choices,
  levellingPob,
  children,
}: Props) {
  const val = (id: string) => nodeValues?.[id];
  const byValue = <T extends { id: string }>(list: T[]) => nodeValues ? [...list].sort((a, b) => (val(b.id) ?? 0) - (val(a.id) ?? 0)) : list;
  const howByName = new Map((gemPlan?.shoppingList ?? []).map(g => [g.name.toLowerCase(), g.how]));
  const [selectedIdx, setSelectedIdx] = useState(0);

  const stage = stages[selectedIdx];
  const prevIds = selectedIdx > 0 ? stages[selectedIdx - 1].cumulativeNodeIds : [];
  const uniqueItems = items.filter(i => i.rarity === 'UNIQUE').sort(
    (a, b) => (b.estimatedPrice ?? 0) - (a.estimatedPrice ?? 0)
  );

  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      {/* Build Overview */}
      <div className="bg-slate-900 rounded-2xl border border-purple-900/30 p-6">
        <div className="flex items-center gap-4 mb-5">
          <div className="w-10 h-10 rounded-full bg-purple-700 flex items-center justify-center text-lg shrink-0">🔄</div>
          <div>
            <h2 className="text-xl font-black text-white uppercase tracking-tight">Leveling Roadmap</h2>
            <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-0.5">Reverse-engineered from level {buildLevel} endgame PoB</p>
          </div>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[
            { label: 'Class', value: className, sub: ascendancyName, subColor: 'text-purple-400' },
            { label: 'Main Skill', value: archetype.mainSkillName, sub: archetype.damageType, subColor: 'text-amber-400' },
            { label: 'Defense', value: archetype.defenseType, sub: archetype.isCrit ? 'Critical Strike' : 'Non-Crit', subColor: 'text-slate-400' },
            { label: 'Endgame DPS', value: `${(archetype.totalDPS / 1_000_000).toFixed(1)}M`, sub: 'Combined DPS', subColor: 'text-slate-400' },
          ].map(({ label, value, sub, subColor }) => (
            <div key={label} className="p-3 bg-slate-950 rounded-xl">
              <p className="text-[9px] text-slate-500 font-black uppercase tracking-wider">{label}</p>
              <p className="text-sm font-black text-white mt-0.5">{value}</p>
              {sub && <p className={`text-[10px] font-bold mt-0.5 ${subColor}`}>{sub}</p>}
            </div>
          ))}
        </div>
        {choices && (
          <div className="flex flex-wrap gap-x-6 gap-y-1 mt-4 text-[11px]">
            <span><span className="text-slate-500 font-bold">Bandits (Act 2):</span> <span className="text-white font-bold">{choices.bandit.label}</span> <span className="text-slate-500">({choices.bandit.benefit})</span></span>
            <span><span className="text-slate-500 font-bold">Pantheon:</span>{' '}
              {choices.pantheonMajor || choices.pantheonMinor
                ? <span className="text-white font-bold">{[choices.pantheonMajor, choices.pantheonMinor].filter(Boolean).join(' + ')}</span>
                : <span className="text-slate-500">not set in this PoB</span>}
            </span>
          </div>
        )}
      </div>

      <LevellingPobCard state={levellingPob} />
      {children}

      <p className={`text-[11px] font-bold ${treeOrder === 'pending' ? 'text-purple-300 animate-pulse' : 'text-slate-500'}`}>
        {treeOrder === 'pending' ? 'Path of Building is ranking every passive by how much it adds to the build…'
          : treeOrder === 'value' ? 'Passives are taken in order of value per point (DPS + EHP each one adds to the finished build, from Path of Building), always as a connected tree.'
          : 'Passives are taken nearest-first (Path of Building ranking unavailable).'}
      </p>

      {/* Stage Stepper */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {stages.map((s, idx) => {
          const isActive = idx === selectedIdx;
          const isEmpty = s.newNodeIds.length === 0;
          return (
            <button
              key={s.id}
              onClick={() => setSelectedIdx(idx)}
              disabled={isEmpty}
              className={`p-4 rounded-xl border text-left transition-all relative ${
                isActive
                  ? `${STAGE_RING[idx]} ${STAGE_BG[idx]}`
                  : isEmpty
                  ? 'border-slate-800 bg-slate-900/30 opacity-40 cursor-not-allowed'
                  : 'border-slate-700 bg-slate-900 hover:border-slate-500'
              }`}
            >
              <p className={`text-[9px] font-black uppercase tracking-widest ${isActive ? STAGE_TEXT[idx] : 'text-slate-500'}`}>
                Stage {idx + 1}
              </p>
              <p className={`text-[11px] font-black mt-0.5 leading-tight ${isActive ? 'text-white' : 'text-slate-400'}`}>
                {s.label}
              </p>
              <p className="text-[9px] text-slate-600 mt-1">{s.levelRange}</p>
              <p className={`text-[10px] font-bold mt-2 ${isActive ? STAGE_TEXT[idx] : 'text-slate-600'}`}>
                {isEmpty ? 'No new nodes' : `+${s.newNodeIds.length} nodes`}
              </p>
            </button>
          );
        })}
      </div>

      {/* Selected Stage Detail */}
      {stage && stage.newNodeIds.length > 0 && (
        <div className={`bg-slate-900 rounded-3xl border ${STAGE_RING[selectedIdx]} ${STAGE_BG[selectedIdx]} p-8 space-y-8`}>
          {/* Stage Header */}
          <div className="flex items-start justify-between flex-wrap gap-4">
            <div className="space-y-2">
              <h3 className={`text-2xl font-black uppercase tracking-tighter ${STAGE_TEXT[selectedIdx]}`}>
                {stage.label}
              </h3>
              <p className="text-slate-400 text-sm">{stage.levelRange}</p>
              {stage.labNote && (
                <div className="inline-flex items-center gap-2 px-3 py-1.5 bg-amber-500/10 border border-amber-500/30 rounded-full">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
                  <span className="text-amber-400 font-black text-[10px] uppercase tracking-widest">{stage.labNote}</span>
                </div>
              )}
              {stageReminders(selectedIdx, choices).map(r => (
                <p key={r} className="text-[11px] text-amber-200/80 font-bold">⚑ {r}</p>
              ))}
              {levellingPob?.data?.stages[selectedIdx]?.url && (
                <a href={levellingPob.data.stages[selectedIdx].url} target="_blank" rel="noreferrer"
                  className="inline-block text-[10px] font-black uppercase tracking-widest text-green-400 hover:text-green-300">
                  Open this stage&apos;s tree on pathofexile.com ↗
                </a>
              )}
            </div>
            <div className="text-right">
              <p className={`text-4xl font-black ${STAGE_TEXT[selectedIdx]}`}>{stage.cumulativeNodeIds.length}</p>
              <p className="text-[9px] text-slate-500 font-black uppercase tracking-wider">total nodes</p>
              <p className="text-[9px] text-slate-600 mt-1">+{stage.newNodeIds.length} this stage</p>
            </div>
          </div>

          {/* Node Breakdown */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {/* Keystones */}
            {stage.newKeystones.length > 0 && (
              <div className="space-y-3">
                <p className="text-[9px] font-black text-amber-500 uppercase tracking-widest border-b border-amber-500/10 pb-2">
                  Keystones
                </p>
                {stage.newKeystones.map(n => (
                  <div key={n.id} className="p-3 bg-amber-950/15 border border-amber-900/30 rounded-xl">
                    <p className="text-[12px] font-black text-amber-400 flex justify-between gap-2">{n.name}<ValueBadge v={val(n.id)} /></p>
                    {n.stats && (
                      <p className="text-[10px] text-slate-400 mt-1 leading-snug">{n.stats.join(' ')}</p>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Ascendancy */}
            {stage.newAscendancy.length > 0 && (
              <div className="space-y-3">
                <p className="text-[9px] font-black text-purple-500 uppercase tracking-widest border-b border-purple-500/10 pb-2">
                  Ascendancy
                </p>
                {stage.newAscendancy.map(n => (
                  <div key={n.id} className="p-3 bg-purple-950/15 border border-purple-900/30 rounded-xl flex items-start gap-3">
                    {n.spriteRect && (() => {
                      const r = n.spriteRect!;
                      const displaySize = 36;
                      const scale = displaySize / r.w;
                      return (
                        <div
                          style={{
                            backgroundImage: `url(/api/image-proxy?url=${encodeURIComponent(r.sheetUrl)})`,
                            backgroundPosition: `-${Math.round(r.x * scale)}px -${Math.round(r.y * scale)}px`,
                            backgroundSize: `${Math.round(r.sheetW * scale)}px ${Math.round(r.sheetH * scale)}px`,
                            width: displaySize,
                            height: displaySize,
                          }}
                          className="shrink-0 rounded overflow-hidden"
                          title={n.name}
                        />
                      );
                    })()}
                    <div className="min-w-0">
                      <p className="text-[12px] font-black text-purple-400">{n.name}</p>
                      {n.stats && (
                        <p className="text-[10px] text-slate-400 mt-1 leading-snug">{n.stats.join(' ')}</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Notables + Minor Count */}
            {(stage.newNotables.length > 0 || stage.minorCount > 0) && (
              <div className="space-y-2">
                <p className="text-[9px] font-black text-blue-500 uppercase tracking-widest border-b border-blue-500/10 pb-2">
                  Notables
                </p>
                {byValue(stage.newNotables).slice(0, 8).map(n => (
                  <div key={n.id} className="px-3 py-2 bg-blue-950/10 border border-blue-900/20 rounded-lg">
                    <p className="text-[11px] font-bold text-blue-300 flex justify-between gap-2">{n.name}<ValueBadge v={val(n.id)} /></p>
                    {n.stats && (
                      <p className="text-[9px] text-slate-500 mt-0.5 leading-snug line-clamp-1">{n.stats[0]}</p>
                    )}
                  </div>
                ))}
                {stage.newNotables.length > 8 && (
                  <p className="text-[10px] text-slate-500 px-1">+{stage.newNotables.length - 8} more notables</p>
                )}
                {stage.minorCount > 0 && (
                  <p className="text-[10px] text-slate-500 px-1 font-bold pt-1">
                    + {stage.minorCount} minor stat nodes along the path
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Gem setup for this stage */}
          {gemPlan && gemPlan.stages[selectedIdx] && (() => {
            const g = gemPlan.stages[selectedIdx];
            return (
              <div className="space-y-3">
                <p className="text-[9px] font-black text-slate-500 uppercase tracking-widest">Main skill links at this stage</p>
                <div className="flex flex-wrap gap-2 items-center">
                  {g.use.map(x => (
                    <span key={x.gem.name} className="inline-flex items-center gap-1">
                      <GemChip g={x.gem} />
                      {x.insteadOf && <span className="text-[9px] text-slate-500">(until {x.insteadOf})</span>}
                    </span>
                  ))}
                  {!g.use.length && <span className="text-[11px] text-slate-500">None of the main skill gems are available yet: level with another skill.</span>}
                </div>
                {selectedIdx === 0 && gemPlan.levelling && (
                  <p className="text-[11px] text-amber-300/90 font-bold">
                    Level with <span className="text-amber-300">{gemPlan.levelling.skill.name}</span> ({gemPlan.levelling.skill.how.charAt(0).toLowerCase() + gemPlan.levelling.skill.how.slice(1)})
                    {gemPlan.levelling.supports.length > 0 && <> linked to {gemPlan.levelling.supports.map(s => s.name).join(' + ')}</>}
                    , and switch to {gemPlan.mainSkill?.name} at {gemPlan.levelling.switchAt}.
                  </p>
                )}
                {g.later.length > 0 && (
                  <p className="text-[10px] text-slate-500">
                    Later: {g.later.map(x => `${x.gem.name} (${x.reason})`).join(' · ')}
                  </p>
                )}
              </div>
            );
          })()}

          {/* Tree Visualization */}
          <div className="space-y-2">
            <p className="text-[9px] font-black text-slate-500 uppercase tracking-widest">
              Passive Tree — Blue = allocated in previous stages · Green = allocate this stage
            </p>
            <TreeDiagram nodeMap={nodeMap} currentIds={prevIds} targetIds={stage.cumulativeNodeIds} />
          </div>
        </div>
      )}

      {/* Cheap uniques for levelling */}
      {gemPlan?.mainSkill && (
        <section className="bg-slate-900 rounded-2xl border border-slate-800 p-6 space-y-4">
          <div>
            <h3 className="text-sm font-black text-amber-500 uppercase tracking-widest">Levelling Uniques</h3>
            <p className="text-[10px] text-slate-500 mt-1">Cheap uniques commonly used in the campaign that suit a {gemPlan.mainSkill.tags?.filter(t => ['Spell', 'Attack', 'Minion', 'Bow', 'Melee', 'Projectile'].includes(t)).join(' / ').toLowerCase() || 'build like this'}. Usually cheap on trade.</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {levellingUniquesFor(gemPlan.mainSkill.tags).map(u => (
              <div key={u.name} className="p-3 bg-slate-950 rounded-xl border border-[#af6025]/20">
                <p className="text-[11px] font-black text-[#af6025]">{u.name} <span className="text-[9px] text-slate-500 uppercase font-bold">· {u.slot}</span></p>
                <p className="text-[10px] text-slate-400 mt-0.5">{u.why}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Key Unique Items */}
      {uniqueItems.length > 0 && (
        <section className="bg-slate-900 rounded-2xl border border-slate-800 p-6 space-y-4">
          <div>
            <h3 className="text-sm font-black text-amber-500 uppercase tracking-widest">Key Unique Items</h3>
            <p className="text-[10px] text-slate-500 mt-1">All uniques used in this endgame build, sorted by price</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {uniqueItems.map((item, i) => (
              <div key={i} className="p-3 bg-slate-950 rounded-xl border border-[#af6025]/20 flex items-center gap-3">
                {item.icon ? (
                  <img src={item.icon} alt={item.name} className="w-10 h-10 object-contain shrink-0" />
                ) : (
                  <div className="w-10 h-10 rounded bg-slate-800 border border-slate-700 shrink-0" />
                )}
                <div className="min-w-0">
                  <p className="text-[11px] font-black text-[#af6025] truncate">{item.name}</p>
                  <p className="text-[9px] text-slate-500 uppercase">{slotLabel(item.slot)}</p>
                  {item.estimatedPrice ? (
                    <p className="text-[10px] text-amber-500 font-bold mt-0.5">~{Math.round(item.estimatedPrice)}c</p>
                  ) : (
                    <p className="text-[10px] text-slate-600 mt-0.5">price unknown</p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Gems to pick up, act by act */}
      {gemPlan && gemPlan.shoppingList.length > 0 && (() => {
        const groups = new Map<string, GemAcquisition[]>();
        for (const g of gemPlan.shoppingList) {
          const key = g.kind === 'trade' ? 'Buy on trade' : g.kind === 'transfigured' ? 'Labyrinth (Divine Font) or trade' : `Act ${g.act}`;
          groups.set(key, [...(groups.get(key) ?? []), g]);
        }
        return (
          <section className="bg-slate-900 rounded-2xl border border-slate-800 p-6 space-y-4">
            <div>
              <h3 className="text-sm font-black text-blue-500 uppercase tracking-widest">Gems to pick up, act by act</h3>
              <p className="text-[10px] text-slate-500 mt-1">
                For a {className}: free quest rewards first, otherwise the cheapest vendor. From the PoE wiki.
                {gemPlan.mainSkill && <> Main skill <span className="text-amber-400 font-bold">{gemPlan.mainSkill.name}</span>: {gemPlan.mainSkill.how}{gemPlan.mainSkill.reqLevel ? ` (level ${gemPlan.mainSkill.reqLevel})` : ''}.</>}
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[...groups.entries()].map(([act, list]) => (
                <div key={act} className="bg-slate-950 rounded-xl border border-slate-800 p-4 space-y-2">
                  <p className="text-[10px] font-black text-amber-500 uppercase tracking-wider">{act}</p>
                  {list.map(g => (
                    <div key={g.name} className="text-[11px] leading-snug">
                      <span className={`font-bold ${g.isSupport ? 'text-blue-300' : 'text-amber-300'}`}>{g.name}</span>
                      {g.reqLevel ? <span className="text-slate-600"> · lvl {g.reqLevel}</span> : null}
                      <p className="text-[10px] text-slate-500">{g.how}</p>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </section>
        );
      })()}

      {/* Endgame Gem Setup */}
      {gemGroups.length > 0 && (
        <section className="bg-slate-900 rounded-2xl border border-slate-800 p-6 space-y-4">
          <div>
            <h3 className="text-sm font-black text-blue-500 uppercase tracking-widest">Endgame Gem Setup</h3>
            <p className="text-[10px] text-slate-500 mt-1">Final socket links from the PoB — build toward these during leveling</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {gemGroups.map((group, i) => (
              <div key={i} className="bg-slate-950 rounded-xl border border-slate-800 overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-900 border-b border-slate-800 flex justify-between items-center">
                  <p className="text-[10px] font-black text-amber-500 uppercase tracking-wider">{group.slot}</p>
                  <p className="text-[10px] font-black text-blue-500 uppercase">{group.links}L</p>
                </div>
                <div className="p-4 space-y-2">
                  {group.gems.map((gem, j) => (
                    <div key={j} className="py-1 border-b border-slate-800/50 last:border-0">
                      <div className="flex justify-between items-center text-[11px]">
                        <span className="font-bold text-slate-200 truncate">{gem.name}</span>
                        <span className="text-slate-500 font-mono shrink-0 ml-2">{gem.level}/{gem.quality}%</span>
                      </div>
                      <div className="flex justify-between items-center mt-0.5">
                        <span className="text-[9px] text-slate-600 truncate" title={howByName.get(gem.name.toLowerCase()) ?? gem.acquisition}>{howByName.get(gem.name.toLowerCase()) ?? gem.acquisition}</span>
                        {(gem.price ?? 0) > 0 && (
                          <span className="text-[9px] text-amber-500 font-bold shrink-0 ml-2">~{Math.round(gem.price!)}c</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
