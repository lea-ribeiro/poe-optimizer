/**
 * Builds a single, self-contained HTML report of an Optimize analysis that can be sent to someone
 * as a file (Discord, email...) and opened in any browser — no server, no scripts, inline styles.
 * Item icons and trade links point at public URLs, so they work whenever the reader is online.
 */
import { slotLabel } from './slot-labels';
import type { BuildItem } from './item-analyzer';
import type { RankedGap } from './upgrade-ranking';
import type { GemDiffRow, FlatGem } from './gem-diff';
import type { TreeDiffResult, MasteryDiffEntry, ClusterJewelDiff, TreeNodeEntry } from './tree-engine';
import { formatPct } from './swap-impact';
import { bestBuys, itemModLines, type FoundSlot, type FoundListing } from './upgrade-finder';
import { impactVs, worthOf, oilName, type BuildAdvice } from './build-advice';

export type ReportData = {
  generatedAt: Date;
  league: string;
  divineRate: number;
  budgetDivine: number;
  character: {
    className: string;
    ascendancy: string;
    level: string;
    skill: string;
    damageType: string;
    defenseType: string;
    styles: string[];
    dps: number;
    targetDps?: number;
  };
  hasTarget: boolean;
  simulation: 'idle' | 'pending' | 'done' | 'error';
  ranked: RankedGap[];
  tradeUrls: Record<string, string>;
  totalCostChaos: number;
  gems?: { rows: GemDiffRow[]; extraCurrent: FlatGem[] };
  /** "Find Upgrades" results: real trade listings tested in the build. */
  found?: FoundSlot[];
  tree?: TreeDiffResult | null;
  mastery?: MasteryDiffEntry[];
  cluster?: ClusterJewelDiff | null;
  /** Tree, anoint and gem advice for the build on its own (Tree Advice / Support Gems sections). */
  advice?: BuildAdvice;
};

