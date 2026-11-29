/**
 * What each allocated passive is worth to the finished build, from headless Path of Building
 * (/api/node-power): the % DPS + % EHP the build loses if that node's stats are removed.
 * Used to order the levelling tree by value per point and to show each notable's worth.
 */
export async function fetchNodeValues(xml: string, nodeIds: string[]): Promise<Record<string, number>> {
  const res = await fetch('/api/node-power', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ xml, nodes: nodeIds.filter(id => /^\d+$/.test(id)) }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'node power failed');
  const b = data.base as Record<string, number>;
  const pct = (before = 0, after = 0) => (before > 0 ? ((before - after) / before) * 100 : 0);
  const values: Record<string, number> = {};
  for (const n of data.nodes as { id: string; stats?: Record<string, number> }[]) {
    if (n.stats) values[n.id] = pct(b.CombinedDPS, n.stats.CombinedDPS) + pct(b.TotalEHP, n.stats.TotalEHP);
  }
  return values;
}
