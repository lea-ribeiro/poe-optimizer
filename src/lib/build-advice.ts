/**
 * Advice for a single build (no target needed), from headless Path of Building via
 * /api/build-advice: a verified passive respec plan, best next passives, mastery picks, the weakest
 * branches, the best amulet anoint and support gem swaps for the main link. With a target build,
 * its notables/keystones are passed as `focus` and valued too.
 */
import type { BuildAdvice } from './server/pob-engine';
import { computeImpact, type SwapImpact } from './swap-impact';

export type {
  BuildAdvice, TreeAdviceNode, TreeAdviceStep, TreeAdviceMastery, TreeAdviceRemoval, AnointOption, SupportValue, GemSwap,
} from './server/pob-engine';

export type BuildAdviceState = { status: 'idle' | 'pending' | 'done' | 'error'; data?: BuildAdvice; error?: string };

export async function fetchBuildAdvice(xml: string, focus: string[] = []): Promise<BuildAdvice> {
  const res = await fetch('/api/build-advice', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ xml, focus: focus.filter(id => /^\d+$/.test(id)) }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'build advice failed');
  return data as BuildAdvice;
}

/** % DPS / % EHP of `stats` compared with `ref` (e.g. a step vs the build as it is). */
export const impactVs = (stats: Record<string, number>, ref: Record<string, number>): SwapImpact => computeImpact(ref, stats);

/** What something you have adds: the build as it is vs the build without it. */
export const worthOf = (without: Record<string, number>, base: Record<string, number>): SwapImpact => computeImpact(without, base);

/** The build's passive ids once the whole plan is applied (for the tree picture). */
export function plannedTreeIds(currentIds: string[], advice: BuildAdvice): string[] {
  const removed = new Set(advice.plan.steps.flatMap(s => s.remove.flatMap(r => r.nodes)));
  const added = advice.plan.steps.flatMap(s => s.nodes);
  return [...currentIds.filter(id => !removed.has(id)), ...added.filter(id => !currentIds.includes(id))];
}

/** Value of each focus node (a target build's passive) in the current build, with its point cost. */
export function focusValues(advice: BuildAdvice | undefined): Record<string, SwapImpact & { cost: number }> {
  const out: Record<string, SwapImpact & { cost: number }> = {};
  for (const n of advice?.focus ?? []) out[n.id] = { ...impactVs(n.stats, advice!.base), cost: n.cost };
  return out;
}

/** "Teal Oil" from PoB's "TealOil". */
export const oilName = (o: string) => o.replace(/([a-z])([A-Z])/g, '$1 $2');
