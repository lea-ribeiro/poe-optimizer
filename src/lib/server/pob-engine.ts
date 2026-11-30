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
const DISK_MODES = new Set(['nodepower', 'levelling']);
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
