import { NextRequest, NextResponse } from 'next/server';
import { calculateBuildAdvice, EngineUnavailableError } from '@/lib/server/pob-engine';

/**
 * POST /api/build-advice  { xml, focus?: string[] }  →  BuildAdvice
 * Advice for one build, measured by headless Path of Building: a respec plan for unspent and
 * refundable points, best next passives, masteries, weakest branches, the amulet anoint and the main
 * link's support gems. With focus (a target build's node ids) those nodes are valued too.
 * One PoB run (~20s), cached on disk.
 */
export async function POST(request: NextRequest) {
  try {
    const { xml, focus = [] } = await request.json();
    if (typeof xml !== 'string' || !xml.includes('<PathOfBuilding') || xml.length > 5_000_000) {
      return NextResponse.json({ error: 'missing or invalid PoB xml' }, { status: 400 });
    }
    if (!Array.isArray(focus) || focus.length > 400 || focus.some((n: unknown) => !/^\d+$/.test(String(n)))) {
      return NextResponse.json({ error: 'bad focus node list' }, { status: 400 });
    }
    return NextResponse.json(await calculateBuildAdvice(xml, focus.map(String)));
  } catch (err) {
    if (err instanceof EngineUnavailableError) return NextResponse.json({ error: err.message }, { status: 503 });
    const message = err instanceof Error ? err.message : String(err);
    console.error('[build-advice]', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
