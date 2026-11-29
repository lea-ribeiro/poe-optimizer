import { NextRequest, NextResponse } from 'next/server';
import { generateUpgradeQueries, toPobSlot, EngineUnavailableError } from '@/lib/server/pob-engine';

/**
 * POST /api/upgrade-queries  { xml, slots: string[] (app slot names), maxPriceChaos? }
 *   → { queries: [{ slot, query | error }] }
 * Runs Path of Building's own "Find best" generator for each slot: it tests every mod that can
 * roll there against this build and returns a weighted trade-site query. One PoB run (~10s).
 */
export async function POST(request: NextRequest) {
  try {
    const { xml, slots = [], maxPriceChaos } = await request.json();
    if (typeof xml !== 'string' || !xml.includes('<PathOfBuilding') || xml.length > 5_000_000) {
      return NextResponse.json({ error: 'missing or invalid PoB xml' }, { status: 400 });
    }
    if (!Array.isArray(slots) || slots.length > 20) {
      return NextResponse.json({ error: 'bad slot list' }, { status: 400 });
    }

    const pobToApp = new Map<string, string>();
    for (const s of slots as string[]) {
      const p = toPobSlot(s);
      if (p) pobToApp.set(p, s);
    }
    const max = Number(maxPriceChaos) > 0 ? Math.round(Number(maxPriceChaos)) : undefined;
    const result = await generateUpgradeQueries(xml, [...pobToApp.keys()], max);
    return NextResponse.json({
      queries: result.queries.map(q => ({ ...q, slot: pobToApp.get(q.slot) ?? q.slot })),
    });
  } catch (err: any) {
    if (err instanceof EngineUnavailableError) return NextResponse.json({ error: err.message }, { status: 503 });
    console.error('[upgrade-queries]', err.message);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
