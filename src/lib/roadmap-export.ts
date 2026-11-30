/**
 * Exports the Reverse Engineer levelling roadmap as one self-contained HTML file to share:
 * per stage the passives to take (value-ordered, with a small tree picture), the main skill links
 * you can run, then the gems to pick up act by act, the final gem setup and the key uniques.
 */
import type { ReverseStage, TreeNodeEntry } from './tree-engine';
import type { TreeNodeMap } from './tree-data';
import type { GemPlan, GemAcquisition } from './gem-plan';
import type { GemGroup } from './gem-analyzer';
import type { BuildItem } from './item-analyzer';
import { REPORT_CSS, esc } from './report-export';
import { slotLabel } from './slot-labels';
import type { LevellingPob } from './levelling-pob';
import { stageReminders, levellingUniquesFor, type BuildChoices } from './levelling-tips';

export type RoadmapData = {
  generatedAt: Date;
  className: string;
  ascendancy: string;
  buildLevel: number;
  skill: string;
  damageType: string;
  defenseType: string;
  dps: number;
  stages: ReverseStage[];
  nodeMap: TreeNodeMap;
  nodeValues?: Record<string, number> | null;
  gemPlan?: GemPlan | null;
  gemGroups: GemGroup[];
  choices?: BuildChoices | null;
  levellingPob?: LevellingPob | null;
  uniques: BuildItem[];
  divineRate: number;
};

const fmtVal = (v?: number) => (v === undefined || v < 0.5 ? '' : ` <span class="val">+${v >= 10 ? Math.round(v) : v.toFixed(1)}%</span>`);
const chaos = (c: number | undefined, div: number) => (!c ? '' : c >= div ? `${(c / div).toFixed(1)} div` : `${Math.round(c)}c`);

/** Main-tree nodes only (ascendancy trees live elsewhere on the canvas). */
function treeBounds(nodeMap: TreeNodeMap) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const n of Object.values(nodeMap)) {
    if (n.type === 'Ascendancy') continue;
    minX = Math.min(minX, n.x); maxX = Math.max(maxX, n.x);
    minY = Math.min(minY, n.y); maxY = Math.max(maxY, n.y);
  }
  return { minX, minY, w: maxX - minX, h: maxY - minY };
}

/** The whole tree as faint dots, defined once and reused by every stage picture. */
function treeBackground(nodeMap: TreeNodeMap) {
  const d = Object.values(nodeMap)
    .filter(n => n.type !== 'Ascendancy')
    .map(n => `M${Math.round(n.x)} ${Math.round(n.y)}h0`)
    .join('');
  return `<svg width="0" height="0" style="position:absolute"><defs><path id="tree-bg" d="${d}" stroke="#263247" stroke-width="40" stroke-linecap="round"/></defs></svg>`;
}

function stagePicture(stage: ReverseStage, prevIds: string[], nodeMap: TreeNodeMap, b: ReturnType<typeof treeBounds>) {
  const now = new Set(stage.cumulativeNodeIds.filter(id => nodeMap[id] && nodeMap[id].type !== 'Ascendancy'));
  const prev = new Set(prevIds);
  // Zoom to this stage's nodes (plus margin) so the path is readable.
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const id of now) {
    const n = nodeMap[id];
    minX = Math.min(minX, n.x); maxX = Math.max(maxX, n.x); minY = Math.min(minY, n.y); maxY = Math.max(maxY, n.y);
  }
  if (!isFinite(minX)) return '';
  const pad = 900;
  const w = Math.max(maxX - minX + 2 * pad, b.w * 0.25), h = Math.max(maxY - minY + 2 * pad, b.h * 0.2);
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const view = `${Math.round(cx - w / 2)} ${Math.round(cy - h / 2)} ${Math.round(w)} ${Math.round(h)}`;

  const edges: string[] = [];
  const dots: string[] = [];
  const drawn = new Set<string>();
  for (const id of now) {
    const n = nodeMap[id];
    for (const o of n.out ?? []) {
      const key = id < o ? `${id}|${o}` : `${o}|${id}`;
      if (!now.has(o) || drawn.has(key)) continue; // each edge once
      drawn.add(key);
      const m = nodeMap[o];
      const color = prev.has(id) && prev.has(o) ? '#3b82f6' : '#22c55e';
      edges.push(`<line x1="${Math.round(n.x)}" y1="${Math.round(n.y)}" x2="${Math.round(m.x)}" y2="${Math.round(m.y)}" stroke="${color}" stroke-width="28"/>`);
    }
    const r = n.type === 'Keystone' ? 95 : n.type === 'Notable' ? 70 : 42;
    dots.push(`<circle cx="${Math.round(n.x)}" cy="${Math.round(n.y)}" r="${r}" fill="${prev.has(id) ? '#3b82f6' : '#22c55e'}"/>`);
  }
  return `<svg viewBox="${view}" style="width:100%;max-height:340px;background:#0b0f17;border:1px solid var(--line);border-radius:10px;margin-top:10px" role="img" aria-label="Passive tree for ${esc(stage.label)}"><use href="#tree-bg"/>${edges.join('')}${dots.join('')}</svg>`;
}

