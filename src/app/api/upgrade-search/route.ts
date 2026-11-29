import { NextRequest, NextResponse } from 'next/server';
import { searchUpgrades } from '@/lib/server/upgrade-search';
import { RateLimitError } from '@/lib/server/rare-pricing';

/**
 * POST /api/upgrade-search  { league, slot, query, mods, currentRaw? }  →  { tiers, listings }
 * `query`/`mods` come from /api/upgrade-queries for one slot. Runs two trade searches for items
 * with the slot's most valuable stats (queued behind the shared rate limit, cached 30 min) and
 * returns the listings as PoB item text, ready for /api/pob-calc.
 */
export async function POST(request: NextRequest) {
  try {
    const { league, slot, query, mods, currentRaw } = await request.json();
    if (!league || typeof query !== 'object' || !query?.filters || !Array.isArray(mods)) {
      return NextResponse.json({ error: 'missing league, query or mods' }, { status: 400 });
    }

    let divine = 0;
    try {
      // Loop back via localhost, never via the client-supplied Host header.
      const self = `http://127.0.0.1:${process.env.PORT || 3000}`;
      const r = await fetch(new URL(`/api/divine-rate?league=${encodeURIComponent(league)}`, self));
      divine = (await r.json()).rate || 0;
    } catch { /* divine-priced listings just get no chaos value */ }

    return NextResponse.json(await searchUpgrades(league, String(slot || ''), query, mods.slice(0, 40), typeof currentRaw === 'string' ? currentRaw : undefined, divine));
  } catch (err: any) {
    if (err instanceof RateLimitError) {
      return NextResponse.json({ error: err.message, retryAt: err.until }, { status: 429 });
    }
    console.error('[upgrade-search]', err.message);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
