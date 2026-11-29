/**
 * Single route for GGG-trade-API-based pricing.
 *
 *   GET /api/trade-price?type=divine&league=<league>
 *     → { rate: 250 }   — chaos cost of 1 divine, from live exchange listings
 *
 *   GET /api/trade-price?type=item&name=Kaom%27s+Heart&league=<league>
 *     → { price: 120 }  — median chaos price of first 5 live unique listings
 *
 * All results cached server-side: divine 5 min, items 15 min.
 * Falls back to 0 on any failure so callers can use their own fallback.
 */

import { NextRequest, NextResponse } from 'next/server';
import axios from 'axios';

const cache = new Map<string, { value: number; ts: number }>();
const DIVINE_TTL = 5 * 60 * 1000;
const ITEM_TTL = 15 * 60 * 1000;

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Accept': 'application/json',
  'Content-Type': 'application/json',
  'Origin': 'https://www.pathofexile.com',
  'Referer': 'https://www.pathofexile.com/trade',
};

async function fetchDivineRate(league: string): Promise<number> {
  const key = `divine:${league}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.ts < DIVINE_TTL) return hit.value;

  // Exchange search: "I have chaos, I want divine" → finds sellers asking chaos for divines.
  const searchRes = await axios.post(
    `https://www.pathofexile.com/api/trade/exchange/${encodeURIComponent(league)}`,
    { query: { have: ['chaos'], want: ['divine'], status: { option: 'online' } }, engine: 'new' },
    { headers: HEADERS, timeout: 10_000 }
  );

  const { result: ids, id: searchId } = searchRes.data;
  if (!ids?.length) throw new Error('no exchange listings');

  const fetchRes = await axios.get(
    `https://www.pathofexile.com/api/trade/fetch/${ids.slice(0, 5).join(',')}?query=${searchId}&exchange`,
    { headers: HEADERS, timeout: 10_000 }
  );

  // exchange.amount = how much chaos they want; item.amount = how many divines they offer
  const rates: number[] = (fetchRes.data.result ?? [])
    .flatMap((r: any) => r.listing?.offers ?? [])
    .map((o: any) => (o.exchange?.amount ?? 0) / (o.item?.amount || 1))
    .filter((r: number) => r > 10 && r < 50_000);

  if (!rates.length) throw new Error('no valid rates');

  const rate = Math.round(rates[0]); // cheapest listing = reference price
  cache.set(key, { value: rate, ts: Date.now() });
  console.log(`[trade-price] divine rate (${league}): ${rate}c`);
  return rate;
}

async function fetchItemPrice(name: string, league: string): Promise<number> {
  const key = `item:${league}:${name.toLowerCase()}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.ts < ITEM_TTL) return hit.value;

  const searchRes = await axios.post(
    `https://www.pathofexile.com/api/trade/search/${encodeURIComponent(league)}`,
    {
      query: {
        name,
        filters: { type_filters: { filters: { rarity: { option: 'unique' } } } },
        status: { option: 'online' },
      },
      sort: { price: 'asc' },
    },
    { headers: HEADERS, timeout: 10_000 }
  );

  const { result: ids, id: searchId } = searchRes.data;
  if (!ids?.length) throw new Error('no search results');

  const fetchRes = await axios.get(
    `https://www.pathofexile.com/api/trade/fetch/${ids.slice(0, 5).join(',')}?query=${searchId}`,
    { headers: HEADERS, timeout: 10_000 }
  );

  const prices: number[] = (fetchRes.data.result ?? [])
    .map((r: any) => {
      const p = r.listing?.price;
      if (!p || p.type !== '~price') return 0;
      // Accept chaos listings directly; convert divine if we have the rate cached
      if (p.currency === 'chaos') return p.amount as number;
      if (p.currency === 'divine') {
        const divHit = cache.get(`divine:${league}`);
        return divHit ? p.amount * divHit.value : 0;
      }
      return 0;
    })
    .filter((p: number) => p > 0);

  if (!prices.length) throw new Error('no priced listings');

  // Median of sorted results
  const price = prices[Math.floor(prices.length / 2)];
  cache.set(key, { value: price, ts: Date.now() });
  console.log(`[trade-price] "${name}" (${league}): ${price}c`);
  return price;
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const type = searchParams.get('type');
  const league = searchParams.get('league') || 'Standard';

  try {
    if (type === 'divine') {
      const rate = await fetchDivineRate(league);
      return NextResponse.json({ rate });
    }

    if (type === 'item') {
      const name = searchParams.get('name');
      if (!name) return NextResponse.json({ error: 'missing name' }, { status: 400 });
      const price = await fetchItemPrice(name, league);
      return NextResponse.json({ price });
    }

    return NextResponse.json({ error: 'unknown type' }, { status: 400 });
  } catch (err: any) {
    console.error(`[trade-price] ${type} failed:`, err.message);
    return NextResponse.json({ rate: 0, price: 0 });
  }
}
