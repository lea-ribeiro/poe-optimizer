/** Gem-by-gem comparison of two builds' skill setups (shared by Socket Links and the report). */
import type { GemGroup } from './gem-analyzer';

export type FlatGem = {
  name: string;
  level: number;
  quality: number;
  groupLinks: number;
  slot: string;
  price?: number;
};

export type GemDiffRow = {
  tGem: FlatGem;
  cGem?: FlatGem;
  levelUp: boolean;
  qualityUp: boolean;
  linksUp: boolean;
  missing: boolean;
};

/** One entry per gem name, keeping its best copy (highest level + quality + links). */
export function flattenAndDedupe(groups: GemGroup[]): FlatGem[] {
  const all: FlatGem[] = groups.flatMap(g =>
    g.gems.map(gem => ({ ...gem, groupLinks: g.links, slot: g.slot }))
  );
  const map = new Map<string, FlatGem>();
  all.forEach(gem => {
    const key = gem.name.toLowerCase();
    const existing = map.get(key);
    if (!existing || gem.level + gem.quality + gem.groupLinks > existing.level + existing.quality + existing.groupLinks) {
      map.set(key, gem);
    }
  });
  return Array.from(map.values());
}

export function diffGems(current: GemGroup[], target: GemGroup[]) {
  const currentFlat = flattenAndDedupe(current);
  const targetFlat = flattenAndDedupe(target);
  const rows: GemDiffRow[] = targetFlat.map(tGem => {
    const cGem = currentFlat.find(g => g.name.toLowerCase() === tGem.name.toLowerCase());
    return {
      tGem,
      cGem,
      levelUp: !!cGem && tGem.level > cGem.level,
      qualityUp: !!cGem && tGem.quality > cGem.quality,
      linksUp: !!cGem && tGem.groupLinks > cGem.groupLinks,
      missing: !cGem,
    };
  });
  const extraCurrent = currentFlat.filter(
    cGem => !targetFlat.some(tGem => tGem.name.toLowerCase() === cGem.name.toLowerCase())
  );
  const upgradeCount = rows.filter(r => r.levelUp || r.qualityUp || r.linksUp || r.missing).length;
  return { rows, extraCurrent, upgradeCount };
}
