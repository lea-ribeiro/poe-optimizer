/**
 * Levelling gem plan for the Reverse Engineer roadmap: where each of the build's gems comes from
 * (quest reward / vendor / labyrinth / trade, from the PoE wiki via /api/gem-sources), the earliest
 * act and level it's usable, and which of the main skill's links you can run at each stage.
 */
import type { GemGroup } from './gem-analyzer';

export type GemReward = { act: number; quest: string; npc?: string; classes: string[] | null };
export type GemSource = { reqLevel?: number; quest: GemReward[]; vendor: GemReward[] };
export type GemSources = Record<string, GemSource>;

export type GemAcquisition = {
  name: string;
  isSupport: boolean;
  reqLevel?: number;
  /** Earliest act it can be had; null = not from the campaign (drop-only, trade). */
  act: number | null;
  how: string;
  /** For transfigured gems: the base gem to use until you can transfigure it. */
  baseGem?: string;
  kind: 'quest' | 'vendor' | 'transfigured' | 'trade';
};

/** Campaign stages of the roadmap (same order as tree-engine's STAGE_DEFS). */
export const GEM_STAGES = [
  { maxAct: 3, maxLevel: 28, links: 3, lab: false, trade: false },
  { maxAct: 6, maxLevel: 45, links: 4, lab: true, trade: false },
  { maxAct: 10, maxLevel: 68, links: 4, lab: true, trade: false },
  { maxAct: 10, maxLevel: 90, links: 5, lab: true, trade: true },
  { maxAct: 10, maxLevel: 100, links: 6, lab: true, trade: true },
];

export async function fetchGemSources(): Promise<GemSources> {
  const res = await fetch('/api/gem-sources');
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'gem sources unavailable');
  return data.gems;
}

function lookup(sources: GemSources, name: string): { key: string; src: GemSource } | null {
  const n = name.toLowerCase().trim();
  for (const key of [n, `${n} support`, n.replace(/ support$/, '')]) {
    if (sources[key]) return { key, src: sources[key] };
  }
  return null;
}

function earliest(rewards: GemReward[], cls: string) {
  return rewards
    .filter(r => r.act > 0 && (!r.classes || r.classes.includes(cls)))
    .sort((a, b) => a.act - b.act)[0];
}

export function acquireGem(name: string, cls: string, sources: GemSources): GemAcquisition {
  const hit = lookup(sources, name);
  const isSupport = !!hit?.key.endsWith(' support') || / support$/i.test(name);
  const reqLevel = hit?.src.reqLevel;
  const base = { name, isSupport, reqLevel };

  if (hit) {
    const q = earliest(hit.src.quest, cls);
    const v = earliest(hit.src.vendor, cls);
    if (q && (!v || q.act <= v.act)) {
      return { ...base, act: q.act, kind: 'quest', how: `Act ${q.act} quest reward: ${q.quest}` };
    }
    if (v) {
      return { ...base, act: v.act, kind: 'vendor', how: `Act ${v.act}: buy from ${v.npc ?? 'vendor'} after "${v.quest}"` };
    }
  }

  // Transfigured gems ("Arc of Surging"): get the base gem, then the Labyrinth's Divine Font.
  const m = name.match(/^(.+?) of [A-Z][\w']*( [\w']+)*$/);
  if (m) {
    const baseHit = lookup(sources, m[1]);
    if (baseHit && (baseHit.src.quest.length || baseHit.src.vendor.length)) {
      const b = acquireGem(m[1], cls, sources);
      return {
        ...base, reqLevel: reqLevel ?? b.reqLevel, act: Math.max(3, b.act ?? 3), kind: 'transfigured', baseGem: m[1],
        how: `Transfigured: use ${m[1]} (${b.how.charAt(0).toLowerCase() + b.how.slice(1)}), then transfigure it at the Labyrinth's Divine Font or buy it on trade`,
      };
    }
  }
  // Awakened supports: run the normal version until you can afford the awakened one.
  const aw = name.match(/^Awakened (.+)$/);
  if (aw && lookup(sources, aw[1])) {
    return { ...base, isSupport: true, act: null, kind: 'trade', baseGem: aw[1], how: `Endgame upgrade of ${aw[1]}: buy it on trade` };
  }
  return { ...base, act: null, kind: 'trade', how: 'Not a quest reward: drops only, buy it on trade' };
}

