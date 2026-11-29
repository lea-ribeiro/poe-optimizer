import axios from 'axios';

const BASE_URL = '/api/poe-ninja';
const CACHE_TTL = 30 * 60 * 1000; // 30 min — same data across one analysis session

export type PoEItem = {
  name: string;
  chaosValue: number;
  divineValue?: number;
  listingCount: number;
  icon: string;
  variant?: string;
  /** For BaseType lines this is the base's item level (82-86). */
  levelRequired?: number;
};

// In-memory layer (cleared on page reload)
const memCache = new Map<string, { data: PoEItem[]; ts: number }>();

function sessionGet(key: string): PoEItem[] | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const { data, ts } = JSON.parse(raw) as { data: PoEItem[]; ts: number };
    return Date.now() - ts < CACHE_TTL ? data : null;
  } catch { return null; }
}

function sessionSet(key: string, data: PoEItem[]) {
  if (typeof window === 'undefined') return;
  try { sessionStorage.setItem(key, JSON.stringify({ data, ts: Date.now() })); } catch {}
}

async function fetchWithRetry(params: { league: string; type: string }, retries = 2): Promise<any> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await axios.get(BASE_URL, { params, timeout: 15_000 });
    } catch (err) {
      lastErr = err;
      if (attempt < retries) await new Promise(r => setTimeout(r, 900 * (attempt + 1)));
    }
  }
  throw lastErr;
}

/**
 * Fetches item overview from our local proxy with retry and dual-layer caching.
 * Cached in memory for the page lifetime and in sessionStorage across refreshes
 * (30-minute TTL), so repeated analyses in the same session are instant.
 */
export async function getPoENinjaItems(league: string, type: string): Promise<PoEItem[]> {
  const cacheKey = `poe-ninja:${league}:${type}`;

  const mem = memCache.get(cacheKey);
  if (mem && Date.now() - mem.ts < CACHE_TTL) return mem.data;

  const fromSession = sessionGet(cacheKey);
  if (fromSession) {
    memCache.set(cacheKey, { data: fromSession, ts: Date.now() });
    return fromSession;
  }

  try {
    const response = await fetchWithRetry({ league, type });
    if (!response.data.lines) return [];

    const result: PoEItem[] = response.data.lines.map((item: any) => ({
      name: item.name,
      chaosValue: item.chaosValue,
      divineValue: item.divineValue,
      listingCount: item.listingCount,
      icon: item.icon,
      levelRequired: item.levelRequired,
      variant: item.gemLevel ? `${item.gemLevel}/${item.gemQuality}` : (item.variant ?? undefined),
    }));

    memCache.set(cacheKey, { data: result, ts: Date.now() });
    sessionSet(cacheKey, result);
    return result;
  } catch (error) {
    console.error(`Error fetching poe-ninja items (${type}):`, error);
    return [];
  }
}

/**
 * Fetches Skill Gem data specifically.
 */
export async function getPoENinjaGems(league: string): Promise<PoEItem[]> {
  return getPoENinjaItems(league, 'SkillGem');
}

let leagueCache: string | null = null;
let leagueInFlight: Promise<string> | null = null;

/**
 * Resolves the current PC softcore challenge league via our /api/league proxy (which reads
 * GGG's official trade API), caching it for the lifetime of the page. Falls back to 'Standard'
 * if the lookup fails.
 */
export async function getCurrentLeague(): Promise<string> {
  if (leagueCache) return leagueCache;
  if (leagueInFlight) return leagueInFlight;

  leagueInFlight = axios.get('/api/league')
    .then(response => {
      leagueCache = response.data?.league || 'Standard';
      return leagueCache!;
    })
    .catch(error => {
      console.error('Error fetching current league:', error);
      return 'Standard';
    })
    .finally(() => {
      leagueInFlight = null;
    });

  return leagueInFlight;
}

/**
 * Identifies if an item is "High Value" (Meta-critical)
 */
export function isMetaItem(item: PoEItem, minChaosValue = 100): boolean {
  return item.chaosValue >= minChaosValue;
}
