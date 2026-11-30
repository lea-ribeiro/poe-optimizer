/**
 * Headless Path of Building: runs the user's installed PoB (via pob-engine/pob-calc.lua + a bundled
 * LuaJIT) to get real calculated stats for a build, and for that build with single items swapped in.
 *
 * Each run costs ~8s (mostly PoB startup), so callers should batch every swap into one job. Runs are
 * serialized (PoB is CPU-heavy and we never want several at once) and results are cached in memory.
 */
import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

const ENGINE_DIR = path.join(process.cwd(), 'pob-engine');
const LUAJIT = path.join(ENGINE_DIR, 'runtime', 'luajit.exe');
const POB_DIR = process.env.POB_DIR || path.join(process.env.APPDATA || '', 'Path of Building Community');
const TIMEOUT_MS = 180_000;
const CACHE_MAX = 30;

export type PobStats = Record<string, number>;
/** exact: a real listing - keep its stated quality instead of normalising to 20%. */
export type SwapRequest = { id: string; slot: string; raw: string; exact?: boolean };
/** mods: PoB's per-mod scores for the slot, best first (meanStatDiff at a mid roll; weight = per point). */
export type UpgradeMod = { id: string; weight: number; meanStatDiff: number; invert?: boolean };
export type UpgradeQuery = { slot: string; query?: any; mods?: UpgradeMod[]; error?: string };
export type SwapResult = { id: string; stats?: PobStats; error?: string };
export type CalcResult = { base: PobStats; swaps: SwapResult[] };

export class EngineUnavailableError extends Error {}

/** App slot names → PoB's own slot names (the app renames weapons; everything else matches). */
const SLOT_TO_POB: Record<string, string> = {
  'Weapon': 'Weapon 1',
  'Offhand': 'Weapon 2',
  'Weapon Swap': 'Weapon 1 Swap',
  'Offhand Swap': 'Weapon 2 Swap',
};
const POB_SLOTS = new Set([
  'Weapon 1', 'Weapon 2', 'Weapon 1 Swap', 'Weapon 2 Swap', 'Helmet', 'Body Armour', 'Gloves', 'Boots',
  'Amulet', 'Ring 1', 'Ring 2', 'Ring 3', 'Belt', 'Head', 'Body', 'Arm', 'Leg',
]);
export function toPobSlot(slot: string): string | null {
  const s = SLOT_TO_POB[slot] || slot;
  return POB_SLOTS.has(s) ? s : null;
}

export function engineStatus(): { ok: boolean; reason?: string } {
  if (!fs.existsSync(LUAJIT)) return { ok: false, reason: `missing ${LUAJIT}` };
  if (!fs.existsSync(path.join(POB_DIR, 'Launch.lua'))) {
    return { ok: false, reason: `Path of Building not found at ${POB_DIR} (set POB_DIR)` };
  }
  return { ok: true };
}

// ── Serialized runner + cache ────────────────────────────────────────────────
let chain: Promise<unknown> = Promise.resolve();
const cache = new Map<string, unknown>();

