import { NextRequest, NextResponse } from 'next/server';
import zlib from 'zlib';
import { buildLevellingPob, EngineUnavailableError, type LevellingStageJob } from '@/lib/server/pob-engine';

/**
 * POST /api/levelling-pob  { xml, mainSkill, stages: LevellingStageJob[] }
 *   → { code, stages: [{ title, url, points, missing, mainGems, stats }] }
 * Builds a levelling version of a PoB (one tree + gem setup per roadmap stage) with headless Path
 * of Building and returns it as an import code (zlib + url-safe base64, same as PoB's own export).
 */
const okId = (n: unknown) => /^\d+$/.test(String(n));
const okText = (s: unknown, max = 200) => typeof s === 'string' && s.length <= max;

export async function POST(request: NextRequest) {
  try {
    const { xml, mainSkill, stages } = await request.json();
    if (typeof xml !== 'string' || !xml.includes('<PathOfBuilding') || xml.length > 5_000_000) {
      return NextResponse.json({ error: 'missing or invalid PoB xml' }, { status: 400 });
    }
    const valid = okText(mainSkill) && Array.isArray(stages) && stages.length > 0 && stages.length <= 8 &&
      stages.every((s: LevellingStageJob) => s && okText(s.title, 100) && !/[{}]/.test(s.title) &&
        Number.isFinite(s.level) && Number.isFinite(s.links) &&
        Array.isArray(s.nodes) && s.nodes.length <= 400 && s.nodes.every(okId) &&
        Array.isArray(s.main) && s.main.length <= 12 && s.main.every(g => okText(g)) &&
        s.gems && typeof s.gems === 'object' && Object.keys(s.gems).length <= 200 &&
        Object.entries(s.gems).every(([k, v]) => okText(k) && okText(v)) &&
        (!s.gear || (s.gear.uniques && typeof s.gear.uniques === 'object' && Object.keys(s.gear.uniques).length <= 12 &&
          Object.entries(s.gear.uniques).every(([k, v]) => okText(k, 40) && okText(v, 80)))) &&
        (!s.extra || (okText(s.extra.label) && Array.isArray(s.extra.gems) && s.extra.gems.length <= 6 && s.extra.gems.every(g => okText(g)))));
    if (!valid) return NextResponse.json({ error: 'bad stage list' }, { status: 400 });

    const result = await buildLevellingPob(xml, mainSkill, stages);
    if (!result.xml.includes('<PathOfBuilding')) throw new Error('PoB returned no build');
    const code = zlib.deflateSync(Buffer.from(result.xml, 'utf8')).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
    return NextResponse.json({ code, stages: result.stages });
  } catch (err: any) {
    if (err instanceof EngineUnavailableError) return NextResponse.json({ error: err.message }, { status: 503 });
    console.error('[levelling-pob]', err.message);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