export const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const cleanMod = (m: string) => m.replace(/\{.*?\}/g, '').trim();
const safeUrl = (u?: string) => (u && /^https:\/\//.test(u) ? u : '');

function price(chaos: number | undefined, divineRate: number) {
  if (!chaos) return '';
  return chaos >= divineRate ? `${(chaos / divineRate).toFixed(1)} div` : `${Math.round(chaos)}c`;
}
function dps(n?: number) {
  if (!n) return 'N/A';
  return n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : `${Math.round(n)}`;
}
function rarityClass(item?: BuildItem) {
  const r = (item?.rarity || '').toUpperCase();
  return r === 'UNIQUE' ? 'unique' : r === 'RARE' ? 'rare' : r === 'MAGIC' ? 'magic' : 'normal';
}
function pctClass(v: number) {
  return v >= 0.5 ? 'good' : v <= -0.5 ? 'bad' : 'muted';
}

function itemName(item?: BuildItem) {
  if (!item) return '<span class="muted">Empty slot</span>';
  const icon = safeUrl(item.icon);
  return `<span class="item">${icon ? `<img src="${esc(icon)}" alt="" loading="lazy">` : ''}<span class="${rarityClass(item)}">${esc(item.name)}</span></span>`;
}

function priceSource(item: BuildItem) {
  const m = item.market;
  if (item.rarity === 'UNIQUE') return 'poe.ninja';
  if (m?.status === 'done' && m.count) return `${m.count} similar listed`;
  if (m?.status === 'pending') return 'price not loaded yet';
  return 'rough estimate';
}

function upgradeCard(r: RankedGap, idx: number, d: ReportData) {
  const g = r.gear, t = g.target!;
  const tag = r.priority === 3 ? ['crit', 'Big change'] : r.priority === 2 ? ['prio', 'Notable'] : ['minor', 'Minor'];
  const trade = safeUrl(d.tradeUrls[g.slot]);
  const imp = r.impact;
  const missing = g.upgrades.filter(u => u.type === 'Missing');
  const better = g.upgrades.filter(u => u.type !== 'Missing');
  const isUniqueSwap = t.rarity === 'UNIQUE' && g.current?.rarity !== 'UNIQUE';

  return `
  <article class="card">
    <div class="card-head">
      <span class="rank">#${idx + 1}</span>
      <span class="slot">${esc(slotLabel(g.slot))}</span>
      <span class="tag ${tag[0]}">${tag[1]}</span>
      <span class="price">${esc(price(t.estimatedPrice, d.divineRate)) || '<span class="muted">no price</span>'}</span>
    </div>
    <div class="swap">${itemName(g.current)} <span class="arrow">→</span> ${itemName(t)}</div>
    ${t.estimatedPrice ? `<p class="small muted">Price: ${esc(priceSource(t))}</p>` : ''}
    ${imp ? `
    <div class="impact">
      <span class="${pctClass(imp.dpsPct)}">${formatPct(imp.dpsPct)} DPS</span>
      <span class="${pctClass(imp.ehpPct)}">${formatPct(imp.ehpPct)} EHP</span>
      ${r.value !== null && t.estimatedPrice ? `<span class="muted">${r.value > 0 ? `${r.value.toFixed(r.value >= 10 ? 0 : 1)}% power per divine` : 'no overall gain'}</span>` : ''}
    </div>
    ${imp.warnings.map(w => `<p class="warn">⚠ ${esc(w)}</p>`).join('')}` : ''}
    ${isUniqueSwap ? `<p class="small">Replace your item with <span class="unique">${esc(t.name)}</span>.</p>` : `
    ${missing.length ? `<div class="mods"><p class="label bad">Missing on your item</p><ul>${missing.map(u => `<li>${esc(cleanMod(u.mod))}</li>`).join('')}</ul></div>` : ''}
    ${better.length ? `<div class="mods"><p class="label prio-t">Higher values on the target</p><ul>${better.map(u => `<li>${esc(cleanMod(u.mod))} <span class="muted">${esc(u.currentValue)} → </span><b>${esc(u.targetValue)}</b></li>`).join('')}</ul></div>` : ''}`}
    ${trade ? `<a class="btn" href="${esc(trade)}" target="_blank" rel="noopener noreferrer">Search on trade site ↗</a>` : ''}
  </article>`;
}

function listingPrice(l: FoundListing, divineRate: number) {
  return l.priceChaos >= divineRate ? `${(l.priceChaos / divineRate).toFixed(1)} div` : `${Math.round(l.priceChaos)}c`;
}
function gains(l: FoundListing) {
  return `<span class="${pctClass(l.impact.dpsPct)}">${formatPct(l.impact.dpsPct)} DPS</span> <span class="${pctClass(l.impact.ehpPct)}">${formatPct(l.impact.ehpPct)} EHP</span>`;
}

function foundSection(d: ReportData) {
  if (!d.found) return '';
  const buys = bestBuys(d.found);
  const none = d.found.filter(f => !f.picks.length);
  const cards = buys.map((f, i) => {
    const b = f.picks[0];
    const alts = f.picks.slice(1, 4);
    const url = safeUrl(f.searchUrl);
    return `
  <article class="card">
    <div class="card-head">
      <span class="rank">#${i + 1}</span>
      <span class="slot">${esc(slotLabel(f.slot))}</span>
      <span class="price">${esc(listingPrice(b, d.divineRate))}</span>
    </div>
    <div class="swap">${itemName(f.current)} <span class="arrow">→</span> <span class="rare">${esc(b.name)}</span></div>
    <div class="impact">${gains(b)} <span class="muted">${b.value.toFixed(b.value >= 10 ? 0 : 1)}% power per divine</span></div>
    ${b.impact.warnings.map(w => `<p class="warn">⚠ ${esc(w)}</p>`).join('')}
    <div class="mods"><p class="label prio-t">Item mods</p><ul>${itemModLines(b.itemString).map(m => `<li>${esc(m)}</li>`).join('')}</ul></div>
    ${b.whisper ? `<p class="small muted">Whisper to buy (paste in game chat):</p><p class="small" style="user-select:all;word-break:break-word;background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:6px 8px">${esc(b.whisper)}</p>` : b.instantBuyout ? `<p class="small muted">Instant buyout: open the trade link below and buy <b>${esc(b.name)}</b> (${esc(listingPrice(b, d.divineRate))}) directly, no whisper needed.</p>` : ''}
    ${alts.length ? `<div class="mods"><p class="label muted">Other options</p><ul>${alts.map(a => `<li>${esc(a.name)} — ${gains(a)} <b class="prio-t">${esc(listingPrice(a, d.divineRate))}</b></li>`).join('')}</ul></div>` : ''}
    ${url ? `<a class="btn" href="${esc(url)}" target="_blank" rel="noopener noreferrer">See similar items on trade ↗</a>` : ''}
  </article>`;
  }).join('');
  return `
  <section>
    <h2>Upgrades you can buy right now</h2>
    <p class="note">Path of Building worked out which stats matter most in each slot for this build. The trade site was then searched for items that keep what the current item gives and add more. Every listing was equipped in this build to measure the real gain. Ranked by power gained (% DPS + % EHP) per divine. Listings sell fast; if one is gone, use the link for similar items.</p>
    ${cards || '<p class="muted">No listing within the price limit beat the current gear.</p>'}
    ${none.length ? `<p class="small muted">No upgrade found within the price limit for: ${esc(none.map(f => slotLabel(f.slot)).join(', '))}.</p>` : ''}
  </section>`;
}

function impactSpans(stats: Record<string, number>, ref: Record<string, number>) {
  const i = impactVs(stats, ref);
  return `<span class="${pctClass(i.dpsPct)}">${formatPct(i.dpsPct)} DPS</span> <span class="${pctClass(i.ehpPct)}">${formatPct(i.ehpPct)} EHP</span>`;
}
const pts = (n: number) => `${n} pt${n === 1 ? '' : 's'}`;

function treeAdviceSection(d: ReportData) {
  const a = d.advice;
  if (!a) return '';
  const url = safeUrl(a.plan.url);
  const steps = a.plan.steps.map((s, i) => `<li><b class="good">${esc(s.name)}</b> <span class="muted">(${pts(s.cost)})</span>${
    s.remove.length ? ` · refund <span class="bad">${esc(s.remove.map(r => r.name + (r.refund > 1 ? ` (${r.refund})` : '')).join(', '))}</span>` : ''
  } <span class="muted">→ ${i === a.plan.steps.length - 1 ? 'total' : 'so far'}:</span> ${impactSpans(s.stats, a.base)}</li>`).join('');
  const adds = a.adds.slice(0, 6).map(n => `<li>${esc(n.name)} <span class="muted">(${pts(n.cost)})</span> — ${impactSpans(n.stats, a.afterPlan)}</li>`).join('');
  const masteries = a.masteries.slice(0, 4).map(m => `<li><b>${esc(m.name)}</b>: ${esc(m.effect)}${m.from ? ` <span class="muted">(instead of ${esc(m.from)})</span>` : ''} — ${impactSpans(m.stats, a.base)}</li>`).join('');
  const noValue = a.removals.filter(r => r.noValue);
  const anoints = a.anoints.options.slice(0, 4).map(o => `<li><b>${esc(o.name)}</b> <span class="muted">(${esc(o.oils.map(oilName).join(' + '))})</span> — ${impactSpans(o.stats, a.afterPlan)}</li>`).join('');
  const anointNow = a.anoints.current.length
    ? `<p class="small muted">Now: ${esc(a.anoints.current.join(', '))}${a.anoints.withoutStats ? `, worth ${impactSpans(a.afterPlan, a.anoints.withoutStats)}` : ''}. Gains below include losing it.</p>`
    : '';
  return `
  <section>
    <h2>Passive tree advice</h2>
    <p class="note">${a.points.used} / ${a.points.available} passive points used${a.points.free > 0 ? ` (<b>${a.points.free} unspent</b>)` : ''}. Every change below was tested in this build with Path of Building.</p>
    <article class="card">
      <div class="card-head"><span class="slot">Respec plan</span>${a.plan.stats ? `<span class="price">${impactSpans(a.plan.stats, a.base)}</span>` : ''}</div>
      ${steps ? `<ol class="small">${steps}</ol>
      <p class="small muted">Each step was tested with every earlier step applied. No step loses more than 5% DPS or EHP; passives Path of Building can't measure are never refunded.</p>
      ${url ? `<a class="btn" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Open the planned tree ↗</a>` : ''}`
      : '<p class="small muted">No change found that is clearly stronger. By Path of Building\'s measure the tree is already efficient.</p>'}
    </article>
    <div class="cols">
      ${adds ? `<div class="mods"><p class="label prio-t">Best next passives${steps ? ' (after the plan)' : ''}</p><ul>${adds}</ul></div>` : ''}
      ${masteries ? `<div class="mods"><p class="label prio-t">Masteries</p><ul>${masteries}</ul></div>` : ''}
      ${anoints ? `<div class="mods"><p class="label prio-t">Amulet anoint</p>${anointNow}<ul>${anoints}</ul></div>` : ''}
    </div>
    ${noValue.length ? `<p class="small muted">Path of Building sees no value in: ${esc(noValue.map(r => r.name).join(', '))}. Often utility it can't measure; keep them if they do something for you.</p>` : ''}
  </section>`;
}

function gemAdviceSection(d: ReportData) {
  const a = d.advice;
  if (!a?.gems.supports.length) return '';
  const supports = [...a.gems.supports]
    .sort((x, y) => worthOf(x.stats, a.afterPlan).power - worthOf(y.stats, a.afterPlan).power)
    .map(s => `<li>${esc(s.name)} <span class="muted">${s.level}/${s.quality}</span> — adds ${impactSpans(a.afterPlan, s.stats)}</li>`).join('');
  const swaps = a.gems.swaps.map(s => `<li><span class="bad">${esc(s.remove)}</span> → <b class="good">${esc(s.add)}</b> <span class="muted">${s.level}/${s.quality}</span> — ${impactSpans(s.stats, a.afterPlan)}</li>`).join('');
  return `
  <section>
    <h2>Support gems${a.gems.skill ? ` · ${esc(a.gems.skill)}` : ''}</h2>
    <p class="note">Every support gem that fits the main skill was tried in its link with Path of Building${a.plan.steps.length ? ', with the passive tree plan above applied' : ''}.</p>
    <div class="cols">
      <div class="mods"><p class="label prio-t">What each support adds (weakest first)</p><ul>${supports}</ul></div>
      <div class="mods"><p class="label prio-t">Better supports</p>${swaps ? `<ul>${swaps}</ul>` : '<p class="small muted">None: the link is already well chosen.</p>'}</div>
    </div>
  </section>`;
}

function nodeList(title: string, nodes: TreeNodeEntry[] | undefined, cls: string) {
  if (!nodes?.length) return '';
  return `<div class="mods"><p class="label ${cls}">${esc(title)}</p><ul>${nodes.map(n => `<li>${esc(n.name)}</li>`).join('')}</ul></div>`;
}

function gemsSection(d: ReportData) {
  const rows = (d.gems?.rows || []).filter(r => r.missing || r.levelUp || r.qualityUp || r.linksUp);
  if (!rows.length) return '';
  const cell = (up: boolean, from: string, to: string, missing: boolean) =>
    missing ? `<b class="bad">${esc(to)}</b>` : up ? `<span class="muted">${esc(from)}→</span><b class="prio-t">${esc(to)}</b>` : `<span class="muted">${esc(to)}</span>`;
  return `
  <section>
    <h2>Gems</h2>
    <p class="small muted">Gems the target uses that you're missing (red) or have at a lower level, quality or link count.</p>
    <div class="table-wrap"><table>
      <thead><tr><th>Gem</th><th>Links</th><th>Level</th><th>Quality</th><th>Price</th></tr></thead>
      <tbody>${rows.map(r => `<tr>
        <td class="${r.missing ? 'bad' : ''}">${r.missing ? '+ ' : ''}${esc(r.tGem.name)}</td>
        <td>${cell(r.linksUp, `${r.cGem?.groupLinks}L`, `${r.tGem.groupLinks}L`, r.missing)}</td>
        <td>${cell(r.levelUp, `${r.cGem?.level}`, `${r.tGem.level}`, r.missing)}</td>
        <td>${cell(r.qualityUp, `${r.cGem?.quality}%`, `${r.tGem.quality}%`, r.missing)}</td>
        <td class="muted">${(r.tGem.price ?? 0) > 1 ? `~${Math.round(r.tGem.price!)}c` : ''}</td>
      </tr>`).join('')}</tbody>
    </table></div>
  </section>`;
}

function treeSection(d: ReportData) {
  const t = d.tree;
  const mastery = d.mastery || [];
  const cluster = d.cluster;
  if (!t && !mastery.length && !cluster) return '';
  const body = [
    nodeList('Keystones to take', t?.keystonesOnlyInTarget, 'good'),
    nodeList('Keystones to drop', t?.keystonesOnlyInCurrent, 'bad'),
    nodeList('Ascendancy to take', t?.ascendancyOnlyInTarget, 'good'),
    nodeList('Ascendancy to drop', t?.ascendancyOnlyInCurrent, 'bad'),
    nodeList('Notables to take', t?.notablesOnlyInTarget, 'good'),
    nodeList('Notables to drop', t?.notablesOnlyInCurrent, 'bad'),
    mastery.length ? `<div class="mods"><p class="label prio-t">Mastery changes</p><ul>${mastery.map(m =>
      `<li><b>${esc(m.masteryName)}</b>: ${m.status === 'added' ? esc(m.targetEffect) : m.status === 'removed' ? `<span class="muted">drop</span> ${esc(m.currentEffect)}` : `${esc(m.currentEffect)} <span class="muted">→</span> ${esc(m.targetEffect)}`}</li>`).join('')}</ul></div>` : '',
    cluster?.onlyInTarget.length ? `<div class="mods"><p class="label good">Cluster jewel notables to get</p><ul>${cluster.onlyInTarget.map(n => `<li>${esc(n)}</li>`).join('')}</ul></div>` : '',
  ].join('');
  const minor = t ? `<p class="small muted">${t.sharedNodeCount} passives already shared · ${t.minorNodesOnlyInTargetCount} small passives to add · ${t.minorNodesOnlyInCurrentCount} to remove</p>` : '';
  if (!body && !minor) return '';
  return `<section><h2>Passive tree</h2>${minor}<div class="cols">${body}</div></section>`;
}

/** Shared look for exported reports (upgrade report + levelling roadmap). */
export const REPORT_CSS = `
  :root { color-scheme: dark; --bg:#0b0f17; --card:#121826; --line:#1f2a3c; --text:#dbe2ee; --muted:#7c879b;
    --amber:#f5a524; --good:#4ade80; --bad:#f87171; --unique:#c8803e; --rare:#ffff77; --magic:#8888ff; --blue:#93c5fd; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--text); font:14px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; }
  main { max-width: 920px; margin: 0 auto; padding: 24px 16px 48px; }
  header { border-bottom:1px solid var(--line); padding-bottom:16px; margin-bottom:24px; }
  h1 { margin:0 0 4px; font-size:26px; color:var(--amber); letter-spacing:-.02em; }
  h2 { font-size:15px; text-transform:uppercase; letter-spacing:.08em; color:var(--amber); margin:32px 0 8px; }
  h3 { font-size:13px; text-transform:uppercase; letter-spacing:.06em; margin:14px 0 6px; color:var(--text); }
  .meta { display:flex; flex-wrap:wrap; gap:6px 16px; color:var(--muted); font-size:13px; }
  .meta b { color:var(--text); }
  .stats { display:grid; grid-template-columns:repeat(auto-fit,minmax(140px,1fr)); gap:8px; margin-top:16px; }
  .stat { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:10px 12px; }
  .stat .k { font-size:11px; text-transform:uppercase; letter-spacing:.06em; color:var(--muted); }
  .stat .v { font-size:18px; font-weight:700; }
  .note { background:var(--card); border:1px solid var(--line); border-left:3px solid var(--amber); border-radius:8px; padding:10px 12px; font-size:13px; color:var(--muted); }
  .card { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:14px 16px; margin:10px 0; }
  .card-head { display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:8px; }
  .rank { font-weight:800; color:var(--amber); }
  .slot { font-weight:700; text-transform:uppercase; font-size:12px; letter-spacing:.06em; }
  .price { margin-left:auto; font-weight:800; color:var(--amber); }
  .tag { font-size:10px; font-weight:800; text-transform:uppercase; letter-spacing:.06em; padding:2px 8px; border-radius:99px; border:1px solid; }
  .tag.crit { color:var(--bad); border-color:#7f1d1d; } .tag.prio { color:var(--amber); border-color:#78350f; } .tag.minor { color:var(--muted); border-color:var(--line); }
  .swap { display:flex; align-items:center; gap:8px; flex-wrap:wrap; font-weight:600; }
  .item { display:inline-flex; align-items:center; gap:6px; }
  .item img { width:32px; height:32px; object-fit:contain; }
  .arrow { color:var(--muted); }
  .impact { display:flex; flex-wrap:wrap; gap:4px 14px; font-weight:800; margin-top:8px; }
  .warn { color:var(--bad); font-size:12px; font-weight:600; margin:4px 0 0; }
  .mods { margin-top:10px; }
  .mods ul { margin:4px 0 0; padding-left:18px; }
  .mods li { margin:2px 0; }
  .label { font-size:11px; font-weight:800; text-transform:uppercase; letter-spacing:.06em; margin:0; }
  .cols { display:grid; grid-template-columns:repeat(auto-fit,minmax(240px,1fr)); gap:0 24px; }
  .btn { display:inline-block; margin-top:12px; color:var(--blue); font-weight:700; font-size:13px; text-decoration:none; }
  .btn:hover { text-decoration:underline; }
  .chips { display:flex; flex-wrap:wrap; gap:6px; margin-top:6px; }
  .chip { border:1px solid var(--line); background:var(--bg); border-radius:8px; padding:3px 9px; font-size:12px; font-weight:700; }
  .chip.skill { color:var(--amber); border-color:#78350f; } .chip.support { color:var(--blue); border-color:#1e3a5f; }
  .val { color:var(--good); font-weight:800; font-size:11px; }
  .table-wrap { overflow-x:auto; }
  table { width:100%; border-collapse:collapse; font-size:13px; }
  th, td { text-align:left; padding:6px 8px; border-bottom:1px solid var(--line); white-space:nowrap; }
  th { color:var(--muted); font-size:11px; text-transform:uppercase; letter-spacing:.06em; }
  .small { font-size:12px; margin:4px 0 0; }
  .muted { color:var(--muted); } .good { color:var(--good); } .bad { color:var(--bad); } .prio-t { color:var(--amber); }
  .unique { color:var(--unique); } .rare { color:var(--rare); } .magic { color:var(--magic); } .normal { color:var(--text); }
  footer { margin-top:40px; padding-top:16px; border-top:1px solid var(--line); color:var(--muted); font-size:12px; }
`;

export function buildReportHtml(d: ReportData): string {
  const c = d.character;
  const date = d.generatedAt.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const title = `${c.ascendancy || c.className} ${c.skill}`.trim();
  const dpsGain = c.targetDps && c.dps ? Math.round(((c.targetDps - c.dps) / c.dps) * 100) : null;
  const simNote = d.simulation === 'done'
    ? 'Each upgrade was tested by equipping it in <b>your</b> build in Path of Building. “Power” = % DPS gained + % EHP (effective HP) gained; ranked by power per divine spent.'
    : 'Upgrades are ranked by how different the target item is from yours (Path of Building simulation was not available for this report).';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · Upgrade report</title>
<style>${REPORT_CSS}</style>
</head>
<body>
<main>
  <header>
    <h1>${esc(title)}</h1>
    <div class="meta">
      <span>${esc(c.className)}${c.ascendancy ? ` · <b>${esc(c.ascendancy)}</b>` : ''}${c.level ? ` · level ${esc(c.level)}` : ''}</span>
      ${c.styles.length ? `<span>${esc(c.styles.join(' · '))}</span>` : ''}
      <span>League <b>${esc(d.league)}</b></span>
      <span>Prices from <b>${esc(date)}</b> (1 div = ${Math.round(d.divineRate)}c)</span>
    </div>
    <div class="stats">
      <div class="stat"><div class="k">DPS now</div><div class="v">${dps(c.dps)}</div></div>
      ${c.targetDps ? `<div class="stat"><div class="k">Goal build DPS</div><div class="v good">${dps(c.targetDps)}${dpsGain !== null && dpsGain > 0 ? ` <span class="small">(+${dpsGain}%)</span>` : ''}</div></div>` : ''}
      <div class="stat"><div class="k">Damage · Defence</div><div class="v" style="font-size:15px">${esc(c.damageType)} · ${esc(c.defenseType)}</div></div>
      ${d.totalCostChaos > 0 ? `<div class="stat"><div class="k">Cost to reach goal</div><div class="v">${(d.totalCostChaos / d.divineRate).toFixed(1)} div</div></div>` : ''}
    </div>
  </header>

  ${foundSection(d)}
  ${treeAdviceSection(d)}
  ${gemAdviceSection(d)}

  ${d.hasTarget ? `
  <section>
    <h2>Compared with the goal build</h2>
    <p class="note">${simNote}${d.budgetDivine > 0 ? ` Only items up to <b>${d.budgetDivine} div</b> are shown.` : ''}</p>
    ${(() => {
      if (!d.ranked.length) return '<p class="muted">No gear differences found.</p>';
      // Items PoB says make this build weaker go in their own, clearly-labelled list.
      const worse = d.ranked.filter(r => r.impact && r.impact.power < 0.5);
      const better = d.ranked.filter(r => !worse.includes(r));
      return (better.length ? better.map((r, i) => upgradeCard(r, i, d)).join('') : '<p class="muted">None of the goal build\'s items make your current build stronger on their own.</p>')
        + (worse.length ? `
    <h2>Not worth it for your build right now</h2>
    <p class="note">Path of Building says these goal-build items wouldn't make <b>your</b> character stronger on their own — usually because they rely on passives, gems or other items you don't have yet. Revisit them after the upgrades above.</p>
    ${worse.map((r, i) => upgradeCard(r, better.length + i, d)).join('')}` : '');
    })()}
  </section>
  ${gemsSection(d)}
  ${treeSection(d)}` : d.found || d.advice ? '' : '<p class="note">Nothing to report yet: click <b>Find Upgrades</b> (or add a goal build) before exporting.</p>'}

  <footer>
    Made with Exile's Lens on ${esc(date)}. Prices are a snapshot from that moment and move fast — check the trade links before buying.
    DPS/EHP numbers come from Path of Building using your build's own configuration.
  </footer>
</main>
</body>
</html>`;
}

export function downloadReport(html: string, filename: string) {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

