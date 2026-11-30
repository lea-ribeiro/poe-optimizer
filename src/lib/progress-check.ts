/**
 * "Where am I?" for the levelling roadmap: compares a character mid-levelling with the roadmap made
 * from the goal build — which stage they're in, the passives to take next, passives that aren't in
 * the goal tree (respec later), and how their main links compare with the stage's.
 */
import type { TreeNodeMap } from './tree-data';
import type { ReverseStage, TreeNodeEntry } from './tree-engine';
import { GEM_STAGES, gemKey, type GemPlan } from './gem-plan';
import type { GemGroup } from './gem-analyzer';

export type ProgressReport = {
  level: number;
  stageIdx: number;
  /** Passive points the character has in the goal tree / the stage's target. */
  onPath: number;
  stageTarget: number;
  /** Roadmap passives up to the end of this stage that the character doesn't have yet, in roadmap order. */
  nextNotables: TreeNodeEntry[];
  nextMinor: number;
  /** True when everything up to this stage is taken: next* then come from the following stage. */
  aheadOfStage: boolean;
  /** Allocated passives that the goal tree doesn't use. */
  offPathNotables: TreeNodeEntry[];
  offPathMinor: number;
  gems?: {
    yourSkill?: string;
    stageSkill?: string;
    /** Gems the stage's main setup uses that the character's main group is missing. */
    missing: string[];
    /** Supports the character could already have that sit nowhere in the build. */
    available: string[];
  };
};

const isPassive = (n?: { type: string }) => !!n && n.type !== 'Ascendancy';
const isBig = (n: TreeNodeEntry) => n.type === 'Keystone' || n.type === 'Notable';

export function checkProgress(opts: {
  level: number;
  nodeIds: string[];
  className: string;
  mainSkill?: string;
  gemGroups: GemGroup[];
  stages: ReverseStage[];
  nodeMap: TreeNodeMap;
  plan?: GemPlan | null;
}): ProgressReport {
  const { level, nodeIds, stages, nodeMap, plan } = opts;
  const have = new Set(nodeIds);
  const goal = new Set(stages[stages.length - 1]?.cumulativeNodeIds ?? []);
  const stageIdx = Math.max(0, GEM_STAGES.findIndex(s => level <= s.maxLevel));
  const resolve = (id: string): TreeNodeEntry | null => (nodeMap[id] ? { id, ...nodeMap[id] } : null);

  // Roadmap order: each stage's new passives, in the order the roadmap takes them.
  const missingUpTo = (idx: number) => stages.slice(0, idx + 1).flatMap(s => s.newNodeIds)
    .filter(id => !have.has(id) && isPassive(nodeMap[id]))
    .map(resolve).filter((n): n is TreeNodeEntry => !!n);
  let pending = missingUpTo(stageIdx);
  const aheadOfStage = pending.length === 0 && stageIdx < stages.length - 1;
  if (aheadOfStage) pending = missingUpTo(stageIdx + 1);

  const onPath = nodeIds.filter(id => goal.has(id) && isPassive(nodeMap[id])).length;
  const stageTarget = (stages[stageIdx]?.cumulativeNodeIds ?? []).filter(id => isPassive(nodeMap[id])).length;
  const offPath = nodeIds.filter(id => !goal.has(id) && isPassive(nodeMap[id]))
    .map(resolve).filter((n): n is TreeNodeEntry => !!n);

  let gems: ProgressReport['gems'];
  const links = plan?.stages[stageIdx];
  if (links) {
    const mine = opts.gemGroups.find(g => g.gems.some(x => gemKey(x.name) === gemKey(opts.mainSkill ?? '')))
      ?? [...opts.gemGroups].sort((a, b) => b.links - a.links)[0];
    const mineKeys = new Set((mine?.gems ?? []).map(g => gemKey(g.name)));
    const everywhere = new Set(opts.gemGroups.flatMap(g => g.gems.map(x => gemKey(x.name))));
    gems = {
      yourSkill: opts.mainSkill,
      stageSkill: links.use[0]?.gem.name,
      missing: links.use.map(u => u.gem.name).filter(n => !mineKeys.has(gemKey(n))),
      available: Object.values(plan!.stageGems[stageIdx] ?? {})
        .filter((n, i, all) => all.indexOf(n) === i && !everywhere.has(gemKey(n)))
        .slice(0, 10),
    };
  }

  return {
    level,
    stageIdx,
    onPath,
    stageTarget,
    nextNotables: pending.filter(isBig).slice(0, 8),
    nextMinor: pending.filter(n => !isBig(n)).length,
    aheadOfStage,
    offPathNotables: offPath.filter(isBig),
    offPathMinor: offPath.filter(n => !isBig(n)).length,
    gems,
  };
}
