/**
 * Levelling gem plan for the Reverse Engineer roadmap: where each of the build's gems comes from
 * (quest reward / vendor / labyrinth / trade, from the PoE wiki via /api/gem-sources), the earliest
 * act and level it's usable, which of the main skill's links you can run at each stage, and an
 * early skill of the same kind to level with until the main skill is available.
 */
import type { GemGroup } from './gem-analyzer';

export type GemReward = { act: number; quest: string; npc?: string; classes: string[] | null };
export type GemSource = { name?: string; reqLevel?: number; tags?: string[]; quest: GemReward[]; vendor: GemReward[] };
export type GemSources = Record<string, GemSource>;

export type GemAcquisition = {
  name: string;
  isSupport: boolean;
  reqLevel?: number;
  /** Wiki gem tags, e.g. ["Spell", "Projectile", "Cold"]. */
  tags?: string[];
  /** Earliest act it can be had; null = not from the campaign (drop-only, trade). */
  act: number | null;
  how: string;
  /** For transfigured / Vaal / Awakened gems: the base gem to use until you have this one. */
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
type Stage = typeof GEM_STAGES[number];

export async function fetchGemSources(): Promise<GemSources> {
  const res = await fetch('/api/gem-sources');
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'gem sources unavailable');
  return data.gems;
}

/** Comparable gem name: lowercase, without the " Support" suffix PoB leaves off. */
export const gemKey = (name: string) => name.toLowerCase().trim().replace(/ support$/, '');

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
  const isSupport = !!hit?.key.endsWith(' support') || / support$/i.test(name) || !!hit?.src.tags?.includes('Support');
  const reqLevel = hit?.src.reqLevel;
  const base = { name, isSupport, reqLevel, tags: hit?.src.tags };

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
        ...base, tags: base.tags ?? b.tags, reqLevel: reqLevel ?? b.reqLevel, act: Math.max(3, b.act ?? 3), kind: 'transfigured', baseGem: m[1],
        how: `Transfigured: use ${m[1]} (${b.how.charAt(0).toLowerCase() + b.how.slice(1)}), then transfigure it at the Labyrinth's Divine Font or buy it on trade`,
      };
    }
  }
  // Vaal gems: drop in the campaign; the normal version does the same job until you find one.
  const vaal = name.match(/^Vaal (.+)$/);
  if (vaal && lookup(sources, vaal[1])) {
    const b = acquireGem(vaal[1], cls, sources);
    return { ...base, tags: base.tags ?? b.tags, act: null, kind: 'trade', baseGem: vaal[1], how: `Vaal gem: drops while levelling or buy it on trade; use ${vaal[1]} until then` };
  }
  // Awakened supports: run the normal version until you can afford the awakened one.
  const aw = name.match(/^Awakened (.+)$/);
  if (aw && lookup(sources, aw[1])) {
    return { ...base, isSupport: true, act: null, kind: 'trade', baseGem: aw[1], how: `Endgame upgrade of ${aw[1]}: buy it on trade` };
  }
  return { ...base, act: null, kind: 'trade', how: 'Not a quest reward: drops only, buy it on trade' };
}

// ── Levelling skill ──────────────────────────────────────────────────────────────────────────

/** Skills that aren't a way to kill things while levelling. */
const NOT_A_LEVELLING_SKILL = ['Aura', 'Herald', 'Movement', 'Travel', 'Blink', 'Guard', 'Warcry', 'Curse', 'Mark', 'Hex',
  'Banner', 'Stance', 'Vaal', 'Trigger', 'Golem', 'Orb', 'Link', 'Support'];
/** Community-favourite campaign skills: a small nudge when several fit equally well. */
const FAVOURITES = new Set(['freezing pulse', 'rolling magma', 'arc', 'spark', 'fireball', 'ground slam', 'splitting steel',
  'galvanic arrow', 'caustic arrow', 'toxic rain', 'raise zombie', 'summon raging spirit', 'explosive trap', 'holy flame totem',
  'frost blades', 'molten strike', 'ice shot', 'burning arrow', 'sunder', 'lightning tendrils', 'ice nova', 'cleave']);
const ELEMENTS = ['Fire', 'Cold', 'Lightning', 'Physical', 'Chaos'];
const DELIVERY = ['Spell', 'Attack', 'Minion'];
/** A support with one of these tags only works on skills that have it too. */
const RESTRICTIVE = ['Spell', 'Attack', 'Minion', 'Projectile', 'AoE', 'Melee', 'Bow', 'Channelling', 'Strike', 'Slam'];

