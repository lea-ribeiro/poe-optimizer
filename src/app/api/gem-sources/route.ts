import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';

/**
 * GET /api/gem-sources → { gems: { [lowercase gem name]: GemSource } }
 * Where every skill/support gem comes from while levelling, from the PoE wiki's Cargo tables:
 * quest rewards (free, class-specific), vendor rewards (buy from an NPC after a quest) and each
 * gem's required character level. ~2.6k rows, cached on disk for a week (it only changes on
 * patches), with stale-on-error fallback.
 */
const WIKI = 'https://www.poewiki.net/w/api.php';
const CACHE_FILE = path.join(process.cwd(), '.cache', 'gem-sources.json');
const TTL = 7 * 24 * 60 * 60 * 1000;

export type GemReward = { act: number; quest: string; npc?: string; classes: string[] | null };
export type GemSource = { name?: string; reqLevel?: number; tags?: string[]; quest: GemReward[]; vendor: GemReward[] };

// Bump when the cached shape changes so old disk caches get rebuilt.
const CACHE_VERSION = 3;
let memory: { v?: number; ts: number; gems: Record<string, GemSource> } | null = null;

const decode = (s: string) => s.replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');

async function cargo(table: string, fields: string, where?: string) {
  const rows: any[] = [];
  for (let offset = 0; offset < 5000; offset += 500) {
    const params = new URLSearchParams({ action: 'cargoquery', format: 'json', tables: table, fields, limit: '500', offset: String(offset) });
    if (where) params.set('where', where);
    const res = await fetch(`${WIKI}?${params}`, { headers: { 'User-Agent': 'poe-optimizer-local/1.0' }, cache: 'no-store' });
    if (!res.ok) throw new Error(`wiki ${table} ${res.status}`);
    const json = await res.json();
    if (json.error) throw new Error(`wiki ${table}: ${json.error.info}`);
    const page = (json.cargoquery || []).map((r: any) => r.title);
    rows.push(...page);
    if (page.length < 500) break;
  }
  return rows;
}

async function build(): Promise<Record<string, GemSource>> {
  const [quests, vendors, items, skills] = await Promise.all([
    cargo('quest_rewards', '_pageName=page,act,quest,classes'),
    cargo('vendor_rewards', '_pageName=page,act,quest,npc,classes'),
    cargo('items', 'name,required_level', 'class IN ("Skill Gem","Support Gem")'),
    cargo('skill_gems', '_pageName=page,gem_tags'),
  ]);
  const gems: Record<string, GemSource> = {};
  const get = (name: string) => (gems[decode(name).toLowerCase()] ??= { name: decode(name), quest: [], vendor: [] });
  const reward = (r: any): GemReward => ({
    act: Number(r.act) || 0,
    quest: decode(r.quest || ''),
    ...(r.npc ? { npc: decode(r.npc) } : {}),
    classes: r.classes ? String(r.classes).split(',').map((c: string) => c.trim()) : null,
  });
  for (const r of quests) if (r.page) get(r.page).quest.push(reward(r));
  for (const r of vendors) if (r.page) get(r.page).vendor.push(reward(r));
  for (const r of items) {
    if (!r.name) continue;
    const lvl = Number(r['required level']);
    const g = get(r.name);
    if (lvl > 0 && (g.reqLevel === undefined || lvl < g.reqLevel)) g.reqLevel = lvl;
  }
  // Gem tags ("Spell,Projectile,Cold"): used to pick a levelling skill like the main skill.
  for (const r of skills) {
    const g = r.page && gems[decode(r.page).toLowerCase()];
    if (g && r['gem tags']) g.tags = String(r['gem tags']).split(',').map((t: string) => t.trim()).filter(Boolean);
  }
  return gems;
}

export async function GET() {
  if (memory && memory.v === CACHE_VERSION && Date.now() - memory.ts < TTL) return NextResponse.json({ gems: memory.gems });
  let disk: typeof memory = null;
  try { disk = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')); } catch { /* no cache yet */ }
  if (disk && disk.v === CACHE_VERSION && Date.now() - disk.ts < TTL) {
    memory = disk;
    return NextResponse.json({ gems: disk.gems });
  }
  try {
    const gems = await build();
    memory = { v: CACHE_VERSION, ts: Date.now(), gems };
    try {
      fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
      fs.writeFileSync(CACHE_FILE, JSON.stringify(memory));
    } catch { /* best effort */ }
    return NextResponse.json({ gems });
  } catch (err: any) {
    console.error('[gem-sources]', err.message);
    if (disk) return NextResponse.json({ gems: disk.gems, stale: true });
    return NextResponse.json({ error: err.message }, { status: 502 });
  }
}
