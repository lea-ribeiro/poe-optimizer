/**
 * PoB Analyzer: Extracts intelligence from the decoded PoB object
 */


/**
 * PoB does not export a per-damage-type DPS breakdown anywhere in its saved XML (verified
 * against the PathOfBuildingCommunity source: BuildDisplayStats.lua's curated stat list and
 * Build.lua's XML writer only ever serialize aggregate stats like TotalDPS/CombinedDPS, never
 * the internal FireHitAverage/ColdHitAverage/etc. PoB computes for its own UI). So instead of
 * guessing a skill's damage type from scattered flat damage mods on gear, we trust the skill's
 * own identity first - most skills have a fixed inherent damage type regardless of itemization.
 * A handful of "weapon conversion" archetypes (e.g. Kinetic Blast Wander) genuinely have no
 * fixed type - their damage type is whatever element the player crafted onto their weapon - so
 * those are marked 'WeaponDependent' and fall back to scanning gear instead.
 */
type KnownSkillDamageType = 'Elemental' | 'Chaos' | 'Physical' | 'WeaponDependent';

const SKILL_DAMAGE_TYPES: Record<string, KnownSkillDamageType> = {
  // Fire
  'righteous fire': 'Elemental',
  'fireball': 'Elemental',
  'firestorm': 'Elemental',
  'scorching ray': 'Elemental',
  'incinerate': 'Elemental',
  'burning arrow': 'Elemental',
  'searing bond': 'Elemental',
  'magma orb': 'Elemental',
  'volcanic fissure': 'Elemental',
  'explosive arrow': 'Elemental',
  'cremation': 'Elemental',
  'flame surge': 'Elemental',
  // Cold
  'frostbolt': 'Elemental',
  'ice nova': 'Elemental',
  'freezing pulse': 'Elemental',
  'vortex': 'Elemental',
  'cold snap': 'Elemental',
  'glacial cascade': 'Elemental',
  'ice shot': 'Elemental',
  'frost bomb': 'Elemental',
  'winter orb': 'Elemental',
  'frost blades': 'Elemental',
  'ice crash': 'Elemental',
  'glacial hammer': 'Elemental',
  // Lightning
  'arc': 'Elemental',
  'ball lightning': 'Elemental',
  'spark': 'Elemental',
  'lightning tendrils': 'Elemental',
  'storm call': 'Elemental',
  'storm brand': 'Elemental',
  'lightning strike': 'Elemental',
  'static strike': 'Elemental',
  'galvanic arrow': 'Elemental',
  'lightning arrow': 'Elemental',
  'crackling lance': 'Elemental',
  'voltaxic burst': 'Elemental',
  'storm burst': 'Elemental',
  'orb of storms': 'Elemental',
  'shock nova': 'Elemental',
  'stormbind': 'Elemental',
  'lightning trap': 'Elemental',
  // Chaos
  'toxic rain': 'Chaos',
  'hexblast': 'Chaos',
  'caustic arrow': 'Chaos',
  'essence drain': 'Chaos',
  'contagion': 'Chaos',
  'blight': 'Chaos',
  'void sphere': 'Chaos',
  'soulrend': 'Chaos',
  // Physical
  'ground slam': 'Physical',
  'heavy strike': 'Physical',
  'cyclone': 'Physical',
  'reave': 'Physical',
  'cleave': 'Physical',
  'sunder': 'Physical',
  'earthquake': 'Physical',
  'double strike': 'Physical',
  'ethereal knives': 'Physical',
  'spectral throw': 'Physical',
  'blade flurry': 'Physical',
  'blade vortex': 'Physical',
  'splitting steel': 'Physical',
  'perforate': 'Physical',
  'lacerate': 'Physical',
  'rain of arrows': 'Physical',
  'dominating blow': 'Physical',
  'shield crush': 'Physical',
  'raise zombie': 'Physical',
  'raise spectre': 'Physical',
  'summon skeletons': 'Physical',
  'animate weapon': 'Physical',
  'summon raging spirit': 'Elemental',
  // WeaponDependent
  'kinetic blast': 'WeaponDependent',
  'power siphon': 'WeaponDependent',
  'wild strike': 'WeaponDependent',
  'frenzy': 'WeaponDependent',
  'spectral shield throw': 'WeaponDependent',
};

function getKnownSkillDamageType(skillName: string): KnownSkillDamageType | undefined {
  const normalized = skillName.toLowerCase();
  // Substring match so transfigured variants (e.g. "Toxic Rain of Withering") still resolve.
  const match = Object.keys(SKILL_DAMAGE_TYPES).find(key => normalized.includes(key));
  return match ? SKILL_DAMAGE_TYPES[match] : undefined;
}

export type BuildArchetype = {
  isCrit: boolean;
  isMinion: boolean;
  isSpell: boolean;
  isAttack: boolean;
  defenseType: 'Life' | 'ES' | 'Ward' | 'Hybrid';
  mainSkillName: string;
  damageType: 'Elemental' | 'Chaos' | 'Physical';
  totalDPS: number;
  breakdown: { chaos: number, ele: number, phys: number };
};

