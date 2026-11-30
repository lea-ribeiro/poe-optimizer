'use client';

import { useState } from 'react';
import { processPoB } from '@/lib/pob-decoder';
import { analyzeBuildArchetype } from '@/lib/pob-analyzer';
import { analyzeBuildGems } from '@/lib/gem-analyzer';
import { getActiveNodeIds, type ReverseStage } from '@/lib/tree-engine';
import type { TreeNodeMap } from '@/lib/tree-data';
import type { GemPlan } from '@/lib/gem-plan';
import { checkProgress, type ProgressReport } from '@/lib/progress-check';

type Props = { stages: ReverseStage[]; nodeMap: TreeNodeMap; gemPlan?: GemPlan | null };

/** "Where am I?": paste the character you're levelling and see where it stands against the roadmap. */
export default function ProgressCheckSection({ stages, nodeMap, gemPlan }: Props) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<ProgressReport | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const doc = await processPoB(code);
      const build = doc.PathOfBuilding?.Build?.[0]?.$ ?? {};
      const arch = analyzeBuildArchetype(doc);
      setReport(checkProgress({
        level: parseInt(build.level ?? '1') || 1,
        nodeIds: getActiveNodeIds(doc),
        className: build.className ?? '',
        mainSkill: arch.mainSkillName,
        gemGroups: await analyzeBuildGems(doc),
        stages,
        nodeMap,
        plan: gemPlan,
      }));
    } catch (e: any) {
      setError(e.message || 'Could not read that PoB.');
    } finally {
      setBusy(false);
    }
  };

  const stage = report ? stages[report.stageIdx] : null;

  return (
    <section className="bg-slate-900 rounded-2xl border border-cyan-900/40 p-6 space-y-4">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h3 className="text-sm font-black text-cyan-400 uppercase tracking-widest">Where am I?</h3>
          <p className="text-[11px] text-slate-400 mt-1">
            Levelling this build? Import your character into Path of Building (Import/Export Build → Import from website), copy its code and paste it here to see which
            stage you&apos;re at, the passives to take next and what to change in your links.
          </p>
        </div>
        {!open && (
          <button onClick={() => setOpen(true)} className="px-4 py-2 text-[10px] font-black uppercase tracking-widest text-cyan-300 bg-cyan-900/20 hover:bg-cyan-900/40 border border-cyan-800/40 rounded-lg transition-colors">
            Check my character
          </button>
        )}
      </div>

      {open && (
        <div className="space-y-3">
          <textarea
            className="w-full h-24 p-3 bg-slate-950 text-cyan-100 border border-slate-700 rounded-xl focus:ring-2 focus:ring-cyan-600 font-mono text-[10px] resize-none"
            placeholder="Paste your current character's PoB code or pobb.in / pob.party link…"
            value={code}
            onChange={e => setCode(e.target.value)}
          />
          <div className="flex gap-2 items-center">
            <button onClick={run} disabled={busy || !code.trim()} className="px-4 py-2 text-[10px] font-black uppercase tracking-widest text-white bg-cyan-700 hover:bg-cyan-600 disabled:opacity-50 rounded-lg transition-colors">
              {busy ? 'Checking…' : 'Check progress'}
            </button>
            {error && <span className="text-[11px] text-red-400 font-bold">{error}</span>}
          </div>
        </div>
      )}

      {report && stage && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="bg-slate-950 rounded-xl border border-slate-800 p-4 space-y-1">
            <p className="text-[9px] font-black text-slate-500 uppercase tracking-wider">You are at</p>
            <p className="text-sm font-black text-white">Stage {report.stageIdx + 1}: {stage.label}</p>
            <p className="text-[11px] text-slate-400">Level {report.level} · {report.onPath} of the stage&apos;s {report.stageTarget} passives taken</p>
            {report.offPathNotables.length + report.offPathMinor > 0 && (
              <div className="pt-2">
                <p className="text-[10px] font-black text-amber-500 uppercase tracking-wider">Not in the goal tree (respec later)</p>
                <p className="text-[11px] text-slate-300">
                  {report.offPathNotables.map(n => n.name).join(', ')}
                  {report.offPathMinor > 0 && <span className="text-slate-500">{report.offPathNotables.length ? ' + ' : ''}{report.offPathMinor} small passive{report.offPathMinor === 1 ? '' : 's'}</span>}
                </p>
              </div>
            )}
          </div>

          <div className="bg-slate-950 rounded-xl border border-slate-800 p-4 space-y-1">
            <p className="text-[9px] font-black text-slate-500 uppercase tracking-wider">
              {report.aheadOfStage ? "You're ahead: next stage's passives" : 'Passives to take next'}
            </p>
            {report.nextNotables.length === 0 && report.nextMinor === 0 ? (
              <p className="text-[11px] text-green-400 font-bold">Tree is up to date with the roadmap.</p>
            ) : (
              <>
                {report.nextNotables.map(n => <p key={n.id} className="text-[11px] font-bold text-blue-300">{n.name}</p>)}
                {report.nextMinor > 0 && <p className="text-[10px] text-slate-500">+ {report.nextMinor} small passives on the way</p>}
              </>
            )}
          </div>

          <div className="bg-slate-950 rounded-xl border border-slate-800 p-4 space-y-1">
            <p className="text-[9px] font-black text-slate-500 uppercase tracking-wider">Main links</p>
            {!report.gems ? (
              <p className="text-[11px] text-slate-500">Gem plan still loading.</p>
            ) : (
              <>
                {report.gems.stageSkill && report.gems.yourSkill && report.gems.stageSkill.toLowerCase() !== report.gems.yourSkill.toLowerCase() && (
                  <p className="text-[11px] text-amber-300">Roadmap uses <b>{report.gems.stageSkill}</b> here; you&apos;re on {report.gems.yourSkill}.</p>
                )}
                {report.gems.missing.length ? (
                  <p className="text-[11px] text-slate-300">Add to your main link: <span className="text-blue-300 font-bold">{report.gems.missing.join(', ')}</span></p>
                ) : (
                  <p className="text-[11px] text-green-400 font-bold">Your main links match this stage.</p>
                )}
                {report.gems.available.length > 0 && (
                  <p className="text-[10px] text-slate-500 pt-1">Gems from the goal build you can already get: {report.gems.available.join(', ')}</p>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
