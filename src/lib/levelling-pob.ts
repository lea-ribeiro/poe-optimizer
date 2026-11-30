/**
 * "Levelling PoB": the goal build rewritten by headless Path of Building into one loadout per
 * roadmap stage (passive tree + gem setup with stage-appropriate gem levels), as an import code
 * you paste into PoB (Import/Export Build → Import from code).
 */
import type { ReverseStage } from './tree-engine';
import { GEM_STAGES, type GemPlan } from './gem-plan';
import type { PobStats } from './server/pob-engine';
import { levellingGear } from './levelling-tips';

export type LevellingStageCheck = {
  title: string;
  /** pathofexile.com passive tree link for this stage. */
  url?: string;
  points?: number;
  /** Character level the stats were calculated at. */
  level?: number;
  /** Gem names PoB didn't recognise (left out of that stage). */
  missing: string[];
  mainGems: string[];
  stats?: PobStats;
};
export type LevellingPob = { code: string; stages: LevellingStageCheck[] };

/** Stage titles double as PoB loadout names; braces are reserved there for loadout links. */
export function stageTitle(stage: ReverseStage, i: number) {
  return `${i + 1}. ${stage.label.replace(/^Campaign: /, '')} (${stage.levelRange})`.replace(/[{}]/g, '');
}

export async function fetchLevellingPob(xml: string, mainSkill: string, stages: ReverseStage[], plan: GemPlan, buildLevel: number): Promise<LevellingPob> {
  const last = stages.length - 1;
  const gear = levellingGear(plan.mainSkill?.tags);
  const body = {
    xml,
    mainSkill,
    stages: stages.map((stage, i) => {
      const gs = GEM_STAGES[Math.min(i, GEM_STAGES.length - 1)];
      const links = plan.stages[i];
      const mainUsable = !!links?.use[0] && !links.use[0].insteadOf;
      const lev = plan.levelling;
      return {
        title: stageTitle(stage, i),
        level: i === last ? buildLevel : Math.min(gs.maxLevel, buildLevel),
        links: gs.links,
        keepQuality: i >= 3,
        final: i === last,
        // Campaign stages: levelling uniques + plain weapon bases instead of the finished gear.
        ...(i < 3 ? { gear: { uniques: gear } } : {}),
        nodes: stage.cumulativeNodeIds.filter(id => /^\d+$/.test(id)),
        main: links ? links.use.map(x => x.gem.name) : [],
        gems: plan.stageGems[i] ?? {},
        // Stage 1 when the main skill arrives mid-stage: the levelling skill as its own group too.
        ...(i === 0 && lev && mainUsable
          ? { extra: { label: `Levelling: until ${lev.switchAt}`, gems: [lev.skill.name, ...lev.supports.map(s => s.name)] } }
          : {}),
      };
    }),
  };
  const res = await fetch('/api/levelling-pob', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'levelling PoB failed');
  return data;
}
