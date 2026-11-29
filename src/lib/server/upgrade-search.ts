/**
 * Finds real trade listings worth testing as upgrades for one slot, and turns them into PoB item
 * text so the engine can measure each one in the player's build.
 *
 * PoB's "Find best" builds a weighted-sum search, but GGG only allows those for logged-in
 * accounts ("Query is too complex" otherwise, even with one stat). So we use PoB's per-mod scores
 * (pob-engine.ts#generateUpgradeQueries) to build two simpler "count" searches instead: items with
 * at least N of the slot's most valuable stats at decent rolls, cheapest first.
 *
 * Goes through rare-pricing.ts's global queue, so it shares GGG's per-IP rate limit with rare pricing.
 */
import crypto from 'crypto';
import { TRADE, queued, tradeFetch, cacheGet, cacheSet, toChaos, sleep, buildQuery, parsePoBItem, getStatIndex } from './rare-pricing';

const LISTINGS_TTL = 30 * 60 * 1000;
const MAX_LISTINGS = 10;

export type UpgradeListing = {
  id: string;
  name: string;          // e.g. "Doom Stride Two-Toned Boots"
  rarity: string;
  priceChaos: number;    // 0 when listed in a currency we can't convert
  amount: number;
  currency: string;
  whisper?: string;
  /** Sold through the trade site's instant buyout (no whisper needed). */
  instantBuyout?: boolean;
  itemString: string;    // PoB item text
};

export type UpgradeTier = { label: string; total: number; url: string };
export type UpgradeSearchResult = {
  tiers: UpgradeTier[];
  listings: (UpgradeListing & { tier: string })[];
};
export type UpgradeMod = { id: string; weight: number; meanStatDiff: number; invert?: boolean };

const RARITY_BY_FRAME: Record<number, string> = { 0: 'Normal', 1: 'Magic', 2: 'Rare', 3: 'Unique' };
// trade API influence keys → PoB's "<X> Item" line
const INFLUENCES: Record<string, string> = {
  shaper: 'Shaper', elder: 'Elder', crusader: 'Crusader', hunter: 'Hunter',
  redeemer: 'Redeemer', warlord: 'Warlord', searing: 'Searing Exarch', tangled: 'Eater of Worlds',
};

/** Strips GGG's inline markup, e.g. "<augmented>{+20%}" or "[Life|Maximum Life]". (PoB: escapeGGGString) */
function unGGG(text: string) {
  return text
    .replace(/<[^>]+>\{([^}]+)\}/g, '$1')
    .replace(/\[([^|\]]+)\]/g, '$1')
    .replace(/\[[^|]+\|([^|\]]+)\]/g, '$1');
}

/** Mod lines come as plain strings (classic API) or as { description, flags } objects (newer API). */
function modLines(list: any, tag = ''): string[] {
  if (!Array.isArray(list)) return [];
  return list.map((m: any) => {
    if (typeof m === 'string') return tag + unGGG(m);
    const flags = Object.entries(m?.flags || {}).filter(([, on]) => on).map(([k]) => `{${k}}`).join('');
    return tag + flags + unGGG(String(m?.description ?? ''));
  }).filter(l => l.trim().length > (tag.length));
}

/** Port of PoB's TradeQueryRequests:FetchResultBlock item → raw text conversion. */
export function listingToPoBItem(item: any): string {
  const lines: string[] = [];
  const rarity = item.rarity || RARITY_BY_FRAME[item.frameType] || 'Rare';
  lines.push(`Rarity: ${rarity}`);
  if (item.name) lines.push(unGGG(item.name));
  lines.push(unGGG(item.typeLine || item.baseType || ''));
  for (const p of item.properties || []) {
    const name = unGGG(String(p.name ?? ''));
    if (!name) continue;
    lines.push(p.values?.[0] ? `${name}: ${p.values[0][0]}` : name);
  }
  if (item.ilvl) lines.push(`Item Level: ${item.ilvl}`);
  if (Array.isArray(item.sockets) && item.sockets.length) {
    // Same-group sockets are linked ("-"), different groups separated by a space.
    let s = '';
    item.sockets.forEach((sock: any, i: number) => {
      if (i > 0) s += sock.group === item.sockets[i - 1].group ? '-' : ' ';
      s += sock.sColour;
    });
    lines.push(`Sockets: ${s}`);
  }
  const implicits = [
    ...modLines(item.enchantMods, '{enchant}'),
    ...modLines(item.scourgeMods, '{scourge}'),
    ...modLines(item.implicitMods),
  ];
  lines.push(`Implicits: ${implicits.length}`);
  lines.push(...implicits);
  lines.push(...modLines(item.fracturedMods, '{fractured}'));
  lines.push(...modLines(item.explicitMods));
  lines.push(...modLines(item.craftedMods, '{crafted}'));
  for (const [key, display] of Object.entries(INFLUENCES)) {
    if (item.influences?.[key] || item[key]) lines.push(`${display} Item`);
  }
  if (item.duplicated) lines.push('Mirrored');
  if (item.corrupted) lines.push('Corrupted');
  return lines.join('\n');
}