/** Rough "does this support work on that skill" from wiki tags (PoB knows exactly; the app only needs a sensible list). */
export function supportFits(support: GemAcquisition, skill: GemAcquisition): boolean {
  if (!support.tags || !skill.tags) return false;
  const have = new Set(skill.tags);
  return support.tags.filter(t => RESTRICTIVE.includes(t)).every(t => have.has(t));
}

/** True when the main skill (or its stand-in) only shows up after the first few levels. */
function arrivesLate(g: GemAcquisition) {
  return g.act === null || g.act > 1 || (g.reqLevel ?? 1) > 8;
}

/**
 * The best early skill to level with: same delivery (spell / attack / minion, bow / melee),
 * sharing the main skill's element and mechanics, free or cheap in Act 1–2 for this class.
 */
export function pickLevellingSkill(main: GemAcquisition, cls: string, sources: GemSources): GemAcquisition | null {
  const ref = main.tags?.length ? main : main.baseGem ? acquireGem(main.baseGem, cls, sources) : main;
  const tags = new Set(ref.tags ?? []);
  const delivery = DELIVERY.filter(t => tags.has(t));
  if (!delivery.length) return null;

  let best: { gem: GemAcquisition; score: number } | null = null;
  for (const [key, src] of Object.entries(sources)) {
    if (!src.tags || key === gemKey(main.name) || src.tags.some(t => NOT_A_LEVELLING_SKILL.includes(t))) continue;
    const t = new Set(src.tags);
    if (!delivery.every(d => t.has(d))) continue;
    if (tags.has('Attack') && (tags.has('Bow') !== t.has('Bow') || tags.has('Melee') !== t.has('Melee'))) continue;
    const gem = acquireGem(src.name ?? key, cls, sources);
    if (gem.act === null || gem.act > 2 || (gem.reqLevel ?? 1) > 16) continue;

    let score = 0;
    for (const x of t) {
      if (!tags.has(x) || DELIVERY.includes(x)) continue;
      score += ELEMENTS.includes(x) ? 3 : 1;
    }
    // A trap / mine / totem / brand plays very differently: only when the main skill is one too.
    for (const x of ['Trap', 'Mine', 'Totem', 'Brand']) if (t.has(x) && !tags.has(x)) score -= 3;
    if (FAVOURITES.has(key)) score += 2;
    if (gem.kind === 'quest') score += 0.5;
    // Usable from the very start matters most: every level you wait is played with something worse.
    score -= (gem.act - 1) * 2 + ((gem.reqLevel ?? 1) - 1) / 4;
    if (!best || score > best.score) best = { gem, score };
  }
  return best?.gem ?? null;
}

// ── Stages ───────────────────────────────────────────────────────────────────────────────────

export type StageGem = { gem: GemAcquisition; /** set when this is a stand-in for that gem */ insteadOf?: string };
export type StageLinks = {
  /** Gems in the main setup you can run at this stage (skill first), with stand-ins. */
  use: StageGem[];
  /** Main-setup gems not in use yet at this stage, with why (e.g. "level 31", "needs a 5-link"). */
  later: { gem: GemAcquisition; reason: string }[];
};

function notYetReason(g: GemAcquisition, s: Stage) {
  if (g.reqLevel && g.reqLevel > s.maxLevel) return `level ${g.reqLevel}`;
  if (g.kind === 'trade') return 'buy on trade';
  if (g.kind === 'transfigured') return 'Labyrinth';
  return g.act ? `Act ${g.act}` : 'later';
}

function availableAt(a: GemAcquisition, s: Stage) {
  const levelOk = (a.reqLevel ?? 1) <= s.maxLevel;
  if (a.kind === 'trade') return s.trade && levelOk;
  if (a.kind === 'transfigured') return s.lab && levelOk;
  return a.act !== null && a.act <= s.maxAct && levelOk;
}

export type LevellingSkill = {
  skill: GemAcquisition;
  /** Main-setup supports that also work on it and are available early. */
  supports: GemAcquisition[];
  /** e.g. "level 28 (Act 3: buy from Siosa…)" */
  switchAt: string;
};

