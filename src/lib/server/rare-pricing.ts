/**
 * Prices non-unique items (rares, cluster jewels, viscera) from live GGG trade listings of
 * *similar* items: the item's mods become trade stat filters at ~85% of its own values, and the
 * estimate is the median of the cheapest instant-buyout listings.
 *
 * Server-only: GGG's trade API has strict per-IP limits (search: 5/10s, 15/60s, 30/300s; going
 * over locks you out for up to 30 min), so every search goes through one global queue here, and
 * results are cached in memory + on disk so a dev-server restart doesn't re-spend searches.
 */
import fs from 'fs';
import path from 'path';

export const TRADE = 'https://www.pathofexile.com/api/trade';
const HEADERS = {
  'User-Agent': 'poe-optimizer-local/1.0',
  'Accept': 'application/json',
  'Content-Type': 'application/json',
};
const CACHE_FILE = path.join(process.cwd(), '.cache', 'trade-prices.json');
const PRICE_TTL = 2 * 60 * 60 * 1000;
const STATS_TTL = 24 * 60 * 60 * 1000;
const MIN_FACTOR = 0.85;
export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// ── Rate limiting ────────────────────────────────────────────────────────────
let windows = [{ n: 4, ms: 10_000 }, { n: 13, ms: 60_000 }, { n: 27, ms: 300_000 }];
const searchTimes: number[] = [];
let blockedUntil = 0;
let chain: Promise<unknown> = Promise.resolve();

function syncLimits(res: Response) {
  // Only learn from *search* responses: /fetch has its own, much looser policy
  // ("trade-fetch-request-limit", 12 per 4s) and adopting it would let searches run too fast.
  const policy = res.headers.get('x-rate-limit-policy');
  if (policy && policy !== 'trade-search-request-limit') return;
  // e.g. "5:10:60,15:60:300,30:300:1800" (max hits : period s : lockout s) + current state.
  const rules = res.headers.get('x-rate-limit-ip');
  const state = res.headers.get('x-rate-limit-ip-state');
  if (rules) {
    windows = rules.split(',').map(r => {
      const [n, s] = r.split(':').map(Number);
      return { n: Math.max(1, n - 1), ms: s * 1000 };
    }).filter(w => w.ms <= 600_000);
  }
  if (state) {
    // If GGG has counted more hits than we know about (e.g. after a restart), pad our log.
    const now = Date.now();
    for (const part of state.split(',')) {
      const [hits, s] = part.split(':').map(Number);
      const known = searchTimes.filter(t => now - t < s * 1000).length;
      for (let i = known; i < hits && s <= 600; i++) searchTimes.push(now);
    }
  }
}

export function queued<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(async () => {
    for (;;) {
      if (Date.now() < blockedUntil) throw new RateLimitError(blockedUntil);
      const now = Date.now();
      let wait = 0;
      for (const w of windows) {
        const inWin = searchTimes.filter(t => now - t < w.ms).sort((a, b) => a - b);
        if (inWin.length >= w.n) wait = Math.max(wait, inWin[inWin.length - w.n] + w.ms - now + 100);
      }
      if (!wait) break;
      await sleep(wait);
    }
    searchTimes.push(Date.now());
    while (searchTimes.length > 200) searchTimes.shift();
    return fn();
  });
  chain = run.catch(() => {});
  return run;
}

export class RateLimitError extends Error {
  constructor(public until: number) {
    super(`GGG trade API rate limit hit; retry in ${Math.ceil((until - Date.now()) / 1000)}s`);
  }
}

export async function tradeFetch(url: string, init?: RequestInit): Promise<any> {
  const res = await fetch(url, { ...init, headers: HEADERS, cache: 'no-store' });
  syncLimits(res);
  if (res.status === 429) {
    const retry = parseInt(res.headers.get('retry-after') || '60');
    blockedUntil = Date.now() + retry * 1000;
    throw new RateLimitError(blockedUntil);
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.error?.message || `trade API ${res.status}`);
  return json;
}

// ── Disk-backed cache ────────────────────────────────────────────────────────
type CacheEntry = { ts: number; value: any };
let diskCache: Record<string, CacheEntry> | null = null;