const toArray = (v: any): any[] => (Array.isArray(v) ? v : v ? [v] : []);

/** PoB's nameSpec omits "Support" (e.g. "Hypothermia"); the gemId/skillId carry it reliably. */
export function isSupportGem(d: { gemId?: string; skillId?: string; nameSpec?: string }): boolean {
  return /SupportGem|^Support/.test(d.gemId || '') || /^Support/.test(d.skillId || '') || /\bsupport$/i.test(d.nameSpec || '');
}

/**
 * Skill groups of the *active* skill set. Handles both the legacy layout (<Skills><Skill/>) and
 * modern multi-set exports (<Skills activeSkillSet="N"><SkillSet id="N"><Skill/></SkillSet>).
 */
export function getActiveSkillGroups(pobData: any): any[] {
  const skillsNode = pobData?.PathOfBuilding?.Skills?.[0];
  if (!skillsNode) return [];
  const sets = toArray(skillsNode.SkillSet);
  if (sets.length) {
    const activeId = skillsNode.$?.activeSkillSet;
    const set = sets.find((s: any) => s.$?.id === activeId) || sets[0];
    return toArray(set.Skill);
  }
  return toArray(skillsNode.Skill);
}

export function analyzeBuildArchetype(pobData: any): BuildArchetype {
  const statsRaw = pobData.PathOfBuilding.Build[0].PlayerStat;
  // xml2js wraps multiple elements as arrays but leaves single elements as plain objects.
  const stats: any[] = Array.isArray(statsRaw) ? statsRaw : statsRaw ? [statsRaw] : [];
  const skills = getActiveSkillGroups(pobData);
  const getStat = (name: string) => parseFloat(stats.find((s: any) => s.$.stat === name)?.$.value || '0');

  // 1. Detect Main Skill
  // PoB: Build.mainSocketGroup is a 1-based index into the active skill set's groups, and each
  // group's mainActiveSkill is a 1-based index into that group's enabled *active* (non-support) gems.
  const groupGems = (group: any): any[] =>
    toArray(group?.Gem).map((g: any) => g.$ || {}).filter((d: any) => d.enabled !== 'false' && d.nameSpec);
  const allGemsInBuild = skills.flatMap(groupGems);
  const mainGroupIndex = parseInt(pobData.PathOfBuilding.Build[0].$.mainSocketGroup || '1') - 1;
  let mainGroup = skills[mainGroupIndex];
  if (!mainGroup || !groupGems(mainGroup).some(d => !isSupportGem(d))) {
    // Fallback: the largest enabled link group with an active gem.
    mainGroup = skills
      .filter(s => s.$?.enabled !== 'false' && groupGems(s).some(d => !isSupportGem(d)))
      .sort((a, b) => groupGems(b).length - groupGems(a).length)[0];
  }
  const mainGroupGems = mainGroup ? groupGems(mainGroup) : [];
  const actives = mainGroupGems.filter(d => !isSupportGem(d));
  const activeIdx = Math.max(0, parseInt(mainGroup?.$?.mainActiveSkill || '1') - 1);
  const mainSkillName: string = (actives[activeIdx] || actives[0])?.nameSpec || 'Unknown';
  // Text used for archetype flags: only the main link group, not every utility gem in the build.
  const mainGroupText = mainGroupGems.map(d => `${d.nameSpec} ${d.gemId || ''} ${d.skillId || ''}`).join(' ').toLowerCase();

  // Always log so a wrong stat name is easy to catch in browser DevTools (Console tab).
  // Shows total count first — if it's 0 it means PoB had no main skill configured.
  const nonZeroStats = stats
    .filter((s: any) => parseFloat(s.$.value) > 0)
    .map((s: any) => `${s.$.stat}=${s.$.value}`)
    .join(' | ');
  console.warn(`[PoB] PlayerStat count=${stats.length} | non-zero: ${nonZeroStats || '(none)'}`);

  // 2. Damage Detection
  // PoB exports different stat names depending on the skill type.
  // Log ALL candidates explicitly (including zeros) so the right one is immediately visible.
  const DPS_CANDIDATES = [
    'TotalDPS',       // standard hit skills
    'CombinedDPS',    // all-source sum (some PoB versions)
    'FullDPS',        // includes DoT riders
    'AverageDamage',  // per-hit, not per-second
    'MinionTotalDPS', // summoner builds
    'TotalDot',       // pure DoT builds (Ignite, Bleed, Poison)
    'TrapDPS',        // trap builds
    'MineDPS',        // mine builds
    'TotemDPS',       // totem builds
    'BrandDPS',       // brand builds (some PoB forks)
  ];
  console.warn(`[PoB] DPS candidates: ${DPS_CANDIDATES.map(n => `${n}=${getStat(n)}`).join(' | ')}`);

  const totalCombined = DPS_CANDIDATES.reduce((acc, name) => acc || getStat(name), 0);
  const totalMana = getStat('Mana') || 4038;
  const items = pobData.PathOfBuilding.Items[0].Item || [];
  const itemArray = Array.isArray(items) ? items : [items];
  const itemsString = JSON.stringify(itemArray).toLowerCase();
  // PoB's XML has no gem tags, so infer from names: attack-only supports in the link, or an
  // attack-style active skill name. (Don't match 'strike' across the whole group: 'Increased
  // Critical Strikes' sits in nearly every spell link.)
  const activeText = actives.map(d => `${d.nameSpec} ${d.gemId || ''}`).join(' ').toLowerCase();
  const isMinionSkill = /minion|summon|raise|animate|dominating blow/.test(mainGroupText);
  const isAttackSkill = !isMinionSkill && (
    /melee|faster attacks|multistrike|ancestral call|fortify|ruthless|brutality|impale|barrage|greater multiple projectiles|mirage archer|ballista/.test(mainGroupText)
    || /strike|slam|slash|cleave|shot|arrow|blow|perforate|lacerate|cyclone|flicker|reave|blade flurry|rain of|kinetic|power siphon|sunder|earthquake|smite|bladestorm|frenzy|puncture/.test(activeText)
  );

  // Detect Unholy Might (100% Phys to Chaos Conversion - verified current PoE1 behaviour,
  // post-3.24 rework; it used to be a 30% "as extra" bonus, not a full conversion).
  const hasUnholyMight = itemsString.includes('unholy might') || JSON.stringify(allGemsInBuild).toLowerCase().includes('unholy might');

  const knownType = getKnownSkillDamageType(mainSkillName);
  let breakdown: { chaos: number, ele: number, phys: number };

  if (knownType && knownType !== 'WeaponDependent') {
    // Trust the skill's own known identity rather than guessing from gear mods.
    breakdown = { chaos: 0, ele: 0, phys: 0 };
    if (knownType === 'Chaos') breakdown.chaos = 100;
    else if (knownType === 'Physical') breakdown.phys = 100;
    else breakdown.ele = 100;

    if (hasUnholyMight && breakdown.phys > 0) {
      breakdown.chaos += breakdown.phys;
      breakdown.phys = 0;
    }
  } else {
    // Unknown skill, or a weapon-conversion archetype (e.g. Kinetic Blast) whose damage type
    // is determined by gear choice rather than the skill itself. Best-effort fallback: sum
    // flat "Adds X to Y <type> Damage" mods across gear as a proxy for the damage split.
    const scanItemsForFlat = (type: string) => {
      let totalFlat = 0;
      itemArray.forEach((item: any) => {
        const text = (item._ || item).toLowerCase();
        if (text.includes(type.toLowerCase()) && text.includes('adds')) {
          const matches = text.match(/adds (\d+) to (\d+)/g);
          if (matches) {
            matches.forEach((m: string) => {
              const nums = m.match(/\d+/g);
              if (nums) totalFlat += (parseInt(nums[0]) + parseInt(nums[1])) / 2;
            });
          }
        }
      });
      return totalFlat;
    };

    let chaos = 0;
    let ele = scanItemsForFlat('fire') + scanItemsForFlat('cold') + scanItemsForFlat('lightning');
    let phys = scanItemsForFlat('physical');

    // Kinetic Blast of Clustering: Added Physical Damage equal to 17% of Maximum Mana
    // (verified against the gem's current 3.27+ tooltip).
    if (mainSkillName.toLowerCase().includes('clustering')) {
      phys += totalMana * 0.17;
    }

    // Whispers of Infinity: (5-10) to (20-25) Added ATTACK Chaos Damage per 100 Maximum Mana
    // (verified against the item's wiki tooltip) - only applies to Attack skills.
    if (isAttackSkill && itemsString.includes('whispers of infinity')) {
      chaos += (totalMana / 100) * 12.5; // ~midpoint of the roll range
    }

    if (hasUnholyMight) {
      chaos += phys;
      phys = 0;
    }

    const totalFlat = chaos + ele + phys || 1;
    breakdown = {
      chaos: (chaos / totalFlat) * 100,
      ele: (ele / totalFlat) * 100,
      phys: (phys / totalFlat) * 100,
    };
  }

  let damageType: BuildArchetype['damageType'] = 'Elemental';
  if (breakdown.chaos > breakdown.ele && breakdown.chaos > breakdown.phys) damageType = 'Chaos';
  else if (breakdown.phys > breakdown.ele) damageType = 'Physical';

  return { 
    isCrit: getStat('CritChance') > 5, 
    isMinion: isMinionSkill,
    isSpell: !isAttackSkill && !isMinionSkill,
    isAttack: isAttackSkill,
    defenseType: getStat('Ward') > 1000 ? 'Ward' : getStat('EnergyShield') > getStat('Life') * 2 ? 'ES' : getStat('EnergyShield') > 500 ? 'Hybrid' : 'Life',
    mainSkillName, 
    damageType, 
    totalDPS: totalCombined,
    breakdown
  };
}

