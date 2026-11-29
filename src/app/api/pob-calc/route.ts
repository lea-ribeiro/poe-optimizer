import { NextRequest, NextResponse } from 'next/server';
import { calculateSwaps, toPobSlot, EngineUnavailableError, SwapRequest } from '@/lib/server/pob-engine';

/**
 * POST /api/pob-calc  { xml, swaps: [{ id, slot, raw }] }  →  { base, swaps: [{ id, stats | error }] }
 * Runs the local headless Path of Building on `xml` (the current build) and on that build with each
 * swap's item equipped in its slot. `slot` uses the app's slot names; `exact: true` marks a real
 * trade listing (quality kept as listed). Slow (~8s+), cached.
 */
export async function POST(request: NextRequest) {
  try {
    const { xml, swaps = [] } = await request.json();
    if (typeof xml !== 'string' || !xml.includes('<PathOfBuilding')) {
      return NextResponse.json({ error: 'missing PoB xml' }, { status: 400 });
    }
    // Keep one request from hogging the engine (upgrade search sends up to ~10 listings per slot).
    if (xml.length > 5_000_000 || !Array.isArray(swaps) || swaps.length > 150) {
      return NextResponse.json({ error: 'build or swap list too large' }, { status: 413 });
    }

    const valid: SwapRequest[] = [];
    const rejected: { id: string; error: string }[] = [];
    for (const s of swaps as SwapRequest[]) {
      const slot = toPobSlot(s.slot);
      if (!slot || !s.raw) rejected.push({ id: s.id, error: `slot "${s.slot}" can't be simulated` });
      else valid.push({ id: s.id, slot, raw: s.raw, exact: !!s.exact });
    }

    const result = await calculateSwaps(xml, valid);
    return NextResponse.json({ base: result.base, swaps: [...result.swaps, ...rejected] });
  } catch (err: any) {
    if (err instanceof EngineUnavailableError) {
      return NextResponse.json({ error: err.message }, { status: 503 });
    }
    console.error('[pob-calc]', err.message);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
