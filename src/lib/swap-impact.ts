/**
 * Turns headless-PoB stats (current build vs. current build with one target item equipped) into
 * a "how much stronger does this make me" summary used to rank upgrades by power per chaos.
 */
export type PobStats = Record<string, number>;

export type SwapImpact = {
  dpsPct: number;   // % change in PoB's CombinedDPS
  ehpPct: number;   // % change in PoB's TotalEHP
  /** Simple combined score: dpsPct + ehpPct. */
  power: number;
  warnings: string[];
};

export type SwapImpactState = {
  status: 'idle' | 'pending' | 'done' | 'error';
  error?: string;
  bySlot: Record<string, { impact?: SwapImpact; error?: string }>;
};

const pct = (after = 0, before = 0) => (before > 0 ? ((after - before) / before) * 100 : 0);

export function computeImpact(base: PobStats, swapped: PobStats): SwapImpact {
  const dpsPct = pct(swapped.CombinedDPS, base.CombinedDPS);
  const ehpPct = pct(swapped.TotalEHP, base.TotalEHP);
  const warnings: string[] = [];

  for (const el of ['Fire', 'Cold', 'Lightning']) {
    const b = base[`${el}Resist`], s = swapped[`${el}Resist`];
    if (b !== undefined && s !== undefined && s < b && s < 75) warnings.push(`${el} res ${Math.round(b)}% → ${Math.round(s)}%`);
  }
  const bSup = base.EffectiveSpellSuppressionChance, sSup = swapped.EffectiveSpellSuppressionChance;
  if (bSup !== undefined && sSup !== undefined && sSup < bSup && bSup > 0) {
    warnings.push(`Suppression ${Math.round(bSup)}% → ${Math.round(sSup)}%`);
  }
  for (const attr of ['Str', 'Dex', 'Int']) {
    const has = swapped[attr], req = swapped[`Req${attr}`];
    if (has !== undefined && req !== undefined && has < req && !(base[attr] < base[`Req${attr}`])) {
      warnings.push(`${attr} requirement unmet (${Math.round(has)}/${Math.round(req)})`);
    }
  }

  return { dpsPct, ehpPct, power: dpsPct + ehpPct, warnings };
}

export function formatPct(v: number) {
  if (Math.abs(v) < 0.5) return '±0%';
  return `${v > 0 ? '+' : '−'}${Math.abs(v) >= 10 ? Math.round(Math.abs(v)) : Math.abs(v).toFixed(1)}%`;
}
