import { NextResponse } from 'next/server';
import axios from 'axios';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const league = searchParams.get('league') || 'Standard';
  const type = searchParams.get('type');

  if (!type) {
    return NextResponse.json({ error: 'Missing type' }, { status: 400 });
  }

  const isCurrency = ['Currency', 'Fragment'].includes(type);

  if (isCurrency) {
    // poe.ninja's legacy /api/data/currencyoverview was retired along with itemoverview (see
    // note below); its replacement (/poe1/api/economy/exchange/current/overview) returns a
    // structurally different shape (rate-based, not chaosValue-based) that nothing in this app
    // currently consumes. Not implemented since there's no live caller - add proper mapping in
    // poe-ninja.ts if a Currency/Fragment lookup is ever actually needed.
    return NextResponse.json({ error: 'Currency/Fragment lookups are not implemented against the current poe.ninja API' }, { status: 501 });
  }

  const SHARED_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
    'Accept': 'application/json',
    'Referer': 'https://poe.ninja/',
  };

  // poe.ninja has two known endpoint paths for item overviews. Try the classic documented
  // one first (stable for years), then the newer internal path as a fallback.
  const urlCandidates = (targetLeague: string) => [
    `https://poe.ninja/api/data/itemoverview?league=${targetLeague}&type=${type}`,
    `https://poe.ninja/poe1/api/economy/stash/current/item/overview?league=${targetLeague}&type=${type}`,
  ];

  const tryFetch = async (targetLeague: string) => {
    for (const url of urlCandidates(targetLeague)) {
      try {
        console.log(`[PoENinjaProxy] Trying: ${url}`);
        const res = await axios.get(url, { headers: SHARED_HEADERS, timeout: 10_000 });
        if (res.data?.lines?.length) {
          console.log(`[PoENinjaProxy] OK (${res.data.lines.length} items) from ${url}`);
          return res;
        }
      } catch (e: any) {
        console.warn(`[PoENinjaProxy] ${url} → ${e.message}`);
      }
    }
    return null;
  };

  try {
    for (const attempt of [league, 'Standard']) {
      const response = await tryFetch(attempt);
      if (response) return NextResponse.json(response.data);
    }
    throw new Error('all poe.ninja URLs exhausted');
  } catch (error: any) {
    console.error(`[PoENinjaProxy] Final Error (${type}):`, error.message);
    return NextResponse.json({ error: `Failed to fetch ${type}` }, { status: 500 });
  }
}