export type GemPlan = {
  mainGroup?: GemGroup;
  mainSkill?: GemAcquisition;
  /** Set when the main skill arrives late enough that you want something else first. */
  levelling?: LevellingSkill;
  stages: StageLinks[];
  /**
   * Per stage: gemKey(gem in the build) → name of the gem to run at that stage (itself or its
   * stand-in). Gems missing from the map aren't available yet. Used to write the levelling PoB.
   */
  stageGems: Record<string, string>[];
  /** Every gem in the build, ordered by when you can get it. */
  shoppingList: GemAcquisition[];
};

export function buildGemPlan(groups: GemGroup[], mainSkillName: string, cls: string, sources: GemSources): GemPlan {
  const main = groups.find(g => g.gems.some(x => x.name.toLowerCase() === mainSkillName.toLowerCase()))
    ?? [...groups].sort((a, b) => b.links - a.links)[0];
  const mainGems = main ? main.gems.map(g => acquireGem(g.name, cls, sources)) : [];
  const skill = mainGems.find(g => g.name.toLowerCase() === mainSkillName.toLowerCase()) ?? mainGems.find(g => !g.isSupport);
  const supports = mainGems.filter(g => g !== skill);

  // The gem itself if available at this stage, else its base version (transfigured/Vaal/awakened) if that is.
  const pick = (g: GemAcquisition, s: Stage): StageGem | null => {
    if (availableAt(g, s)) return { gem: g };
    if (g.baseGem) {
      const b = acquireGem(g.baseGem, cls, sources);
      if (availableAt(b, s)) return { gem: b, insteadOf: g.name };
    }
    return null;
  };

  // Level with something else when the main skill (or its stand-in) only arrives later.
  let levelling: LevellingSkill | undefined;
  if (skill) {
    const firstUsable = GEM_STAGES.map(s => pick(skill, s)).find(Boolean)?.gem ?? skill;
    const lev = arrivesLate(firstUsable) ? pickLevellingSkill(skill, cls, sources) : null;
    if (lev) {
      levelling = {
        skill: lev,
        supports: supports.filter(sup => {
          const p = pick(sup, GEM_STAGES[0]);
          return p && supportFits(p.gem, lev);
        }).slice(0, GEM_STAGES[0].links - 1),
        switchAt: firstUsable.reqLevel
          ? `level ${firstUsable.reqLevel}${firstUsable.act ? ` (Act ${firstUsable.act})` : ''}`
          : firstUsable.act ? `Act ${firstUsable.act}` : 'when you can get it',
      };
    }
  }

  const stages: StageLinks[] = GEM_STAGES.map(s => {
    const later: StageLinks['later'] = [];
    const use: StageGem[] = [];
    let active: GemAcquisition | undefined;
    if (skill) {
      const p = pick(skill, s);
      if (p) { use.push(p); active = p.gem; }
      else {
        later.push({ gem: skill, reason: notYetReason(skill, s) });
        if (levelling) { use.push({ gem: levelling.skill, insteadOf: skill.name }); active = levelling.skill; }
      }
    }
    // Supports in the PoB's own order (usually most important first), up to the stage's link count.
    // While levelling with a different skill, only the supports that work on it.
    const onLevellingSkill = !!levelling && active === levelling.skill;
    for (const sup of supports) {
      const p = pick(sup, s);
      const fits = !onLevellingSkill || (p && supportFits(p.gem, levelling!.skill));
      if (p && fits && use.length < s.links) use.push(p);
      else later.push({ gem: sup, reason: !p ? notYetReason(sup, s) : !fits ? `once you switch to ${skill!.name}` : `needs a ${use.length + 1}-link` });
    }
    return { use, later };
  });

  const seen = new Set<string>();
  const shoppingList = groups.flatMap(g => g.gems)
    .filter(g => !seen.has(g.name.toLowerCase()) && seen.add(g.name.toLowerCase()))
    .map(g => acquireGem(g.name, cls, sources))
    .sort((a, b) => (a.act ?? 99) - (b.act ?? 99) || (a.reqLevel ?? 1) - (b.reqLevel ?? 1));
  if (levelling && !shoppingList.some(g => gemKey(g.name) === gemKey(levelling!.skill.name))) {
    shoppingList.unshift({ ...levelling.skill, how: `${levelling.skill.how} (levelling skill, until ${levelling.switchAt})` });
  }

  const stageGems = GEM_STAGES.map(s => {
    const m: Record<string, string> = {};
    for (const g of shoppingList) {
      const p = pick(g, s);
      if (p) m[gemKey(g.name)] = p.gem.name;
    }
    return m;
  });

  return { mainGroup: main, mainSkill: skill, levelling, stages, stageGems, shoppingList };
}