export type StageGem = { gem: GemAcquisition; /** set when this is a stand-in for that gem */ insteadOf?: string };
export type StageLinks = {
  /** Gems in the main setup you can run at this stage (skill first), with stand-ins. */
  use: StageGem[];
  /** Main-setup gems not in use yet at this stage, with why (e.g. "level 31", "needs a 5-link"). */
  later: { gem: GemAcquisition; reason: string }[];
};

function notYetReason(g: GemAcquisition, s: typeof GEM_STAGES[number]) {
  if (g.reqLevel && g.reqLevel > s.maxLevel) return `level ${g.reqLevel}`;
  if (g.kind === 'trade') return 'buy on trade';
  if (g.kind === 'transfigured') return 'Labyrinth';
  return g.act ? `Act ${g.act}` : 'later';
}

function availableAt(a: GemAcquisition, s: typeof GEM_STAGES[number]) {
  const levelOk = (a.reqLevel ?? 1) <= s.maxLevel;
  if (a.kind === 'trade') return s.trade && levelOk;
  if (a.kind === 'transfigured') return s.lab && levelOk;
  return a.act !== null && a.act <= s.maxAct && levelOk;
}

export type GemPlan = {
  mainGroup?: GemGroup;
  mainSkill?: GemAcquisition;
  stages: StageLinks[];
  /** Every gem in the build, ordered by when you can get it. */
  shoppingList: GemAcquisition[];
};

export function buildGemPlan(groups: GemGroup[], mainSkillName: string, cls: string, sources: GemSources): GemPlan {
  const main = groups.find(g => g.gems.some(x => x.name.toLowerCase() === mainSkillName.toLowerCase()))
    ?? [...groups].sort((a, b) => b.links - a.links)[0];
  const mainGems = main ? main.gems.map(g => acquireGem(g.name, cls, sources)) : [];
  const skill = mainGems.find(g => g.name.toLowerCase() === mainSkillName.toLowerCase()) ?? mainGems.find(g => !g.isSupport);
  const supports = mainGems.filter(g => g !== skill);

  // The gem itself if available at this stage, else its base version (transfigured/awakened) if that is.
  const pick = (g: GemAcquisition, s: typeof GEM_STAGES[number]): StageGem | null => {
    if (availableAt(g, s)) return { gem: g };
    if (g.baseGem) {
      const b = acquireGem(g.baseGem, cls, sources);
      if (availableAt(b, s)) return { gem: b, insteadOf: g.name };
    }
    return null;
  };

  const stages: StageLinks[] = GEM_STAGES.map(s => {
    const later: StageLinks['later'] = [];
    const use: StageGem[] = [];
    if (skill) {
      const p = pick(skill, s);
      if (p) use.push(p); else later.push({ gem: skill, reason: notYetReason(skill, s) });
    }
    // Supports in the PoB's own order (usually most important first), up to the stage's link count.
    for (const sup of supports) {
      const p = pick(sup, s);
      if (p && use.length < s.links) use.push(p);
      else later.push({ gem: sup, reason: p ? `needs a ${use.length + 1}-link` : notYetReason(sup, s) });
    }
    return { use, later };
  });

  const seen = new Set<string>();
  const shoppingList = groups.flatMap(g => g.gems)
    .filter(g => !seen.has(g.name.toLowerCase()) && seen.add(g.name.toLowerCase()))
    .map(g => acquireGem(g.name, cls, sources))
    .sort((a, b) => (a.act ?? 99) - (b.act ?? 99) || (a.reqLevel ?? 1) - (b.reqLevel ?? 1));

  return { mainGroup: main, mainSkill: skill, stages, shoppingList };
}
