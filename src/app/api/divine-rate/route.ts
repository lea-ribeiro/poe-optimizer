import { NextResponse } from 'next/server';
import axios from 'axios';

const FALLBACK = 150;
let serverCache: { rate: number; league: string; ts: number } | null = null;
const CACHE_MS = 5 * 60 * 1000;

const POE_NINJA_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Accept': 'application/json',
  'Referer': 'https://poe.ninja/',
  'Origin': 'https://poe.ninja',
};

const GGG_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Accept': 'application/json',
  'Content-Type': 'application/json',
  'Referer': 'https://www.pathofexile.com/trade',
};

async function tryPoENinja(league: string): Promise<number> {
  // Try all known poe.ninja currency endpoint formats in order.
  // All return lines[].currencyTypeName + lines[].receive.value (or chaosEquivalent).
  const urls = [
    `https://poe.ninja/poe1/api/economy/stash/current/currency/overview?league=${encodeURIComponent(league)}&type=Currency`,
    `https://poe.ninja/poe1/api/economy/exchange/current/overview?league=${encodeURIComponent(league)}&type=Currency`,
    `https://poe.ninja/api/data/currencyoverview?league=${encodeURIComponent(league)}&type=Currency`,
  ];

  for (const url of urls) {
    try {
      console.log(`[divine-rate] trying ${url}`);
      const res = await axios.get(url, { headers: POE_NINJA_HEADERS, timeout: 8_000 });
      const lines: any[] = res.data?.lines ?? [];
      const divine = lines.find((l: any) =>
        typeof l.currencyTypeName === 'string' &&
        l.currencyTypeName.toLowerCase().includes('divine')
      );
      if (!divine) {
        console.warn(`[divine-rate] no divine entry in response from ${url} (${lines.length} lines)`);
        continue;
      }
      // receive.value = chaos you receive when offering 1 divine = price of 1 divine in chaos
      const rate = divine.receive?.value ?? divine.chaosEquivalent;
      if (rate && rate > 10) {
        console.log(`[divine-rate] poe.ninja OK: ${Math.round(rate)}c  (url=${url})`);
        return Math.round(rate);
      }
    } catch (e: any) {
      console.warn(`[divine-rate] ${url} error: ${e.message}`);
    }
  }
  return 0;
}

async function tryGGGExchange(league: string): Promise<number> {
  // "have chaos, want divine" → finds listings where sellers offer divines for chaos.
  // offers[].exchange.amount = chaos they ask = chaos price per divine.
  const searchRes = await axios.post(
    `https://www.pathofexile.com/api/trade/exchange/${encodeURIComponent(league)}`,
    { query: { have: ['chaos'], want: ['divine'], status: { option: 'online' } }, engine: 'new' },
    { headers: GGG_HEADERS, timeout: 10_000 }
  );

  const { result: ids, id: searchId } = searchRes.data;
  if (!ids?.length) throw new Error('no exchange results');

  const fetchRes = await axios.get(
    `https://www.pathofexile.com/api/trade/fetch/${ids.slice(0, 5).join(',')}?query=${searchId}&exchange`,
    { headers: GGG_HEADERS, timeout: 10_000 }
  );

  const rates: number[] = (fetchRes.data.result ?? [])
    .flatMap((r: any) => r.listing?.offers ?? [])
    .map((o: any) => (o.exchange?.amount ?? 0) / (o.item?.amount || 1))
    .filter((r: number) => r > 10 && r < 50_000);

  if (!rates.length) throw new Error('no valid rates in listings');
  const rate = Math.round(rates[0]);
  console.log(`[divine-rate] GGG exchange OK: ${rate}c`);
  return rate;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const league = searchParams.get('league') || 'Standard';

  const now = Date.now();
  if (serverCache && serverCache.league === league && now - serverCache.ts < CACHE_MS) {
    console.log(`[divine-rate] cache hit: ${serverCache.rate}c`);
    return NextResponse.json({ rate: serverCache.rate });
  }

  // 1. poe.ninja (preferred — matches what users see on their site)
  try {
    const rate = await tryPoENinja(league);
    if (rate > 0) {
      serverCache = { rate, league, ts: now };
      return NextResponse.json({ rate });
    }
  } catch (e: any) {
    console.warn('[divine-rate] poe.ninja threw:', e.message);
  }

  // 2. GGG trade exchange API (live listings, authoritative)
  try {
    const rate = await tryGGGExchange(league);
    if (rate > 0) {
      serverCache = { rate, league, ts: now };
      return NextResponse.json({ rate });
    }
  } catch (e: any) {
    console.warn('[divine-rate] GGG exchange threw:', e.message);
  }

  console.error(`[divine-rate] all sources failed for "${league}", returning ${FALLBACK}c fallback`);
  return NextResponse.json({ rate: FALLBACK });
}
