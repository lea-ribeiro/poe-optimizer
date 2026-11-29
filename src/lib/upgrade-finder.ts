/**
 * "Find upgrades" for a single build (no goal PoB needed):
 *   1. Path of Building works out which stats are worth the most in each gear slot  (/api/upgrade-queries)
 *   2. the trade site is searched for items that keep what the current item gives and add more
 *      of those stats, cheapest first, within the price cap                        (/api/upgrade-search)
 *   3. every listing found is equipped in the build in PoB to measure the real gain  (/api/pob-calc)
 * and the best power-per-divine buys per slot come out ranked.
 */
import type { BuildItem } from './item-analyzer';
import { computeImpact, SwapImpact } from './swap-impact';
import { powerPerDivine } from './upgrade-ranking';

/** Slots the trade-search generator supports (jewels, flasks and Wickerman parts aren't). */
export const SEARCHABLE_SLOTS = ['Weapon', 'Offhand', 'Helmet', 'Body Armour', 'Gloves', 'Boots', 'Amulet', 'Ring 1', 'Ring 2', 'Belt'];

export type FoundListing = {
  id: string;
  name: string;
  priceChaos: number;
  amount: number;
  currency: string;
  whisper?: string;
  instantBuyout?: boolean;
  itemString: string;
  tier: string;
  impact: SwapImpact;
  /** % power (DPS + EHP) per divine. */
  value: number;
};

export type FoundSlot = {
  slot: string;
  current?: BuildItem;
  /** Best buys first (only listings that make the build stronger). */
  picks: FoundListing[];
  searchUrl?: string;
  checked: number;
  error?: string;
};

export type FinderProgress =
  | { stage: 'weights' }
  | { stage: 'search'; done: number; total: number; slot: string }
  | { stage: 'evaluate'; listings: number };

const MIN_POWER = 1; // ignore "upgrades" under +1% combined — within noise of a reroll

async function post(path: string, body: unknown) {
  const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `${path} failed (${res.status})`), { status: res.status });
  return data;
}

export async function findUpgrades(opts: {
  xml: string;
  league: string;
  divineRate: number;
  maxPriceDivine: number;
  currentItems: BuildItem[];
  onProgress: (p: FinderProgress) => void;
  isCancelled: () => boolean;
}): Promise<FoundSlot[]> {
  const { xml, league, divineRate, maxPriceDivine, currentItems, onProgress, isCancelled } = opts;
  const slots = SEARCHABLE_SLOTS.filter(s => currentItems.some(i => i.slot === s));

  onProgress({ stage: 'weights' });
  const { queries } = await post('/api/upgrade-queries', {
    xml, slots, maxPriceChaos: Math.round(maxPriceDivine * divineRate),
  });

  // Trade searches, one slot at a time (the server queues them behind GGG's rate limit anyway).
  const found: FoundSlot[] = [];
  const candidates: Array<{ slot: string; listing: any }> = [];
  for (let i = 0; i < queries.length; i++) {
    if (isCancelled()) return found;
    const q = queries[i];
    const current = currentItems.find(it => it.slot === q.slot);
    const entry: FoundSlot = { slot: q.slot, current, picks: [], checked: 0 };
    found.push(entry);
    onProgress({ stage: 'search', done: i, total: queries.length, slot: q.slot });
    if (q.error || !q.query) { entry.error = q.error || 'no search for this slot'; continue; }
    try {
      const res = await post('/api/upgrade-search', {
        league, slot: q.slot, query: q.query, mods: q.mods || [], currentRaw: current?.raw,
      });
      entry.searchUrl = res.tiers?.[0]?.url;
      for (const l of res.listings || []) if (l.priceChaos > 0) candidates.push({ slot: q.slot, listing: l });
    } catch (e: any) {
      entry.error = e.message;
      if (e.status === 429) break; // rate limited: stop searching, still evaluate what we have
    }
  }
  if (isCancelled() || !candidates.length) return found;

  // Equip every listing in the build, in batches the engine route accepts.
  onProgress({ stage: 'evaluate', listings: candidates.length });
  for (let start = 0; start < candidates.length; start += 120) {
    const batch = candidates.slice(start, start + 120);
    const ev = await post('/api/pob-calc', {
      xml,
      swaps: batch.map((c, j) => ({ id: String(start + j), slot: c.slot, raw: c.listing.itemString, exact: true })),
    });
    for (const s of ev.swaps as { id: string; stats?: Record<string, number> }[]) {
      const c = candidates[Number(s.id)];
      const entry = found.find(f => f.slot === c.slot)!;
      entry.checked++;
      if (!s.stats) continue;
      const impact = computeImpact(ev.base, s.stats);
      if (impact.power < MIN_POWER) continue;
      entry.picks.push({ ...c.listing, impact, value: powerPerDivine(impact, c.listing.priceChaos, divineRate) });
    }
  }
  for (const f of found) f.picks.sort((a, b) => b.value - a.value);
  return found;
}

/** Each slot's best-value buy, best first. */
export function bestBuys(found: FoundSlot[]) {
  return found.filter(f => f.picks.length).sort((a, b) => b.picks[0].value - a.picks[0].value);
}

/** The item's mod lines from PoB item text (for display). */
export function itemModLines(itemString: string): string[] {
  const lines = itemString.split('\n');
  const start = lines.findIndex(l => /^Implicits:/.test(l));
  return lines.slice(start + 1)
    .filter(l => !/ Item$|^Corrupted$|^Mirrored$/.test(l))
    .map(l => l.replace(/\{[^}]*\}/g, '').trim())
    .filter(Boolean);
}