type RankedStat = { id: string; score: number; value: number };

// PoB maps single-element resists/attributes to the trade site's pseudo totals (TradeQueryGenerator.lua).
const PSEUDO: Record<string, string> = {
  '3372524247': 'pseudo.pseudo_total_fire_resistance',
  '4220027924': 'pseudo.pseudo_total_cold_resistance',
  '1671376347': 'pseudo.pseudo_total_lightning_resistance',
  '2923486259': 'pseudo.pseudo_total_chaos_resistance',
  '4080418644': 'pseudo.pseudo_total_strength',
  '3261801346': 'pseudo.pseudo_total_dexterity',
  '328541901': 'pseudo.pseudo_total_intelligence',
  '3299347043': 'pseudo.pseudo_total_life', // ours, not PoB's: lets life anchor and life weight line up
};

/** PoB's mod scores → the slot's most valuable trade stats, best first, with a mid-roll value. */
export function rankStats(mods: UpgradeMod[]): RankedStat[] {
  const best = new Map<string, RankedStat>();
  for (const m of mods) {
    if (m.invert || !(m.weight > 0) || !(m.meanStatDiff > 0) || m.id.includes('|')) continue;
    const hash = m.id.match(/stat_(\d+)/)?.[1];
    const id = (hash && PSEUDO[hash]) || m.id;
    const value = m.meanStatDiff / m.weight; // the roll PoB tested (mid-range for this slot)
    const prev = best.get(id);
    if (!prev || m.meanStatDiff > prev.score) best.set(id, { id, score: m.meanStatDiff, value });
  }
  return [...best.values()].sort((a, b) => b.score - a.score);
}

const ELE_RES = new Set(['pseudo.pseudo_total_fire_resistance', 'pseudo.pseudo_total_cold_resistance', 'pseudo.pseudo_total_lightning_resistance']);
type AnchorFilter = { id: string; value?: { min?: number; max?: number; option?: number } };

function rollFilter(s: RankedStat, rollFactor: number) {
  // Tiny values (gem levels, +1 charges) are just "has it"; others need a decent roll.
  return { id: s.id, ...(s.value >= 3 ? { value: { min: Math.floor(s.value * rollFactor) } } : {}) };
}

function baseQuery(base: any) {
  const q = structuredClone(base);
  delete q.filters?.misc_filters; // every filter costs complexity; mirrored items are rare anyway
  q.status = { option: 'securable' }; // instant buyout
  return q;
}

function countQuery(base: any, stats: RankedStat[], need: number, rollFactor: number) {
  const q = baseQuery(base);
  q.stats = [{ type: 'count', value: { min: Math.min(need, stats.length) }, filters: stats.map(s => rollFilter(s, rollFactor)) }];
  return q;
}

/**
 * The current item's values on the stats PoB rates important for this slot (≈85% of each, via
 * the rare pricer's mod → trade-stat mapping), so a candidate can't win by dropping what the
 * build relies on (e.g. the resistances keeping it capped).
 */
// Stats a replacement should never silently drop, even when PoB scores them low for this slot:
// losing them breaks resistance caps / life pools, and boots without movement speed feel awful.
const ALWAYS_KEEP = new Set([
  'pseudo.pseudo_total_life',
  'pseudo.pseudo_total_elemental_resistance',
  'pseudo.pseudo_total_chaos_resistance',
]);
const MOVEMENT_SPEED = 'explicit.stat_2250533757';

async function currentAnchors(currentRaw: string, slot: string, ranked: RankedStat[]): Promise<AnchorFilter[]> {
  const score = new Map(ranked.map(s => [s.id, s.score]));
  const { filters } = buildQuery(parsePoBItem(currentRaw), slot, await getStatIndex());
  const priority = (id: string) =>
    ALWAYS_KEEP.has(id) || (slot === 'Boots' && id === MOVEMENT_SPEED) ? 1e9 : score.get(id) ?? 0;
  return filters
    .map(f => {
      const hash = f.id.match(/stat_(\d+)/)?.[1];
      return { id: (hash && PSEUDO[hash]) || f.id, value: f.value };
    })
    .filter(f => f.value && priority(f.id) > 0)
    .sort((a, b) => priority(b.id) - priority(a.id))
    .slice(0, 5);
}

