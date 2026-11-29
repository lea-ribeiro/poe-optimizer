import { NextRequest, NextResponse } from 'next/server';
import { priceRareItem, RateLimitError } from '@/lib/server/rare-pricing';

/**
 * POST /api/rare-price  { league, slot, raw }  →  RarePrice | { error }
 * `raw` is the item's PoB text. Requests are serialized server-side behind GGG's rate limit,
 * so a call may take a while when many items are being priced; results are cached for 2h.
 */
export async function POST(request: NextRequest) {
  try {
    const { league, slot, raw } = await request.json();
    if (!league || !raw) return NextResponse.json({ error: 'missing league or raw' }, { status: 400 });

    let divine = 0;
    try {
      // Always loop back via localhost: request.url's host comes from the (tunnelled) client's Host header.
      const self = `http://127.0.0.1:${process.env.PORT || 3000}`;
      const r = await fetch(new URL(`/api/divine-rate?league=${encodeURIComponent(league)}`, self));
      divine = (await r.json()).rate || 0;
    } catch { /* divine listings just get skipped */ }

    const result = await priceRareItem(raw, slot || '', league, divine);
    if (!result) return NextResponse.json({ error: 'no priceable mods' }, { status: 422 });
    return NextResponse.json(result);
  } catch (err: any) {
    if (err instanceof RateLimitError) {
      return NextResponse.json({ error: err.message, retryAt: err.until }, { status: 429 });
    }
    console.error('[rare-price]', err.message);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
