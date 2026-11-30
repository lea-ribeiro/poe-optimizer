'use client';

import { useState, useEffect } from 'react';

export type SavedPoB = {
  id: string;
  name: string;
  pobString: string;
  savedAt: string;
};

/** current / target: the Optimize tab's two lists. reverse: the Reverse Engineer tab's own list. */
export type PoBSlot = 'current' | 'target' | 'reverse';

const KEYS: Record<PoBSlot, string> = {
  current: 'poe-optimizer-saved-current',
  target:  'poe-optimizer-saved-target',
  reverse: 'poe-optimizer-saved-reverse',
};

function load(slot: PoBSlot): SavedPoB[] {
  try {
    const raw = localStorage.getItem(KEYS[slot]);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

function persist(slot: PoBSlot, entries: SavedPoB[]) {
  try { localStorage.setItem(KEYS[slot], JSON.stringify(entries)); } catch {}
}

type Lists = Record<PoBSlot, SavedPoB[]>;

export function useSavedPoBs() {
  const [lists, setLists] = useState<Lists>({ current: [], target: [], reverse: [] });

  useEffect(() => {
    setLists({ current: load('current'), target: load('target'), reverse: load('reverse') });
  }, []);

  const update = (slot: PoBSlot, fn: (prev: SavedPoB[]) => SavedPoB[]) => {
    setLists(prev => {
      const next = fn(prev[slot]);
      persist(slot, next);
      return { ...prev, [slot]: next };
    });
  };

  const save = (pobString: string, name: string, slot: PoBSlot) => {
    if (!pobString.trim()) return;
    const entry: SavedPoB = {
      id: Date.now().toString(),
      name: name.trim() || `PoB ${new Date().toLocaleDateString()}`,
      pobString: pobString.trim(),
      savedAt: new Date().toISOString(),
    };
    update(slot, prev => [entry, ...prev]);
  };

  const remove = (id: string, slot: PoBSlot) => update(slot, prev => prev.filter(s => s.id !== id));

  /** Moves a saved PoB to another list (e.g. a roadmap build saved under Optimize's targets). */
  const move = (id: string, from: PoBSlot, to: PoBSlot) => {
    const entry = lists[from].find(s => s.id === id);
    if (!entry || from === to) return;
    update(from, prev => prev.filter(s => s.id !== id));
    update(to, prev => [entry, ...prev.filter(s => s.id !== id)]);
  };

  return { current: lists.current, target: lists.target, reverse: lists.reverse, save, remove, move };
}