export function cacheGet(key: string, ttl: number) {
  if (!diskCache) {
    try { diskCache = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')); } catch { diskCache = {}; }
  }
  const hit = diskCache![key];
  return hit && Date.now() - hit.ts < ttl ? hit.value : undefined;
}

export function cacheSet(key: string, value: any) {
  diskCache = diskCache || {};
  diskCache[key] = { ts: Date.now(), value };
  try {
    fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
    fs.writeFileSync(CACHE_FILE, JSON.stringify(diskCache));
  } catch { /* cache is best-effort */ }
}

// ── Trade stat index ─────────────────────────────────────────────────────────
type StatRef = { id: string; option?: number };
type StatIndex = Map<string, Map<string, StatRef>>; // group -> normalized text -> stat

let statIndex: StatIndex | null = null;

export async function getStatIndex(): Promise<StatIndex> {
  if (statIndex) return statIndex;
  let data = cacheGet('__stats', STATS_TTL);
  if (!data) {
    const res = await fetch(`${TRADE}/data/stats`, { headers: HEADERS });
    data = await res.json();
    cacheSet('__stats', data);
  }
  const index: StatIndex = new Map();
  for (const group of data.result ?? []) {
    const m = new Map<string, StatRef>();
    for (const e of group.entries ?? []) {
      // Option stats come as "enchant.stat_3948993189|10" with the option's own text.
      const [id, opt] = String(e.id).split('|');
      const ref: StatRef = opt ? { id, option: Number(opt) } : { id };
      const key = e.text.toLowerCase();
      if (!m.has(key)) m.set(key, ref);
    }
    index.set(group.id, m);
  }
  statIndex = index;
  return index;
}

// ── PoB item parsing ─────────────────────────────────────────────────────────
type ModLine = { text: string; tag: 'implicit' | 'explicit' | 'crafted' | 'fractured' | 'enchant' };
export type ParsedItem = {
  rarity: string; name: string; baseType: string; itemLevel: number; links: number;
  corrupted: boolean; mods: ModLine[];
};

const META = /^(Unique ID|Item Level|Quality|Sockets|LevelReq|Radius|Limited to|Cluster Jewel Skill|Cluster Jewel Node Count|Selected Variant|Has Alt Variant|Catalyst|CatalystQuality|Talisman Tier|Prefix|Suffix|Requires|League|Source|Variant|Evasion|Armour|Energy Shield|Ward|ArmourBasePercentile|EvasionBasePercentile|EnergyShieldBasePercentile|Has Variants|Foulborn|Implicits)\b.*:/i;
const FLAGS = /^(Corrupted|Mirrored|Split|Synthesised Item|Fractured Item|Shaper Item|Elder Item|Crusader Item|Redeemer Item|Hunter Item|Warlord Item|Searing Exarch Item|Eater of Worlds Item|Unidentified)$/i;

export function parsePoBItem(raw: string): ParsedItem {
  const lines = raw.split('\n').map(l => l.trim()).filter(Boolean);
  const rarity = (lines.find(l => /^Rarity:/i.test(l))?.split(':')[1] || '').trim().toUpperCase();
  const body = lines.filter(l => !/^Rarity:/i.test(l) && !/^Item Class:/i.test(l));
  const twoNames = rarity === 'RARE' || rarity === 'UNIQUE';
  const name = body[0] || '';
  const baseType = twoNames ? body[1] || '' : name;
  const itemLevel = parseInt(raw.match(/Item Level:\s*(\d+)/)?.[1] || '0');
  const sockets = raw.match(/Sockets:\s*([RGBWA\- ]+)/)?.[1] || '';
  const links = Math.max(0, ...sockets.trim().split(' ').map(g => (g ? g.split('-').length : 0)));
  const implicitCount = parseInt(raw.match(/Implicits:\s*(\d+)/)?.[1] || '0');
  const start = body.findIndex(l => /^Implicits:/.test(l));
  const mods: ModLine[] = [];
  if (start >= 0) {
    body.slice(start + 1).forEach((l, i) => {
      if (META.test(l) || FLAGS.test(l)) return;
      const crafted = /\{crafted\}/.test(l);
      const fractured = /\{fractured\}/.test(l);
      const text = l.replace(/\{[^}]*\}/g, '').replace(/\s*\((implicit|crafted|fractured|enchant)\)$/, '').trim();
      if (!text) return;
      const tag: ModLine['tag'] = i < implicitCount ? (crafted ? 'enchant' : 'implicit')
        : crafted ? 'crafted' : fractured ? 'fractured' : 'explicit';
      mods.push({ text, tag });
    });
  }
  return { rarity, name, baseType, itemLevel, links, corrupted: /^Corrupted$/m.test(raw), mods };
}

