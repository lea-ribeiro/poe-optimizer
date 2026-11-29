/**
 * Ranks the gear slots where the target build differs, shared by the sidebar's Optimization Gaps
 * list and the exported report.
 *
 * When headless-PoB results exist, slots are ranked by power per divine (PoB %DPS + %EHP divided by
 * price); slots PoB couldn't simulate fall back to a "how different is the item" heuristic.
 */
import type { BuildItem, ModComparison } from './item-analyzer';
import type { SwapImpact, SwapImpactState } from './swap-impact';

export type GearSlot = {
  slot: string;
  current?: BuildItem;
  target?: BuildItem;
  isMatched: boolean;
  upgrades: ModComparison[];
};

export type RankedGap = {
  gear: GearSlot;
  /** 3 = critical (new item / unique swap / 4+ missing mods), 2 = priority, 1 = minor upgrade. */
  priority: 1 | 2 | 3;
  impact?: SwapImpact;
  /** % power per divine; null when not simulated. */
  value: number | null;
};

export function gapPriority(g: GearSlot): 1 | 2 | 3 {
  const missingCount = g.upgrades.filter(u => u.type === 'Missing').length;
  const isTargetUnique = (g.target?.rarity ?? '').toUpperCase() === 'UNIQUE';
  if (!g.current || isTargetUnique || missingCount >= 4) return 3;
  if (missingCount >= 2) return 2;
  return 1;
}

/** Free/unpriced items count as 0.1 div so they still rank by raw power. */
export function powerPerDivine(impact: SwapImpact, priceChaos: number | undefined, divineRate: number) {
  return impact.power / Math.max(0.1, (priceChaos || 0) / divineRate);
}

export function rankGaps(
  gearComparison: GearSlot[],
  impacts: SwapImpactState['bySlot'],
  divineRate: number,
  budgetDivine = 0,
): RankedGap[] {
  const budgetChaos = budgetDivine * divineRate;
  return gearComparison
    .filter(g => !g.isMatched && g.target)
    .filter(g => budgetDivine === 0 || !g.target?.estimatedPrice || g.target.estimatedPrice <= budgetChaos)
    .map(g => {
      const impact = impacts[g.slot]?.impact;
      return {
        gear: g,
        priority: gapPriority(g),
        impact,
        value: impact ? powerPerDivine(impact, g.target?.estimatedPrice, divineRate) : null,
      };
    })
    .sort((a, b) => {
      // Simulated upgrades first, best value first; un-simulated ones keep the old heuristic.
      const va = a.value, vb = b.value;
      if (va !== null || vb !== null) {
        if (va === null) return 1;
        if (vb === null) return -1;
        if ((va > 0) !== (vb > 0)) return va > 0 ? -1 : 1;
        // Gains: best value per divine. Losses: per-divine math would favour cheap losses, so
        // order those by raw power instead (least harmful first).
        if (va > 0 && va !== vb) return vb - va;
        if (va <= 0 && a.impact!.power !== b.impact!.power) return b.impact!.power - a.impact!.power;
      }
      if (a.priority !== b.priority) return b.priority - a.priority;
      return (b.gear.target?.estimatedPrice || 0) - (a.gear.target?.estimatedPrice || 0);
    });
}
