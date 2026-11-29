import { getActiveSkillGroups } from './pob-analyzer';
import { getPoENinjaGems, getCurrentLeague, PoEItem } from './poe-ninja';

export type GemInfo = {
  name: string;
  level: number;
  quality: number;
  source: 'Vendor' | 'Drop Only' | 'Exceptional' | 'Vaal' | 'Transfigured';
  acquisition?: string;
  price?: number;
};

export type GemGroup = {
  label: string;
  slot: string;
  links: number;
  gems: GemInfo[];
};

const GEM_DB: Record<string, { act: number, npc: string, quest: string, classes?: string[] }> = {
  // ── Act 1: Nessa ─────────────────────────────────────────────────────────
  'holy strike':           { act: 1, npc: 'Nessa', quest: 'Twilight Strand', classes: ['Templar'] },
  'raise zombie':          { act: 1, npc: 'Nessa', quest: 'The Caged Brute', classes: ['Witch', 'Templar', 'Scion'] },
  'summon skeletons':      { act: 1, npc: 'Nessa', quest: 'The Caged Brute', classes: ['Witch', 'Templar', 'Scion'] },
  'fireball':              { act: 1, npc: 'Nessa', quest: 'The Caged Brute', classes: ['Witch', 'Shadow', 'Templar', 'Scion'] },
  'freezing pulse':        { act: 1, npc: 'Nessa', quest: 'The Caged Brute', classes: ['Witch', 'Shadow', 'Templar', 'Scion'] },
  'ice nova':              { act: 1, npc: 'Nessa', quest: 'The Caged Brute', classes: ['Witch', 'Shadow', 'Templar', 'Scion'] },
  'frostbolt':             { act: 1, npc: 'Nessa', quest: 'The Caged Brute', classes: ['Witch', 'Shadow', 'Templar', 'Scion'] },
  'spark':                 { act: 1, npc: 'Nessa', quest: 'The Caged Brute', classes: ['Witch', 'Shadow', 'Templar', 'Scion'] },
  'ethereal knives':       { act: 1, npc: 'Nessa', quest: 'The Caged Brute', classes: ['Shadow', 'Ranger', 'Scion'] },
  'spectral throw':        { act: 1, npc: 'Nessa', quest: 'The Caged Brute', classes: ['Shadow', 'Duelist', 'Ranger', 'Scion'] },
  'clarity':               { act: 1, npc: 'Nessa', quest: 'The Caged Brute', classes: ['Witch', 'Shadow', 'Ranger', 'Scion'] },
  'minion damage':         { act: 1, npc: 'Nessa', quest: 'The Caged Brute', classes: ['Witch', 'Templar', 'Scion'] },
  'added lightning damage':{ act: 1, npc: 'Nessa', quest: 'The Caged Brute', classes: ['Witch', 'Shadow', 'Templar', 'Scion'] },
  'added fire damage':     { act: 1, npc: 'Nessa', quest: 'The Caged Brute' },
  'added cold damage':     { act: 1, npc: 'Nessa', quest: 'The Caged Brute' },

  // ── Act 1: Tarkleigh ─────────────────────────────────────────────────────
  'ground slam':           { act: 1, npc: 'Tarkleigh', quest: 'The Caged Brute', classes: ['Marauder', 'Duelist', 'Templar', 'Scion'] },
  'heavy strike':          { act: 1, npc: 'Tarkleigh', quest: 'The Caged Brute', classes: ['Marauder', 'Duelist', 'Templar', 'Scion'] },
  'cleave':                { act: 1, npc: 'Tarkleigh', quest: 'The Caged Brute', classes: ['Marauder', 'Duelist', 'Ranger', 'Scion'] },
  'rain of arrows':        { act: 1, npc: 'Tarkleigh', quest: 'The Caged Brute', classes: ['Duelist', 'Ranger', 'Shadow', 'Scion'] },
  'caustic arrow':         { act: 1, npc: 'Tarkleigh', quest: 'The Caged Brute', classes: ['Shadow', 'Ranger', 'Scion'] },
  'faster attacks':        { act: 1, npc: 'Tarkleigh', quest: 'The Caged Brute' },

  // ── Act 2: Yeena ─────────────────────────────────────────────────────────
  'arc':                   { act: 2, npc: 'Yeena', quest: 'Sharp and Cruel', classes: ['Witch', 'Shadow', 'Templar', 'Scion'] },
  'ball lightning':        { act: 2, npc: 'Yeena', quest: 'Sharp and Cruel', classes: ['Witch', 'Shadow', 'Templar', 'Scion'] },
  'ice shot':              { act: 2, npc: 'Yeena', quest: 'Sharp and Cruel', classes: ['Ranger', 'Shadow', 'Scion'] },
  'lightning arrow':       { act: 2, npc: 'Yeena', quest: 'Sharp and Cruel', classes: ['Ranger', 'Duelist', 'Scion'] },
  'summon raging spirit':  { act: 2, npc: 'Yeena', quest: 'Sharp and Cruel', classes: ['Witch', 'Templar', 'Marauder', 'Scion'] },
  'flame dash':            { act: 2, npc: 'Yeena', quest: 'The Root of the Problem', classes: ['Witch', 'Shadow', 'Templar', 'Scion'] },
  'lightning warp':        { act: 2, npc: 'Yeena', quest: 'Sharp and Cruel', classes: ['Witch', 'Shadow', 'Templar', 'Scion'] },
  'faster casting':        { act: 2, npc: 'Yeena', quest: 'Sharp and Cruel' },
  'multiple projectiles':  { act: 2, npc: 'Yeena', quest: 'Sharp and Cruel' },
  'pierce':                { act: 2, npc: 'Yeena', quest: 'Sharp and Cruel' },

  // ── Act 2: Greust ────────────────────────────────────────────────────────
  'toxic rain':            { act: 2, npc: 'Greust', quest: 'The Eternal Road', classes: ['Shadow', 'Ranger', 'Scion', 'Duelist'] },
  'shield charge':         { act: 2, npc: 'Greust', quest: 'The Eternal Road' },
  'melee splash':          { act: 2, npc: 'Greust', quest: 'The Eternal Road' },

  // ── Act 3: Clarissa ──────────────────────────────────────────────────────
  'despair':               { act: 3, npc: 'Clarissa', quest: 'Lost in Love', classes: ['Witch', 'Shadow', 'Ranger', 'Scion'] },
  'conductivity':          { act: 3, npc: 'Clarissa', quest: 'Lost in Love', classes: ['Witch', 'Shadow', 'Templar', 'Scion'] },
  'flammability':          { act: 3, npc: 'Clarissa', quest: 'Lost in Love', classes: ['Witch', 'Templar', 'Scion', 'Marauder'] },
  'frostbite':             { act: 3, npc: 'Clarissa', quest: 'Lost in Love', classes: ['Witch', 'Shadow', 'Scion'] },
  'vulnerability':         { act: 3, npc: 'Clarissa', quest: 'Lost in Love', classes: ['Witch', 'Marauder', 'Duelist', 'Scion'] },
  'raise spectre':         { act: 3, npc: 'Clarissa', quest: 'A Fixture of Fate', classes: ['Witch'] },

  // ── Act 3: Siosa (Library) — available to all classes ────────────────────
  'enfeeble':                      { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'blade vortex':                  { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'storm brand':                   { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'cold snap':                     { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'vortex':                        { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'firestorm':                     { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'glacial cascade':               { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'detonate dead':                 { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'power siphon':                  { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'kinetic blast':                 { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'reave':                         { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'cyclone':                       { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'lacerate':                      { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'animate guardian':              { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'essence drain':                 { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'contagion':                     { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'blight':                        { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'splitting steel':               { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'perforate':                     { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'righteous fire':                { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'controlled destruction':        { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'greater multiple projectiles':  { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'spell echo':                    { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'hypothermia':                   { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'combustion':                    { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'elemental focus':               { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'void manipulation':             { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'swift affliction':              { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'vicious projectiles':           { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'brutality':                     { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'melee physical damage':         { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'concentrated effect':           { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'increased area of effect':      { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'deadly ailments':               { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'unbound ailments':              { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'elemental damage with attacks': { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'trap':                          { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'chain':                         { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'fork':                          { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'mirage archer':                 { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'ballista totem':                { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'cast on critical strike':       { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'cast when damage taken':        { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'inspiration':                   { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'iron will':                     { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'lifetap':                       { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'iron grip':                     { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'blood magic':                   { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'generosity':                    { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'burning damage':                { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'immolate':                      { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'bonechill':                     { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'physical to lightning':         { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'energy leech':                  { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'close combat':                  { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'bloodthirst':                   { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },
  'shockwave':                     { act: 3, npc: 'Siosa (Library)', quest: 'A Fixture of Fate' },

  // ── Act 4: Petarus and Vanja (auras, heralds, curses) ────────────────────
  'determination':     { act: 4, npc: 'Petarus and Vanja', quest: 'Breaking the Seal' },
  'grace':             { act: 4, npc: 'Petarus and Vanja', quest: 'Breaking the Seal' },
  'haste':             { act: 4, npc: 'Petarus and Vanja', quest: 'Breaking the Seal' },
  'hatred':            { act: 4, npc: 'Petarus and Vanja', quest: 'Breaking the Seal' },
  'wrath':             { act: 4, npc: 'Petarus and Vanja', quest: 'Breaking the Seal' },
  'discipline':        { act: 4, npc: 'Petarus and Vanja', quest: 'Breaking the Seal' },
  'vitality':          { act: 4, npc: 'Petarus and Vanja', quest: 'Breaking the Seal' },
  'anger':             { act: 4, npc: 'Petarus and Vanja', quest: 'Breaking the Seal' },
  'purity of elements':{ act: 4, npc: 'Petarus and Vanja', quest: 'Breaking the Seal' },
  'purity of fire':    { act: 4, npc: 'Petarus and Vanja', quest: 'Breaking the Seal' },
  'purity of ice':     { act: 4, npc: 'Petarus and Vanja', quest: 'Breaking the Seal' },
  'purity of lightning':{ act: 4, npc: 'Petarus and Vanja', quest: 'Breaking the Seal' },
  'herald of ice':     { act: 4, npc: 'Petarus and Vanja', quest: 'Breaking the Seal' },
  'herald of thunder': { act: 4, npc: 'Petarus and Vanja', quest: 'Breaking the Seal' },
  'herald of fire':    { act: 4, npc: 'Petarus and Vanja', quest: 'Breaking the Seal' },
  'herald of agony':   { act: 4, npc: 'Petarus and Vanja', quest: 'Breaking the Seal' },
  'herald of ash':     { act: 4, npc: 'Petarus and Vanja', quest: 'Breaking the Seal' },
  'herald of purity':  { act: 4, npc: 'Petarus and Vanja', quest: 'Breaking the Seal' },
  'zealotry':          { act: 4, npc: 'Petarus and Vanja', quest: 'Breaking the Seal' },
  'malevolence':       { act: 4, npc: 'Petarus and Vanja', quest: 'Breaking the Seal' },
  'skitterbots':       { act: 4, npc: 'Petarus and Vanja', quest: 'Breaking the Seal' },
  'pride':             { act: 4, npc: 'Petarus and Vanja', quest: 'Breaking the Seal' },
  'earthquake':        { act: 4, npc: 'Petarus and Vanja', quest: 'Breaking the Seal', classes: ['Marauder', 'Duelist', 'Templar', 'Scion'] },
  'ancestral warchief':{ act: 4, npc: 'Petarus and Vanja', quest: 'Breaking the Seal', classes: ['Marauder', 'Duelist', 'Templar', 'Scion'] },

  // ── Special / Boss drop ───────────────────────────────────────────────────
  'minion pact':    { act: 10, npc: 'Boss Drop', quest: 'Catarina' },
  'companionship':  { act: 0,  npc: 'Aukuna, the Black Sekhema', quest: 'Legion/Timeless' },
};

const DROP_ONLY_LIST = ['empower', 'enlighten', 'enhance', 'portal', 'added chaos damage', 'companionship'];

export async function analyzeBuildGems(pobData: any): Promise<GemGroup[]> {
  const gemGroups: Map<string, GemGroup> = new Map();
  const league = await getCurrentLeague();
  const marketGems: PoEItem[] = await getPoENinjaGems(league);
  const characterClass = pobData.PathOfBuilding?.Build?.[0]?.$.className || 'Witch';

  const processGem = (gemObj: any): GemInfo | null => {
    const d = gemObj.$ || gemObj;
    if (!d || d.enabled === 'false') return null;

    const rawName = d.nameSpec;
    if (!rawName) return null;

    // Filter out skills that are not actual socketed gems
    // Real gems in PoB have a gemId or a skillId starting with Metadata/Items/Gems
    const skillId = d.skillId || '';
    const gemId = d.gemId || '';
    const isRealGem = gemId.startsWith('Metadata/Items/Gems') || skillId.startsWith('Metadata/Items/Gems');
    
    // Some transfigured gems might not have the prefix in some PoB versions, 
    // but they usually have a variant name in nameSpec. 
    // We also allow gems that are in our market database.
    const isKnownSpecial = rawName.includes(' of ') || rawName.startsWith('Awakened') || DROP_ONLY_LIST.includes(rawName.toLowerCase());
    
    if (!isRealGem && !isKnownSpecial && !GEM_DB[rawName.toLowerCase()]) {
      // If it's not a real gem and not in our database/special list, it's likely an item-granted skill
      return null;
    }

    const normName = rawName.toLowerCase().replace(' support', '').trim();
    const level = parseInt(d.level || '1');
    const quality = parseInt(d.quality || '0');

    let source: GemInfo['source'] = 'Vendor';
    let acquisition = 'Act 6: Lilly Roth';
    let found = false;

    if (DROP_ONLY_LIST.includes(normName) || normName === 'minion pact') {
      source = 'Drop Only';
      acquisition = normName === 'minion pact' ? 'Boss Drop: Catarina.' : 'Drop Only / Imbuing.';
      found = true;
    } else if (GEM_DB[normName]) {
      const info = GEM_DB[normName];
      const canBuy = !info.classes || info.classes.includes(characterClass);
      acquisition = canBuy ? `Act ${info.act}: ${info.npc}` : `Act 3: Siosa (Library)`;
      found = true;
    } else if (rawName.startsWith('Awakened') || rawName.includes('Exceptional')) {
      source = 'Exceptional';
      acquisition = 'Endgame Boss Drop.';
      found = true;
    } else if (rawName.includes(' of ')) {
      source = 'Transfigured';
      acquisition = 'Labyrinth Divine Font.';
      found = true;
    }

    if (!found && level < 10) acquisition = 'Act 1: Nessa / Act 2: Yeena';

    // Robust price matching
    let price = 0;
    const isExceptional = ['empower', 'enlighten', 'enhance'].includes(normName);
    
    // Always try to find a price if it's level 20+ or quality 20+, or if it's a special gem.
    // Also try to find a base price for level 1 gems if they are special.
    const searchNames = [rawName];
    if (!rawName.toLowerCase().includes('support') && !['shield charge', 'flame dash'].includes(normName)) {
      searchNames.push(`${rawName} Support`);
    }
    if (rawName.toLowerCase().includes('support')) {
      searchNames.push(rawName.replace(/ Support$/i, ''));
    }

    const targetLevel = isExceptional ? Math.min(level, 4) : Math.min(level, 21);
    const variants = [
      `${targetLevel}/${quality}`,
      `${targetLevel}/20`,
      `${targetLevel}/0`,
      '1/0', '20/20', '21/20'
    ];

    for (const sName of searchNames) {
      // 1. Try exact variant match
      for (const v of variants) {
        const match = marketGems.find((g: PoEItem) => g.name.toLowerCase() === sName.toLowerCase() && g.variant === v);
        if (match) { price = match.chaosValue; break; }
      }
      if (price > 0) break;
      
      // 2. Try any match for this name (usually gives the most common variant price)
      const anyMatch = marketGems.find((g: PoEItem) => g.name.toLowerCase() === sName.toLowerCase());
      if (anyMatch) { price = anyMatch.chaosValue; break; }
    }

    return { name: rawName, level, quality, source, acquisition, price: price || 0 };
  };

  const findGroups = (obj: any) => {
    if (!obj || typeof obj !== 'object') return;

    // Check if this is a Skill group
    if (obj.Gem || (obj.$ && obj.$.label)) {
      const d = obj.$ || {};
      const slot = (d.slot || 'Unset').trim();

      if (d.enabled !== 'false' && obj.Gem) {
        const rawGems: any[] = Array.isArray(obj.Gem) ? obj.Gem : [obj.Gem];
        const gemsInGroup: GemInfo[] = [];

        rawGems.forEach((g: any) => {
          const processed = processGem(g);
          if (processed) gemsInGroup.push(processed);
        });

        if (gemsInGroup.length > 0) {
          // Keep the slot specific (e.g., Ring 1 vs Ring 2) but merge multiple skill groups in the same slot
          const slot = (d.slot || 'Unset').trim();
          
          if (!gemGroups.has(slot)) {
            gemGroups.set(slot, {
              label: d.label || gemsInGroup[0].name,
              slot: slot,
              links: gemsInGroup.length,
              gems: []
            });
          }
          
          const group = gemGroups.get(slot)!;
          group.gems.push(...gemsInGroup);
          // Update links to be the max links found in this slot's skill groups
          group.links = Math.max(group.links, gemsInGroup.length);
        }
      }
    }

    // Recurse
    Object.values(obj).forEach((val: any) => {
      if (Array.isArray(val)) {
        val.forEach((v: any) => findGroups(v));
      } else if (typeof val === 'object') {
        findGroups(val);
      }
    });
  };

  getActiveSkillGroups(pobData).forEach(findGroups);

  return Array.from(gemGroups.values());
}