// ── Query building ───────────────────────────────────────────────────────────
type Filter = { id: string; value?: { min?: number; max?: number; option?: number }; label: string; weight: number };

const LOCAL_SLOTS = /^(Weapon|Offhand|Weapon Swap|Offhand Swap|Helmet|Body Armour|Gloves|Boots)$/;
// Mods that rarely move a rare's price; left out so the search isn't over-constrained.
const LOW_VALUE = /Rarity of Items|Light Radius|Stun |Stun$|Reflects|Thorns|Knockback|Accuracy Rating|Quantity of Items|reduced Attribute Requirements|Flask Charges gained|Life gained (for each|on Kill)|Mana gained (for each|on Kill)/i;

function numbers(text: string) {
  return (text.match(/-?\d+(\.\d+)?/g) || []).map(Number);
}
function template(text: string) {
  return text.replace(/-?\d+(\.\d+)?/g, '#').toLowerCase();
}

function lookup(index: StatIndex, groups: string[], text: string, preferLocal: boolean): { ref: StatRef; negate: boolean } | null {
  const exact = text.toLowerCase();
  const tmpl = template(text);
  // Also try templating only the first number: some stats keep fixed numbers in their text
  // ("#% chance to Unnerve Enemies for 4 seconds on Hit").
  const firstOnly = text.replace(/-?\d+(\.\d+)?/, '#').toLowerCase();
  const variants: Array<[string, boolean]> = [[exact, false], [tmpl, false], [firstOnly, false]];
  if (tmpl.startsWith('+')) variants.push([tmpl.slice(1), false]);
  else variants.push(['+' + tmpl, false]);
  // GGG lists "reduced"/"less" mods under their "increased"/"more" stat with a negative value.
  if (/ reduced /.test(tmpl)) variants.push([tmpl.replace(' reduced ', ' increased '), true]);
  if (/ less /.test(tmpl)) variants.push([tmpl.replace(' less ', ' more '), true]);
  for (const g of groups) {
    const m = index.get(g);
    if (!m) continue;
    for (const [v, negate] of variants) {
      if (preferLocal && m.has(v + ' (local)')) return { ref: m.get(v + ' (local)')!, negate };
      if (m.has(v)) return { ref: m.get(v)!, negate };
    }
  }
  return null;
}

const RES = /^\+?(\d+)% to (all Elemental|Fire|Cold|Lightning|Chaos|Fire and Cold|Fire and Lightning|Cold and Lightning|Fire and Chaos|Cold and Chaos|Lightning and Chaos) Resistances?$/i;