function chip(g: GemAcquisition, insteadOf?: string) {
  const title = g.how + (g.reqLevel ? ` · requires level ${g.reqLevel}` : '');
  return `<span class="chip ${g.isSupport ? 'support' : 'skill'}" title="${esc(title)}">${esc(g.name)}${insteadOf ? ` <span class="muted" style="font-weight:400">(until ${esc(insteadOf)})</span>` : ''}</span>`;
}

function nodeList(title: string, nodes: TreeNodeEntry[], d: RoadmapData, withStats = false) {
  if (!nodes.length) return '';
  const sorted = d.nodeValues ? [...nodes].sort((a, b) => (d.nodeValues![b.id] ?? 0) - (d.nodeValues![a.id] ?? 0)) : nodes;
  return `<div class="mods"><p class="label prio-t">${esc(title)}</p><ul>${sorted.map(n =>
    `<li><b>${esc(n.name)}</b>${fmtVal(d.nodeValues?.[n.id])}${withStats && n.stats?.length ? `<br><span class="muted small">${esc(n.stats.join(' '))}</span>` : ''}</li>`).join('')}</ul></div>`;
}

export function buildRoadmapHtml(d: RoadmapData): string {
  const title = `${d.ascendancy || d.className} ${d.skill}`.trim();
  const date = d.generatedAt.toLocaleDateString(undefined, { dateStyle: 'medium' });
  const bounds = treeBounds(d.nodeMap);
  const plan = d.gemPlan;

  const stages = d.stages.map((s, i) => {
    if (!s.newNodeIds.length && !plan?.stages[i]?.use.length) return '';
    const prevIds = i > 0 ? d.stages[i - 1].cumulativeNodeIds : [];
    const g = plan?.stages[i];
    const gems = g ? `
      <h3>Main skill links</h3>
      <div class="chips">${g.use.map(x => chip(x.gem, x.insteadOf)).join('') || '<span class="muted small">None of the main skill gems yet: level with another skill.</span>'}</div>
      ${i === 0 && plan?.levelling ? `<p class="small prio-t">Level with <b>${esc(plan.levelling.skill.name)}</b> (${esc(plan.levelling.skill.how)})${plan.levelling.supports.length ? ` linked to ${esc(plan.levelling.supports.map(x => x.name).join(' + '))}` : ''}, and switch to ${esc(plan.mainSkill?.name ?? 'the main skill')} at ${esc(plan.levelling.switchAt)}.</p>` : ''}
      ${g.later.length ? `<p class="small muted">Later: ${esc(g.later.map(x => `${x.gem.name} (${x.reason})`).join(' · '))}</p>` : ''}` : '';
    return `
  <article class="card">
    <div class="card-head">
      <span class="rank">Stage ${i + 1}</span>
      <span class="slot">${esc(s.label)}</span>
      <span class="price">${esc(s.levelRange)}</span>
    </div>
    ${s.labNote ? `<p class="small prio-t">${esc(s.labNote)}</p>` : ''}
    ${stageReminders(i, d.choices).map(r => `<p class="small">⚑ ${esc(r)}</p>`).join('')}
    ${d.levellingPob?.stages[i]?.stats ? `<p class="small muted">In Path of Building at level ${d.levellingPob.stages[i].level ?? '?'}: <b>${Math.round(d.levellingPob.stages[i].stats!.Life ?? 0).toLocaleString()}</b> life, <b>${Math.round(d.levellingPob.stages[i].stats!.CombinedDPS ?? 0).toLocaleString()}</b> DPS${i < 3 ? ' (levelling uniques + a plain weapon, no rares: a floor)' : ' (finished gear)'}.</p>` : ''}
    ${d.levellingPob?.stages[i]?.url ? `<p class="small"><a href="${esc(d.levellingPob.stages[i].url!)}">Open this stage's tree on pathofexile.com</a></p>` : ''}
    ${gems}
    <h3>Passives <span class="muted small" style="text-transform:none;letter-spacing:0">(+${s.newNodeIds.length} points, ${s.cumulativeNodeIds.length} total)</span></h3>
    <div class="cols">
      ${nodeList('Keystones', s.newKeystones, d, true)}
      ${nodeList('Ascendancy', s.newAscendancy, d, true)}
      ${nodeList('Notables', s.newNotables, d)}
    </div>
    ${s.minorCount ? `<p class="small muted">+ ${s.minorCount} small passives along the way.</p>` : ''}
    ${stagePicture(s, prevIds, d.nodeMap, bounds)}
    <p class="small muted">Blue: taken in earlier stages · Green: take in this stage.</p>
  </article>`;
  }).join('');

  let byAct = '';
  if (plan?.shoppingList.length) {
    const groups = new Map<string, GemAcquisition[]>();
    for (const g of plan.shoppingList) {
      const key = g.kind === 'trade' ? 'Buy on trade' : g.kind === 'transfigured' ? 'Labyrinth (Divine Font) or trade' : `Act ${g.act}`;
      groups.set(key, [...(groups.get(key) ?? []), g]);
    }
    byAct = `
  <section>
    <h2>Gems to pick up, act by act</h2>
    <p class="note">For a ${esc(d.className)}: free quest rewards first, otherwise the earliest vendor (from the PoE wiki).${plan.mainSkill ? ` Main skill <b class="prio-t">${esc(plan.mainSkill.name)}</b>: ${esc(plan.mainSkill.how)}${plan.mainSkill.reqLevel ? ` (level ${plan.mainSkill.reqLevel})` : ''}.` : ''}</p>
    <div class="cols">${[...groups.entries()].map(([act, list]) => `
      <div class="mods"><p class="label prio-t">${esc(act)}</p><ul>${list.map(g =>
        `<li><b class="${g.isSupport ? '' : 'prio-t'}">${esc(g.name)}</b>${g.reqLevel ? ` <span class="muted">· lvl ${g.reqLevel}</span>` : ''}<br><span class="muted small">${esc(g.how)}</span></li>`).join('')}</ul></div>`).join('')}
    </div>
  </section>`;
  }

  const finalGems = d.gemGroups.length ? `
  <section>
    <h2>Final gem setup</h2>
    <div class="cols">${d.gemGroups.map(gr => `
      <div class="mods"><p class="label prio-t">${esc(gr.slot)} · ${gr.links}L</p><ul>${gr.gems.map(g =>
        `<li>${esc(g.name)} <span class="muted">${g.level}/${g.quality}%</span>${(g.price ?? 0) > 1 ? ` <span class="prio-t small">~${Math.round(g.price!)}c</span>` : ''}</li>`).join('')}</ul></div>`).join('')}
    </div>
  </section>` : '';

  const uniques = d.uniques.length ? `
  <section>
    <h2>Key unique items</h2>
    <ul>${[...d.uniques].sort((a, b) => (b.estimatedPrice ?? 0) - (a.estimatedPrice ?? 0)).map(u =>
      `<li><b class="unique">${esc(u.name)}</b> <span class="muted">${esc(slotLabel(u.slot))}</span>${u.estimatedPrice ? ` <span class="prio-t">~${esc(chaos(u.estimatedPrice, d.divineRate))}</span>` : ''}</li>`).join('')}</ul>
  </section>` : '';

  const levUniques = plan?.mainSkill ? levellingUniquesFor(plan.mainSkill.tags) : [];
  const levellingUniques = levUniques.length ? `
  <section>
    <h2>Levelling uniques</h2>
    <p class="note">Cheap uniques commonly used in the campaign that suit this kind of skill.</p>
    <ul>${levUniques.map(u => `<li><b class="unique">${esc(u.name)}</b> <span class="muted">${esc(u.slot)}</span>: ${esc(u.why)}</li>`).join('')}</ul>
  </section>` : '';

  const pobCode = d.levellingPob?.code ? `
  <section>
    <h2>Levelling PoB</h2>
    <p class="note">Every stage below as a loadout in Path of Building (passive tree + gem setup with the gem levels you'd have then). Copy the code, then in Path of Building: Import/Export Build → Import from code, and switch stages with the Loadout dropdown. Campaign stages use levelling uniques and a plain weapon; from maps on, the finished gear. Set the character level to the stage's to match the numbers on each stage.</p>
    <textarea readonly style="width:100%;height:90px;background:#0b0f17;color:#cbd5e1;border:1px solid var(--line);border-radius:10px;padding:8px;font:11px ui-monospace,monospace;word-break:break-all">${esc(d.levellingPob.code)}</textarea>
  </section>` : '';

  const choices = d.choices ? `<span>Bandits: <b>${esc(d.choices.bandit.label)}</b></span>${d.choices.pantheonMajor || d.choices.pantheonMinor ? `<span>Pantheon: <b>${esc([d.choices.pantheonMajor, d.choices.pantheonMinor].filter(Boolean).join(' + '))}</b></span>` : ''}` : '';

  const orderNote = d.nodeValues
    ? 'Passives are taken in order of <b>value per point</b>: Path of Building measured how much DPS and EHP each passive adds to the finished build (the green %), and each stage takes the best-value paths first while always staying a connected tree.'
    : 'Passives are taken nearest-first from the class start.';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · Levelling roadmap</title>
<style>${REPORT_CSS}</style>
</head>
<body>
${treeBackground(d.nodeMap)}
<main>
  <header>
    <h1>${esc(title)}: levelling roadmap</h1>
    <div class="meta">
      <span>${esc(d.className)}${d.ascendancy ? ` · <b>${esc(d.ascendancy)}</b>` : ''}</span>
      <span>Based on a level ${d.buildLevel} build</span>
      <span>Made ${esc(date)}</span>
      ${choices}
    </div>
    <div class="stats">
      <div class="stat"><div class="k">Main skill</div><div class="v" style="font-size:15px">${esc(d.skill)}</div></div>
      <div class="stat"><div class="k">Damage · Defence</div><div class="v" style="font-size:15px">${esc(d.damageType)} · ${esc(d.defenseType)}</div></div>
      <div class="stat"><div class="k">Final DPS</div><div class="v">${d.dps >= 1e6 ? `${(d.dps / 1e6).toFixed(1)}M` : `${Math.round(d.dps / 1e3)}k`}</div></div>
    </div>
  </header>
  <p class="note">${orderNote}</p>
  ${pobCode}
  <section>
    <h2>Stage by stage</h2>
    ${stages}
  </section>
  ${byAct}
  ${finalGems}
  ${levellingUniques}
  ${uniques}
  <footer>Made with Exile's Lens. Gem sources from the PoE wiki; passive values from Path of Building using the finished build's gear and configuration, so treat early-stage values as a guide to priority, not exact numbers.</footer>
</main>
</body>
</html>`;
}