function runEngine<T>(job: Record<string, unknown>, shape: (parsed: any) => T): Promise<T> {
  const jobFile = path.join(os.tmpdir(), `poe-optimizer-job-${crypto.randomUUID()}.json`);
  fs.writeFileSync(jobFile, JSON.stringify(job));

  return new Promise<T>((resolve, reject) => {
    const child = spawn(LUAJIT, [path.join(ENGINE_DIR, 'pob-calc.lua'), ENGINE_DIR, jobFile], {
      cwd: POB_DIR,
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    const timer = setTimeout(() => child.kill(), TIMEOUT_MS);

    child.on('error', err => { clearTimeout(timer); reject(err); });
    child.on('close', code => {
      clearTimeout(timer);
      fs.rm(jobFile, () => {});
      const line = stdout.split(/\r?\n/).find(l => l.startsWith('@@RESULT '));
      if (!line) {
        const detail = (stderr || stdout).trim().split(/\r?\n/).slice(-3).join(' | ');
        return reject(new Error(`PoB engine exited with ${code}: ${detail || 'no output'}`));
      }
      try {
        resolve(shape(JSON.parse(line.slice('@@RESULT '.length))));
      } catch (e: any) {
        reject(new Error(`bad engine output: ${e.message}`));
      }
    });
  });
}

// dkjson encodes an empty Lua table as {} rather than []
const asArray = (v: unknown) => (Array.isArray(v) ? v : []);

// ── Disk cache for the roadmap runs ──────────────────────────────────────────
// Passive values and the levelling PoB depend only on the build, so re-opening a build you looked at
// before is instant (and survives restarts). Item swaps/trade queries change constantly: memory only.
const DISK_MODES = new Set(['nodepower', 'levelling', 'advice']);
const DISK_DIR = path.join(process.cwd(), '.cache', 'pob-engine');
const DISK_MAX = 60;

function diskGet(job: Record<string, unknown>, key: string): unknown {
  if (!DISK_MODES.has(String(job.mode))) return undefined;
  try { return JSON.parse(fs.readFileSync(path.join(DISK_DIR, key + '.json'), 'utf8')); } catch { return undefined; }
}

function diskSet(job: Record<string, unknown>, key: string, result: unknown) {
  if (!DISK_MODES.has(String(job.mode))) return;
  try {
    fs.mkdirSync(DISK_DIR, { recursive: true });
    fs.writeFileSync(path.join(DISK_DIR, key + '.json'), JSON.stringify(result));
    // Keep the newest DISK_MAX entries.
    const files = fs.readdirSync(DISK_DIR)
      .map(f => ({ f, t: fs.statSync(path.join(DISK_DIR, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    for (const { f } of files.slice(DISK_MAX)) fs.rmSync(path.join(DISK_DIR, f), { force: true });
  } catch { /* best effort */ }
}

function cachedRun<T>(job: Record<string, unknown>, shape: (parsed: any) => T): Promise<T> {
  const status = engineStatus();
  if (!status.ok) return Promise.reject(new EngineUnavailableError(status.reason));

  // The script's and PoB's own versions are part of the key, so editing pob-calc.lua or updating
  // Path of Building never serves stale results.
  const mtime = (f: string) => { try { return String(fs.statSync(f).mtimeMs); } catch { return ''; } };
  const key = crypto.createHash('sha1')
    .update(mtime(path.join(ENGINE_DIR, 'pob-calc.lua')))
    .update(mtime(path.join(POB_DIR, 'manifest.xml')))
    .update(JSON.stringify(job)).digest('hex');
  const hit = cache.get(key) ?? diskGet(job, key);
  if (hit) {
    cache.set(key, hit);
    return Promise.resolve(hit as T);
  }

  const run = chain.then(() => runEngine(job, shape)).then(result => {
    cache.set(key, result);
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
    diskSet(job, key, result);
    return result;
  });
  chain = run.catch(() => {});
  return run;
}

/** Calculates the build's stats, plus its stats with each swap applied (one at a time). */
export function calculateSwaps(xml: string, swaps: SwapRequest[]): Promise<CalcResult> {
  return cachedRun({ xml, swaps }, p => ({ base: p.base || {}, swaps: asArray(p.swaps) as SwapResult[] }));
}

/**
 * PoB's own "Find best" trade-search generator for each slot (PoB slot names): tests every mod that
 * can roll there against the build and returns a weighted-sum trade query per slot.
 */
export function generateUpgradeQueries(xml: string, slots: string[], maxPriceChaos?: number): Promise<{ base: PobStats; queries: UpgradeQuery[] }> {
  return cachedRun({ mode: 'queries', xml, slots, maxPrice: maxPriceChaos || undefined },
    p => ({ base: p.base || {}, queries: asArray(p.queries) as UpgradeQuery[] }));
}

/** For each allocated passive id: the build's stats without that node's own stats. */
export function calculateNodePower(xml: string, nodes: string[]): Promise<{ base: PobStats; nodes: { id: string; stats?: PobStats; error?: string }[] }> {
  return cachedRun({ mode: 'nodepower', xml, nodes },
    p => ({ base: p.base || {}, nodes: asArray(p.nodes) as { id: string; stats?: PobStats; error?: string }[] }));
}

export type LevellingStageJob = {
  title: string;
  level: number;
  links: number;
  keepQuality?: boolean;
  final?: boolean;
  nodes: string[];
  main: string[];
  gems: Record<string, string>;
  extra?: { label: string; gems: string[] };
  /** Campaign gear: PoB slot → unique name (plus plain weapon bases); omitted = the build's own gear. */
  gear?: { uniques: Record<string, string> };
};
export type LevellingStageReport = { title: string; url?: string; points?: number; level?: number; missing: string[]; mainGems: string[]; stats?: PobStats };

/**
 * A levelling version of the build: one passive tree + skill set per roadmap stage (same titles, so
 * PoB offers them as loadouts). Returns the new build's XML; callers compress it into an import code.
 */
export function buildLevellingPob(xml: string, mainSkill: string, stages: LevellingStageJob[]): Promise<{ xml: string; stages: LevellingStageReport[] }> {
  return cachedRun({ mode: 'levelling', xml, mainSkill, stages }, p => ({
    xml: String(p.xml || ''),
    stages: asArray(p.stages).map((s: any) => ({ ...s, missing: asArray(s.missing), mainGems: asArray(s.mainGems) })),
  }));
}

// ── Build advice (tree, anoint, support gems) ─────────────────────────────────
/** A passive (or the path to it) worth taking; stats = the build with the path added. */
export type TreeAdviceNode = { id: string; name: string; type: string; cost: number; path: string[]; stats: PobStats };
/** A mastery effect to pick (cost 0 = switch an allocated mastery from `from`). */
export type TreeAdviceMastery = { id: string; name: string; effect: string; from?: string; cost: number; stats: PobStats };
/** An allocated branch that could be refunded; stats = the build without it. noValue: PoB measures nothing. */
export type TreeAdviceRemoval = { id: string; name: string; type: string; refund: number; nodes: string[]; stats: PobStats; noValue?: boolean };
export type TreeAdviceStep = {
  id: string; name: string; type: string; nodes: string[]; cost: number;
  remove: { id: string; name: string; nodes: string[]; refund: number }[];
  /** The build with every step up to this one applied. */
  stats: PobStats;
};
/** An amulet anoint to apply instead of the current one; stats = the build with it. */
export type AnointOption = { id: string; name: string; oils: string[]; stats: PobStats };
/** A support gem you have; stats = the build with it switched off (so the loss is what it adds). */
export type SupportValue = { name: string; level: number; quality: number; stats: PobStats };
/** Replace `remove` with `add` in the main link group; stats = the build with the swap. */
export type GemSwap = { add: string; remove: string; level: number; quality: number; stats: PobStats };

export type BuildAdvice = {
  base: PobStats;
  points: { used: number; available: number; free: number };
  /** Greedy respec: free points first, then refunds; url = the planned tree (official tree link). */
  plan: { steps: TreeAdviceStep[]; stats?: PobStats; url?: string };
  /** Best next passives, measured on top of the plan; compare their stats with afterPlan. */
  adds: TreeAdviceNode[];
  /** The build with the whole plan applied (= base if no plan). Adds, anoints and gems compare to it. */
  afterPlan: PobStats;
  masteries: TreeAdviceMastery[];
  removals: TreeAdviceRemoval[];
  /** The focus nodes asked for (e.g. a target build's), each valued on its own against base. */
  focus: TreeAdviceNode[];
  /** Amulet anoint: current anoint(s), the build without them, and better options. */
  anoints: { current: string[]; withoutStats?: PobStats; options: AnointOption[]; unavailable?: string };
  /** Support gems of the main skill's link group. */
  gems: { skill?: string; group?: string; supports: SupportValue[]; swaps: GemSwap[] };
};

/**
 * Where one build could be stronger, all measured by Path of Building: unspent points and respec
 * swaps (a verified plan), best next passives, mastery picks, weakest branches, the amulet anoint
 * and the main link's support gems. focus = node ids to value however far away (a target build's).
 */
export function calculateBuildAdvice(xml: string, focus: string[] = []): Promise<BuildAdvice> {
  const node = (n: any): TreeAdviceNode => ({ ...n, path: asArray(n.path), stats: n.stats || {} });
  return cachedRun({ mode: 'advice', xml, focus: [...focus].sort() }, p => ({
    base: p.base || {},
    points: p.points || { used: 0, available: 0, free: 0 },
    plan: {
      steps: asArray(p.plan?.steps).map((s: any) => ({
        ...s, nodes: asArray(s.nodes), stats: s.stats || {},
        remove: asArray(s.remove).map((r: any) => ({ ...r, nodes: asArray(r.nodes) })),
      })),
      stats: p.plan?.stats,
      url: p.plan?.url,
    },
    adds: asArray(p.adds).map(node),
    afterPlan: p.afterPlan || p.base || {},
    masteries: asArray(p.masteries) as TreeAdviceMastery[],
    removals: asArray(p.removals).map((r: any) => ({ ...r, nodes: asArray(r.nodes), stats: r.stats || {} })),
    focus: asArray(p.focus).map(node),
    anoints: {
      current: asArray(p.anoints?.current) as string[],
      withoutStats: p.anoints?.withoutStats,
      options: asArray(p.anoints?.options).map((a: any) => ({ ...a, oils: asArray(a.oils) })),
      unavailable: p.anoints?.unavailable,
    },
    gems: {
      skill: p.gems?.skill,
      group: p.gems?.group,
      supports: asArray(p.gems?.supports) as SupportValue[],
      swaps: asArray(p.gems?.swaps) as GemSwap[],
    },
  }));
}
