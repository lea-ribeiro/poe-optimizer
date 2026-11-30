/**
 * Small levelling reminders for the roadmap: the build's bandit and pantheon choices, the
 * Kitava resistance penalties, and cheap levelling uniques that suit the main skill.
 */

export type BuildChoices = {
  bandit: { value: string; label: string; benefit: string };
  pantheonMajor?: string;
  pantheonMinor?: string;
};

// Same wording as Path of Building's own config tooltips.
const BANDITS: Record<string, { label: string; benefit: string }> = {
  None: { label: 'Kill all three', benefit: '1 extra passive skill point' },
  Oak: { label: 'Help Oak', benefit: '+40 to maximum Life' },
  Kraityn: { label: 'Help Kraityn', benefit: '8% increased Movement Speed' },
  Alira: { label: 'Help Alira', benefit: '+15% to all Elemental Resistances' },
};
const GODS: Record<string, string> = {
  TheBrineKing: 'Soul of the Brine King', Lunaris: 'Soul of Lunaris', Solaris: 'Soul of Solaris', Arakaali: 'Soul of Arakaali',
  Gruthkul: 'Soul of Gruthkul', Yugul: 'Soul of Yugul', Abberath: 'Soul of Abberath', Tukohama: 'Soul of Tukohama',
  Garukhan: 'Soul of Garukhan', Ralakesh: 'Soul of Ralakesh', Ryslatha: 'Soul of Ryslatha', Shakari: 'Soul of Shakari',
};

const arr = (v: any): any[] => (Array.isArray(v) ? v : v ? [v] : []);

/** Bandit + pantheon from the PoB: newer builds keep them in the config, older ones on <Build>. */
export function getBuildChoices(pobData: any): BuildChoices {
  const build = pobData?.PathOfBuilding?.Build?.[0]?.$ ?? {};
  const config = pobData?.PathOfBuilding?.Config?.[0];
  const sets = arr(config?.ConfigSet);
  const activeSet = sets.find((s: any) => s.$?.id === config?.$?.activeConfigSet) ?? sets[0];
  const inputs = [...arr(config?.Input), ...arr(activeSet?.Input)];
  const input = (name: string) => inputs.find((i: any) => i.$?.name === name)?.$?.string as string | undefined;

  const banditValue = input('bandit') ?? build.bandit ?? 'None';
  const major = input('pantheonMajorGod') ?? build.pantheonMajorGod;
  const minor = input('pantheonMinorGod') ?? build.pantheonMinorGod;
  return {
    bandit: { value: banditValue, ...(BANDITS[banditValue] ?? BANDITS.None) },
    pantheonMajor: major && major !== 'None' ? GODS[major] ?? major : undefined,
    pantheonMinor: minor && minor !== 'None' ? GODS[minor] ?? minor : undefined,
  };
}

/** Per roadmap stage (index), what to remember about resistances and quest choices. */
export function stageReminders(stageIdx: number, choices?: BuildChoices | null): string[] {
  const out: string[] = [];
  if (stageIdx === 0 && choices) out.push(`Act 2 bandits: ${choices.bandit.label} (${choices.bandit.benefit}).`);
  if (stageIdx === 1) out.push('Killing Kitava at the end of Act 5 lowers your resistances by 30% for good: pick up more resistance before Act 6.');
  if (stageIdx === 2) out.push('Act 10 Kitava takes another 30% (60% in total): aim for 75% fire, cold and lightning resistance when you start mapping.');
  if (stageIdx === 2 && choices && (choices.pantheonMajor || choices.pantheonMinor)) {
    out.push(`Pantheon: ${[choices.pantheonMajor, choices.pantheonMinor].filter(Boolean).join(' + ')} (unlocked by bosses in Acts 6–10).`);
  }
  return out;
}

export type LevellingUnique = { name: string; slot: string; why: string };

/** Cheap, commonly used levelling uniques; `for` = gem tags the main skill needs (empty = everyone). */
const LEVELLING_UNIQUES: (LevellingUnique & { for: string[] })[] = [
  { name: 'Tabula Rasa', slot: 'Body Armour', why: 'six linked white sockets: a 6-link for your main skill from the start', for: [] },
  { name: 'Goldrim', slot: 'Helmet', why: 'a lot of elemental resistance at level 1', for: [] },
  { name: 'Wanderlust', slot: 'Boots', why: 'movement speed and freeze immunity', for: [] },
  { name: 'Le Heup of All', slot: 'Ring', why: 'damage, attributes and resistances', for: [] },
  { name: 'Lifesprig', slot: 'Wand', why: '+1 to spell gem levels and spell damage', for: ['Spell'] },
  { name: 'Karui Ward', slot: 'Amulet', why: 'projectile damage and movement speed', for: ['Projectile'] },
  { name: 'Quill Rain', slot: 'Bow', why: 'very fast attacks for bow levelling', for: ['Bow'] },
  { name: 'Bones of Ullr', slot: 'Boots', why: 'extra zombies and spectres, movement speed', for: ['Minion'] },
  { name: 'Sidhebreath', slot: 'Amulet', why: 'minion damage and life', for: ['Minion'] },
];

/** Levelling uniques for a main skill with these wiki tags. */
export function levellingUniquesFor(tags: string[] | undefined): LevellingUnique[] {
  const have = new Set(tags ?? []);
  return LEVELLING_UNIQUES
    .filter(u => u.for.every(t => have.has(t)))
    .map(({ name, slot, why }) => ({ name, slot, why }));
}

/** Path of Building slot for each levelling unique's item class. */
const POB_SLOT: Record<string, string> = {
  'Body Armour': 'Body Armour', Helmet: 'Helmet', Boots: 'Boots', Gloves: 'Gloves',
  Ring: 'Ring 1', Amulet: 'Amulet', Belt: 'Belt', Wand: 'Weapon 1', Bow: 'Weapon 1',
};

/**
 * Levelling uniques per Path of Building slot for the levelling PoB's campaign stages. The list is
 * ordered general → specific, so a skill-specific pick (Bones of Ullr) replaces a general one (Wanderlust).
 */
export function levellingGear(tags: string[] | undefined): Record<string, string> {
  const gear: Record<string, string> = {};
  for (const u of levellingUniquesFor(tags)) {
    const slot = POB_SLOT[u.slot];
    if (slot) gear[slot] = u.name;
  }
  return gear;
}