export function buildQuery(item: ParsedItem, slot: string, index: StatIndex) {
  const filters: Filter[] = [];
  const unmatched: string[] = [];
  let ele = 0, chaos = 0, life = 0;
  const preferLocal = LOCAL_SLOTS.test(slot);

  for (const mod of item.mods) {
    const r = mod.text.match(RES);
    if (r) {
      const v = Number(r[1]);
      const kinds = r[2].toLowerCase();
      if (kinds === 'all elemental') ele += 3 * v;
      else for (const k of kinds.split(' and ')) { if (k === 'chaos') chaos += v; else ele += v; }
      continue;
    }
    const lifeMatch = mod.text.match(/^\+(\d+) to maximum Life$/);
    if (lifeMatch) { life += Number(lifeMatch[1]); continue; }
    if (LOW_VALUE.test(mod.text)) continue;

    const groups = mod.tag === 'implicit' ? ['implicit', 'enchant']
      : mod.tag === 'enchant' ? ['enchant', 'implicit', 'crafted']
      : mod.tag === 'crafted' ? ['crafted', 'explicit']
      : mod.tag === 'fractured' ? ['fractured', 'explicit']
      : ['explicit'];
    const hit = lookup(index, groups, mod.text, preferLocal);
    if (!hit) { unmatched.push(mod.text); continue; }
    const nums = numbers(mod.text);
    const f: Filter = { id: hit.ref.id, label: mod.text, weight: mod.tag === 'implicit' ? 1 : 2 };
    if (hit.ref.option !== undefined) f.value = { option: hit.ref.option };
    else if (nums.length && !/^1 Added Passive Skill is/.test(mod.text)) {
      const raw = nums.length >= 2 && /^Adds /.test(mod.text) ? (nums[0] + nums[1]) / 2 : nums[0];
      const v = hit.negate ? -raw : raw;
      // Only constrain the "good" direction. Small integers (+1 gem level, +1 totem, jewel
      // socket counts) must match exactly, and a cluster's passive count is a fixed property.
      if (template(mod.text) === 'adds # passive skills') f.value = { min: v, max: v };
      else if (v > 0) f.value = { min: Number.isInteger(v) && v <= 5 ? v : Math.floor(v * MIN_FACTOR) };
    }
    if (/^(\+\d+ to (Strength|Dexterity|Intelligence|all Attributes)|\+\d+ to maximum Mana)$/.test(mod.text)) f.weight = 0;
    if (/^1 Added Passive Skill is|^\+\d+ to Level of all/.test(mod.text)) f.weight = 3;
    filters.push(f);
  }
  if (ele >= 10) filters.push({ id: 'pseudo.pseudo_total_elemental_resistance', value: { min: Math.floor(ele * MIN_FACTOR) }, label: `+${ele}% total Elemental Resistance`, weight: 2 });
  if (chaos >= 5) filters.push({ id: 'pseudo.pseudo_total_chaos_resistance', value: { min: Math.floor(chaos * MIN_FACTOR) }, label: `+${chaos}% total Chaos Resistance`, weight: 1 });
  if (life >= 10) filters.push({ id: 'pseudo.pseudo_total_life', value: { min: Math.floor(life * MIN_FACTOR) }, label: `+${life} total maximum Life`, weight: 2 });

  // Category: weapons by exact base (base damage/crit matter); armour/jewellery by slot class.
  const base = item.baseType;
  let type: string | undefined;
  let category: string | undefined;
  // Viscera tiers ("Greater Arachnid Leg") are one trade base; the implicit filter separates tiers.
  if (item.rarity === 'NORMAL' || item.rarity === 'MAGIC') type = base.replace(/^(Lesser|Greater) /, '');
  else if (/Cluster Jewel$/.test(base)) { category = 'jewel.cluster'; }
  else if (/Eye Jewel$/.test(base)) category = 'jewel.abyss';
  else if (/Jewel$/.test(base)) category = 'jewel.base';
  else if (/^Helmet$/.test(slot)) category = 'armour.helmet';
  else if (/^Body Armour$/.test(slot)) category = 'armour.chest';
  else if (/^Gloves$/.test(slot)) category = 'armour.gloves';
  else if (/^Boots$/.test(slot)) category = 'armour.boots';
  else if (/^Belt$/.test(slot)) category = 'accessory.belt';
  else if (/^Amulet$/.test(slot)) category = 'accessory.amulet';
  else if (/^Ring/.test(slot)) category = 'accessory.ring';
  else if (/Shield|Buckler|Bundle/.test(base)) category = 'armour.shield';
  else if (/Quiver/.test(base)) category = 'armour.quiver';
  // Caster weapons: the base barely matters (its implicit is already a filter), so search the class.
  else if (/Wand$/.test(base)) category = 'weapon.wand';
  else if (/Sceptre$|Fetish$|Sekhem$/.test(base)) category = 'weapon.sceptre';
  else if (/Rune Dagger$|Kris$|Athame$|Sai$/.test(base)) category = 'weapon.runedagger';
  else type = base;

  return { filters, unmatched, type, category };
}

function tradeQuery(q: ReturnType<typeof buildQuery>, item: ParsedItem, filters: Filter[], status: string) {
  const strip = (f: Filter) => ({ id: f.id, ...(f.value ? { value: f.value } : {}), disabled: false });
  const typeFilters: any = { rarity: { option: item.rarity === 'NORMAL' ? 'normal' : 'nonunique' } };
  if (q.category) typeFilters.category = { option: q.category };
  const query: any = {
    status: { option: status },
    stats: [{ type: 'and', filters: filters.map(strip) }],
    filters: { type_filters: { filters: typeFilters } },
  };
  if (q.type) query.type = q.type;
  if (item.links >= 5 && q.category === 'armour.chest') {
    query.filters.socket_filters = { filters: { links: { min: item.links } } };
  }
  return { query, sort: { price: 'asc' } };
}