/**
 * Two searches per slot, cheapest first within the price cap PoB put in `base`:
 *  - "upgrade": keeps the current item's important stats (anchors) and adds at least one more
 *    of the slot's 6 most valuable stats at a decent roll;
 *  - "decent": any item with 3 of those 6 stats at ~60% rolls (covers weak or empty slots).
 */
export async function searchUpgrades(league: string, slot: string, base: any, mods: UpgradeMod[], currentRaw: string | undefined, divineRate: number): Promise<UpgradeSearchResult> {
  const ranked = rankStats(mods);
  const stats = ranked.slice(0, 6);
  if (!stats.length) throw new Error('Path of Building found no stats that would help in this slot');
  const anchors = currentRaw ? await currentAnchors(currentRaw, slot, ranked).catch(() => []) : [];

  const key = 'upg5|' + crypto.createHash('sha1').update(league + JSON.stringify(base?.filters) + JSON.stringify(stats) + JSON.stringify(anchors)).digest('hex');
  const cached = cacheGet(key, LISTINGS_TTL);
  if (cached) return cached;

  const searchUrl = `${TRADE}/search/${encodeURIComponent(league)}`;
  const search = (q: any) => queued(() => tradeFetch(searchUrl, {
    method: 'POST',
    body: JSON.stringify({ query: q, sort: { price: 'asc' } }),
  }));

  const tiers: UpgradeTier[] = [];
  const listings: UpgradeSearchResult['listings'] = [];
  const seen = new Set<string>();
  const upgradeQuery = () => {
    const anchored = new Set(anchors.map(a => a.id));
    const extra = stats.filter(s => !anchored.has(s.id) && !(ELE_RES.has(s.id) && anchored.has('pseudo.pseudo_total_elemental_resistance')));
    if (!anchors.length || !extra.length) return countQuery(base, stats, 4, 0.7); // nothing to anchor on: just ask for more
    const q = baseQuery(base);
    q.stats = [
      { type: 'and', filters: anchors },
      { type: 'count', value: { min: 1 }, filters: extra.map(s => rollFilter(s, 0.6)) },
    ];
    return q;
  };
  const plans: Array<[string, () => any]> = [
    ['upgrade', upgradeQuery],
    ['decent', () => countQuery(base, stats, 3, 0.6)],
  ];
  for (const [label, make] of plans) {
    // The broad "decent" search only earns its rate-limit cost when the anchored one comes up short.
    if (label === 'decent' && anchors.length && (tiers[0]?.total ?? 0) >= MAX_LISTINGS) continue;
    let res = await search(make());
    if (label === 'decent' && !res.total) res = await search(countQuery(base, stats, 2, 0.5)); // thin market
    const url = `https://www.pathofexile.com/trade/search/${encodeURIComponent(league)}/${res.id}`;
    tiers.push({ label, total: res.total ?? 0, url });
    const ids: string[] = (res.result || []).filter((id: string) => !seen.has(id)).slice(0, MAX_LISTINGS);
    if (!ids.length) continue;
    ids.forEach(id => seen.add(id));
    await sleep(350); // fetch has its own, looser limit
    for (const l of await fetchListings(ids, res.id, divineRate)) listings.push({ ...l, tier: label });
  }

  const result: UpgradeSearchResult = { tiers, listings };
  cacheSet(key, result);
  return result;
}

async function fetchListings(ids: string[], queryId: string, divineRate: number): Promise<UpgradeListing[]> {
  const fetched = await tradeFetch(`${TRADE}/fetch/${ids.join(',')}?query=${queryId}`);
  return (fetched.result || []).filter(Boolean).map((r: any) => {
    const item = r.item || {};
    const price = r.listing?.price || {};
    return {
      id: r.id,
      name: [unGGG(item.name || ''), unGGG(item.typeLine || '')].filter(Boolean).join(' '),
      rarity: item.rarity || RARITY_BY_FRAME[item.frameType] || 'Rare',
      priceChaos: toChaos(price, divineRate),
      amount: price.amount ?? 0,
      currency: price.currency ?? '',
      whisper: r.listing?.whisper,
      instantBuyout: r.listing?.fee != null || !r.listing?.whisper,
      itemString: listingToPoBItem(item),
    };
  });
}
