import { NextRequest, NextResponse } from 'next/server';
import { calculateNodePower, EngineUnavailableError } from '@/lib/server/pob-engine';

/**
 * POST /api/node-power  { xml, nodes: string[] }  →  { base, nodes: [{ id, stats | error }] }
 * How much each allocated passive is worth to the finished build (stats with that node removed),
 * used to order the levelling tree by value instead of distance. One PoB run, cached.
 */
export async function POST(request: NextRequest) {
  try {
    const { xml, nodes = [] } = await request.json();
    if (typeof xml !== 'string' || !xml.includes('<PathOfBuilding') || xml.length > 5_000_000) {
      return NextResponse.json({ error: 'missing or invalid PoB xml' }, { status: 400 });
    }
    if (!Array.isArray(nodes) || nodes.length > 400 || nodes.some((n: unknown) => !/^\d+$/.test(String(n)))) {
      return NextResponse.json({ error: 'bad node list' }, { status: 400 });
    }
    return NextResponse.json(await calculateNodePower(xml, nodes.map(String)));
  } catch (err: any) {
    if (err instanceof EngineUnavailableError) return NextResponse.json({ error: err.message }, { status: 503 });
    console.error('[node-power]', err.message);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