// ── Pricing ──────────────────────────────────────────────────────────────────
export type RarePrice = {
  price: number;          // chaos estimate
  low: number;            // cheapest valid listing
  count: number;          // total similar listings found
  url: string;            // trade site search to verify by hand
  used: string[];         // mods the search required
  dropped: string[];      // lower-value mods left out to find enough listings
  relaxed: boolean;       // true if mods were dropped or non-instant-buyout listings were used
  unmatched: string[];    // item mods with no trade stat (not part of the search)
};

export function toChaos(p: any, divine: number): number {
  if (!p || typeof p.amount !== 'number') return 0;
  if (p.currency === 'chaos') return p.amount;
  if (p.currency === 'divine') return p.amount * divine;
  return 0;
}

export async function priceRareItem(raw: string, slot: string, league: string, divineRate: number): Promise<RarePrice | null> {
  const item = parsePoBItem(raw);
  const index = await getStatIndex();
  const q = buildQuery(item, slot, index);
  // Highest-value mods first so relaxation drops the filler (attributes, flat mana) first.
  const filters = [...q.filters].sort((a, b) => b.weight - a.weight);
  if (!filters.length && !q.type) return null;

  const cacheKey = `v3|${league}|${slot}|${JSON.stringify(tradeQuery(q, item, filters, 'securable'))}`;
  const cached = cacheGet(cacheKey, PRICE_TTL);
  if (cached) return cached;

  // Try: every mod required → drop the least valuable one → two → keep the top 60%, then widen
  // from instant-buyout to all online listings. Dropping *specific* low-value mods (rather than
  // "any N-1 of N") keeps the defining mods required; otherwise the cheapest hits would be the
  // ones missing the most valuable mod and the estimate would skew low.
  const L = filters.length;
  const keeps = [...new Set([L, L - 1, L - 2, Math.ceil(L * 0.6), 3, 1].filter(n => n <= L && n >= Math.min(2, L)))].sort((a, b) => b - a);
  const attempts: Array<[number, string]> = [
    ...keeps.map(n => [n, 'securable'] as [number, string]),
    [keeps[keeps.length - 1], 'online'],
  ];

  let found: { search: any; minCount: number; status: string } | null = null;
  for (const [minCount, status] of attempts) {
    const body = tradeQuery(q, item, filters.slice(0, minCount), status);
    const search = await queued(() => tradeFetch(`${TRADE}/search/${encodeURIComponent(league)}`, { method: 'POST', body: JSON.stringify(body) }));
    if ((search.total ?? 0) >= 5 || (status === 'online' && search.result?.length)) {
      found = { search, minCount, status };
      break;
    }
  }
  if (!found) {
    const result: RarePrice = { price: 0, low: 0, count: 0, url: '', used: filters.map(f => f.label), dropped: [], relaxed: false, unmatched: q.unmatched };
    cacheSet(cacheKey, result);
    return result;
  }

  const ids: string[] = found.search.result.slice(0, 10);
  await sleep(350); // fetch has its own (looser) limit; a small gap keeps it comfortable
  const listing = await tradeFetch(`${TRADE}/fetch/${ids.join(',')}?query=${found.search.id}`);
  const prices = (listing.result ?? [])
    .map((r: any) => toChaos(r?.listing?.price, divineRate))
    .filter((p: number) => p > 0)
    .sort((a: number, b: number) => a - b);

  // Drop the single cheapest when there are plenty (often a mispriced bait listing), then take
  // the median of the next five: what you'd realistically pay for an item of this quality.
  const pool = prices.length >= 6 ? prices.slice(1, 6) : prices.slice(0, 5);
  const price = pool.length ? pool[Math.floor(pool.length / 2)] : 0;
  const result: RarePrice = {
    price: Math.round(price * 10) / 10,
    low: prices[0] || 0,
    count: found.search.total ?? 0,
    url: `https://www.pathofexile.com/trade/search/${encodeURIComponent(league)}/${found.search.id}`,
    used: filters.slice(0, found.minCount).map(f => f.label),
    dropped: filters.slice(found.minCount).map(f => f.label),
    relaxed: found.minCount < filters.length || found.status !== 'securable',
    unmatched: q.unmatched,
  };
  cacheSet(cacheKey, result);
  return result;
}
