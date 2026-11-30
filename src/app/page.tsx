'use client';

import { slotLabel } from '@/lib/slot-labels';
import { useState, useEffect, useMemo } from 'react';
import { processPoB, decodePoBString, parsePoBXml } from '@/lib/pob-decoder';
import { computeImpact, formatPct, SwapImpactState } from '@/lib/swap-impact';
import { rankGaps } from '@/lib/upgrade-ranking';
import { diffGems } from '@/lib/gem-diff';
import { buildReportHtml, downloadReport } from '@/lib/report-export';
import FindUpgradesSection from '@/components/FindUpgradesSection';
import type { FoundSlot } from '@/lib/upgrade-finder';
import { fetchGemSources, buildGemPlan, type GemPlan } from '@/lib/gem-plan';
import { fetchNodeValues } from '@/lib/node-values';
import { buildRoadmapHtml } from '@/lib/roadmap-export';
import { fetchLevellingPob, type LevellingPob } from '@/lib/levelling-pob';
import { getBuildChoices, type BuildChoices } from '@/lib/levelling-tips';
import ProgressCheckSection from '@/components/ProgressCheckSection';
import { analyzeBuildItems, BuildItem, compareItems, ModComparison } from '@/lib/item-analyzer';
import { getActiveNodeIds, getKeystones, compareTrees, TreeNodeEntry, TreeDiffResult, getMasterySelections, compareMasterySelections, MasteryDiffEntry, generateBFSTreeRoadmap, ReverseStage, compareClusterJewelNotables, ClusterJewelDiff } from '@/lib/tree-engine';
import { getTreeNodeMap, TreeNodeMap } from '@/lib/tree-data';
import ReverseEngineerPanel from '@/components/ReverseEngineerPanel';
import { analyzeBuildArchetype, BuildArchetype } from '@/lib/pob-analyzer';
import { analyzeBuildGems, GemGroup } from '@/lib/gem-analyzer';
import { useSavedPoBs } from '@/hooks/useSavedPoBs';
import SavedPoBPanel from '@/components/SavedPoBPanel';
import BuildPanel, { getRarityColor } from '@/components/BuildPanel';
import GearMatchUpSection from '@/components/GearMatchUpSection';
import TreeComparisonSection from '@/components/TreeComparisonSection';
import TreeAdviceSection from '@/components/TreeAdviceSection';
import GemAdviceSection from '@/components/GemAdviceSection';
import { fetchBuildAdvice, focusValues, type BuildAdviceState } from '@/lib/build-advice';
import SocketLinksSection from '@/components/SocketLinksSection';
import { buildItemTradeUrl } from '@/lib/trade-stats';

export default function Home() {
  const [activeTab, setActiveTab] = useState<'optimize' | 'reverse'>('optimize');

  // ── Saved PoB management ─────────────────────────────────────────────────
  const { current: savedCurrent, target: savedTarget, reverse: savedReverse, save, remove, move } = useSavedPoBs();
  const [savingSlot, setSavingSlot] = useState<'current' | 'target' | 'reverse' | null>(null);
  const [saveName, setSaveName] = useState('');

  // ── League selection & live divine orb rate ──────────────────────────────
  const [selectedLeague, setSelectedLeague] = useState('');
  const [availableLeagues, setAvailableLeagues] = useState<string[]>([]);
  const [divineRate, setDivineRate] = useState(150);

  // On mount: fetch current league + full league list in parallel
  useEffect(() => {
    Promise.all([
      fetch('/api/league').then(r => r.json()),
      fetch('/api/leagues').then(r => r.json()),
    ]).then(([leagueData, leaguesData]) => {
      const current = leagueData.league || 'Standard';
      const list: string[] = leaguesData.leagues || [current];
      setSelectedLeague(current);
      setAvailableLeagues(list.length ? list : [current]);
    }).catch(() => {
      setSelectedLeague('Standard');
      setAvailableLeagues(['Standard']);
    });
  }, []);

  // Re-fetch divine rate whenever the selected league changes
  useEffect(() => {
    if (!selectedLeague) return;
    fetch(`/api/divine-rate?league=${encodeURIComponent(selectedLeague)}`)
      .then(r => r.json())
      .then(data => {
        console.log(`[divine-rate] response for "${selectedLeague}":`, data);
        if (data.rate > 0) setDivineRate(data.rate);
      })
      .catch(e => console.error('[divine-rate] fetch error:', e));
  }, [selectedLeague]);

  // ── Optimize mode state ──────────────────────────────────────────────────
  const [pobString, setPobString] = useState('');
  const [targetPobString, setTargetPobString] = useState('');

  const [buildData, setBuildData] = useState<any>(null);
  // Decoded XML of the current build, sent to the local headless PoB to simulate item swaps.
  const [currentXml, setCurrentXml] = useState('');
  const [swapImpact, setSwapImpact] = useState<SwapImpactState>({ status: 'idle', bySlot: {} });
  // Results of "Find Upgrades" (trade listings tested in the current build); also exported.
  const [foundUpgrades, setFoundUpgrades] = useState<FoundSlot[] | null>(null);
  // Tree / anoint / gem advice for the current build (headless PoB); runs by itself once a build is decoded.
  const [advice, setAdvice] = useState<BuildAdviceState>({ status: 'idle' });
  const [adviceRun, setAdviceRun] = useState(0);
  const [targetBuildData, setTargetBuildData] = useState<any>(null);
  const [analyzedItems, setAnalyzedItems] = useState<BuildItem[]>([]);
  const [targetAnalyzedItems, setTargetAnalyzedItems] = useState<BuildItem[]>([]);
  // Live trade-market prices for the target build's non-unique items, keyed by slot.
  const [targetMarket, setTargetMarket] = useState<Record<string, NonNullable<BuildItem['market']> & { price?: number }>>({});
  const [archetype, setArchetype] = useState<BuildArchetype | null>(null);
  const [targetArchetype, setTargetArchetype] = useState<BuildArchetype | null>(null);
  const [gemGroups, setGemGroups] = useState<GemGroup[]>([]);
  const [targetGemGroups, setTargetGemGroups] = useState<GemGroup[]>([]);

  const [currentKeystones, setCurrentKeystones] = useState<TreeNodeEntry[]>([]);
  const [targetKeystones, setTargetKeystones] = useState<TreeNodeEntry[]>([]);
  const [treeDiff, setTreeDiff] = useState<TreeDiffResult | null>(null);
  const [masteryDiff, setMasteryDiff] = useState<MasteryDiffEntry[]>([]);
  const [clusterDiff, setClusterDiff] = useState<ClusterJewelDiff | null>(null);
  const [budget, setBudget] = useState(0);
  const [treeNodeMap, setTreeNodeMap] = useState<TreeNodeMap>({});
  const [currentNodeIds, setCurrentNodeIds] = useState<string[]>([]);
  const [targetNodeIds, setTargetNodeIds] = useState<string[]>([]);

  // UI Expansion States
  const [sections, setSections] = useState({
    current: false,
    target: false,
    comparison: false,
    tree: false,
    sockets: false
  });

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // ── URL sharing: read params on mount, write after analysis ─────────────
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const cur = params.get('c');
    const tgt = params.get('t');
    const rev = params.get('rev');
    if (rev) {
      setActiveTab('reverse');
      setReversePobString(rev);
    } else {
      if (cur) setPobString(cur);
      if (tgt) setTargetPobString(tgt);
    }
  }, []);

  const copyShareLink = async () => {
    await navigator.clipboard.writeText(window.location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // ── Reverse mode state ───────────────────────────────────────────────────
  const [reversePobString, setReversePobString] = useState('');
  const [reverseAnalyzed, setReverseAnalyzed] = useState(false);
  const [reverseLoading, setReverseLoading] = useState(false);
  const [reverseError, setReverseError] = useState<string | null>(null);
  const [reverseClassName, setReverseClassName] = useState('');
  const [reverseAscendancyName, setReverseAscendancyName] = useState('');
  const [reverseBuildLevel, setReverseBuildLevel] = useState(0);
  const [reverseArchetype, setReverseArchetype] = useState<BuildArchetype | null>(null);
  const [reverseItems, setReverseItems] = useState<BuildItem[]>([]);
  const [reverseGemGroups, setReverseGemGroups] = useState<GemGroup[]>([]);
  const [reverseStages, setReverseStages] = useState<ReverseStage[]>([]);
  const [reverseNodeValues, setReverseNodeValues] = useState<Record<string, number> | null>(null);
  const [reverseTreeOrder, setReverseTreeOrder] = useState<'pending' | 'value' | 'distance'>('distance');
  const [reverseGemPlan, setReverseGemPlan] = useState<GemPlan | null>(null);
  const [reverseXml, setReverseXml] = useState<string | null>(null);
  const [reverseChoices, setReverseChoices] = useState<BuildChoices | null>(null);
  const [levellingPob, setLevellingPob] = useState<{ status: 'idle' | 'building' | 'ready' | 'error'; data?: LevellingPob; error?: string }>({ status: 'idle' });

  const toggleSection = (key: keyof typeof sections) => {
    setSections(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const handleDecode = async () => {
    setLoading(true);
    setError(null);
    try {
      const treeNodeMap = await getTreeNodeMap();
      setTreeNodeMap(treeNodeMap);

      const xml = await decodePoBString(pobString);
      const result = await parsePoBXml(xml);
      setCurrentXml(xml);
      setBuildData(result);
      setFoundUpgrades(null);
      const arch = analyzeBuildArchetype(result);
      setArchetype(arch);
      const currentItems = await analyzeBuildItems(result, arch.mainSkillName);
      setAnalyzedItems(currentItems);
      setGemGroups(await analyzeBuildGems(result));

      const currentIds = getActiveNodeIds(result);
      setCurrentNodeIds(currentIds);
      setCurrentKeystones(getKeystones(currentIds, treeNodeMap));

      if (targetPobString) {
        const tResult = await processPoB(targetPobString);
        setTargetBuildData(tResult);
        const tArch = analyzeBuildArchetype(tResult);
        setTargetArchetype(tArch);
        const tItems = await analyzeBuildItems(tResult, tArch.mainSkillName);
        setTargetAnalyzedItems(tItems);
        setTargetGemGroups(await analyzeBuildGems(tResult));

        const targetIds = getActiveNodeIds(tResult);
        setTargetNodeIds(targetIds);
        setTargetKeystones(getKeystones(targetIds, treeNodeMap));
        setTreeDiff(compareTrees(currentIds, targetIds, treeNodeMap));
        setMasteryDiff(compareMasterySelections(
          currentIds, targetIds,
          getMasterySelections(result), getMasterySelections(tResult),
          treeNodeMap
        ));
        setClusterDiff(compareClusterJewelNotables(result, tResult));
      }

      const urlParams = new URLSearchParams();
      urlParams.set('c', pobString);
      if (targetPobString) urlParams.set('t', targetPobString);
      window.history.replaceState(null, '', `?${urlParams.toString()}`);
    } catch (err: any) {
      setError(err.message || 'Failed to process build string.');
    } finally {
      setLoading(false);
    }
  };

  const handleResetOptimize = () => {
    setBuildData(null);
    setCurrentXml('');
    setSwapImpact({ status: 'idle', bySlot: {} });
    setFoundUpgrades(null);
    setAdvice({ status: 'idle' });
    setTargetBuildData(null);
    setAnalyzedItems([]);
    setTargetAnalyzedItems([]);
    setArchetype(null);
    setTargetArchetype(null);
    setGemGroups([]);
    setTargetGemGroups([]);
    setCurrentKeystones([]);
    setTargetKeystones([]);
    setTreeDiff(null);
    setMasteryDiff([]);
    setClusterDiff(null);
    setCurrentNodeIds([]);
    setTargetNodeIds([]);
  };

  const handleReverseAnalyze = async () => {
    setReverseLoading(true);
    setReverseError(null);
    try {
      const nodeMap = await getTreeNodeMap();
      setTreeNodeMap(nodeMap);

      const result = await processPoB(reversePobString);
      const arch = analyzeBuildArchetype(result);
      setReverseArchetype(arch);

      const items = await analyzeBuildItems(result, arch.mainSkillName);
      setReverseItems(items);

      const gems = await analyzeBuildGems(result);
      setReverseGemGroups(gems);

      setReverseClassName(result.PathOfBuilding?.Build?.[0]?.$.className ?? '');
      setReverseChoices(getBuildChoices(result));
      setReverseAscendancyName(result.PathOfBuilding?.Build?.[0]?.$.ascendClassName ?? '');
      setReverseBuildLevel(parseInt(result.PathOfBuilding?.Build?.[0]?.$.level ?? '100'));

      // Show the distance-ordered roadmap right away, then upgrade it in the background:
      // Path of Building values every passive (tree ordered by value per point) and the wiki
      // says where each gem comes from (gem plan).
      setReverseStages(generateBFSTreeRoadmap(result, nodeMap));
      setReverseNodeValues(null);
      setReverseGemPlan(null);
      setReverseXml(null);
      setLevellingPob({ status: 'idle' });
      setReverseTreeOrder('pending');
      setReverseAnalyzed(true);

      const cls = result.PathOfBuilding?.Build?.[0]?.$.className ?? '';
      fetchGemSources()
        .then(src => setReverseGemPlan(buildGemPlan(gems, arch.mainSkillName, cls, src)))
        .catch(e => console.error('[gem-plan]', e));
      decodePoBString(reversePobString)
        .then(xml => { setReverseXml(xml); return fetchNodeValues(xml, getActiveNodeIds(result)); })
        .then(values => {
          setReverseNodeValues(values);
          setReverseStages(generateBFSTreeRoadmap(result, nodeMap, values));
          setReverseTreeOrder('value');
        })
        .catch(e => { console.error('[node-power]', e); setReverseTreeOrder('distance'); });

      const urlParams = new URLSearchParams();
      urlParams.set('rev', reversePobString);
      window.history.replaceState(null, '', `?${urlParams.toString()}`);
    } catch (err: any) {
      setReverseError(err.message || 'Failed to process PoB string.');
    } finally {
      setReverseLoading(false);
    }
  };

  // Once the tree order and the gem plan are settled, have Path of Building write the levelling
  // version of the build (one loadout per stage). Runs once per analysis.
  useEffect(() => {
    if (levellingPob.status !== 'idle' || !reverseXml || !reverseGemPlan || reverseTreeOrder === 'pending' || !reverseArchetype || !reverseStages.length) return;
    setLevellingPob({ status: 'building' });
    fetchLevellingPob(reverseXml, reverseArchetype.mainSkillName, reverseStages, reverseGemPlan, reverseBuildLevel)
      .then(data => setLevellingPob({ status: 'ready', data }))
      .catch(e => setLevellingPob({ status: 'error', error: e.message }));
  }, [levellingPob.status, reverseXml, reverseGemPlan, reverseTreeOrder, reverseArchetype, reverseStages, reverseBuildLevel]);

  const handleExportRoadmap = () => {
    if (!reverseArchetype) return;
    const html = buildRoadmapHtml({
      generatedAt: new Date(),
      className: reverseClassName,
      ascendancy: reverseAscendancyName && reverseAscendancyName !== 'None' ? reverseAscendancyName : '',
      buildLevel: reverseBuildLevel,
      skill: reverseArchetype.mainSkillName,
      damageType: reverseArchetype.damageType,
      defenseType: reverseArchetype.defenseType,
      dps: reverseArchetype.totalDPS,
      stages: reverseStages,
      nodeMap: treeNodeMap,
      nodeValues: reverseNodeValues,
      gemPlan: reverseGemPlan,
      gemGroups: reverseGemGroups,
      choices: reverseChoices,
      levellingPob: levellingPob.data ?? null,
      uniques: reverseItems.filter(i => i.rarity === 'UNIQUE'),
      divineRate,
    });
    const slug = `${reverseAscendancyName || reverseClassName}-${reverseArchetype.mainSkillName}`
      .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    downloadReport(html, `levelling-roadmap-${slug}.html`);
  };

  // ── Live market pricing of the target's rares / cluster jewels / viscera ────────
  // Prices go through /api/rare-price one at a time (the server queues them behind GGG's trade
  // rate limit and caches them), and are layered onto the items without touching analysis state.
  useEffect(() => {
    if (!targetAnalyzedItems.length || !selectedLeague) return;
    let cancelled = false;
    const toPrice = targetAnalyzedItems.filter(i => i.raw && (
      i.rarity === 'RARE' || (i.rarity === 'NORMAL' && ['Head', 'Body', 'Arm', 'Leg'].includes(i.slot))
    ));
    setTargetMarket(Object.fromEntries(toPrice.map(i => [i.slot, { status: 'pending' as const }])));
    (async () => {
      for (const item of toPrice) {
        if (cancelled) return;
        let entry: NonNullable<BuildItem['market']> & { price?: number };
        try {
          const res = await fetch('/api/rare-price', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ league: selectedLeague, slot: item.slot, raw: item.raw }),
          });
          const data = await res.json();
          entry = res.ok
            ? { status: 'done', price: data.price, count: data.count, low: data.low, url: data.url, dropped: data.dropped }
            : { status: 'error', error: data.error };
        } catch (e: any) {
          entry = { status: 'error', error: e.message };
        }
        if (cancelled) return;
        setTargetMarket(prev => ({ ...prev, [item.slot]: entry }));
      }
    })();
    return () => { cancelled = true; };
  }, [targetAnalyzedItems, selectedLeague]);

  // ── Power of each target item in *your* build, via local headless Path of Building ─────────
  // One batched job: every target gear item you don't already wear, equipped into its slot.
  useEffect(() => {
    if (!currentXml || !targetAnalyzedItems.length) return;
    const simulatable = new Set(['Weapon', 'Offhand', 'Weapon Swap', 'Offhand Swap', 'Body Armour', 'Helmet', 'Gloves', 'Boots',
      'Amulet', 'Ring 1', 'Ring 2', 'Ring 3', 'Belt', 'Head', 'Body', 'Arm', 'Leg']);
    const swaps = targetAnalyzedItems
      .filter(t => t.raw && t.type !== 'Jewel' && simulatable.has(t.slot))
      .filter(t => analyzedItems.find(c => c.slot === t.slot)?.name.toLowerCase() !== t.name.toLowerCase())
      .map(t => ({ id: t.slot, slot: t.slot, raw: t.raw! }));
    if (!swaps.length) { setSwapImpact({ status: 'idle', bySlot: {} }); return; }

    let cancelled = false;
    setSwapImpact({ status: 'pending', bySlot: {} });
    (async () => {
      try {
        const res = await fetch('/api/pob-calc', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ xml: currentXml, swaps }),
        });
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) { setSwapImpact({ status: 'error', error: data.error, bySlot: {} }); return; }
        const bySlot: SwapImpactState['bySlot'] = {};
        for (const s of data.swaps as { id: string; stats?: Record<string, number>; error?: string }[]) {
          bySlot[s.id] = s.stats ? { impact: computeImpact(data.base, s.stats) } : { error: s.error };
        }
        setSwapImpact({ status: 'done', bySlot });
      } catch (e: any) {
        if (!cancelled) setSwapImpact({ status: 'error', error: e.message, bySlot: {} });
      }
    })();
    return () => { cancelled = true; };
  }, [currentXml, analyzedItems, targetAnalyzedItems]);

  const pricedTargetItems = useMemo(() => targetAnalyzedItems.map(i => {
    const m = targetMarket[i.slot];
    if (!m) return i;
    return { ...i, market: m, estimatedPrice: m.status === 'done' && m.price ? m.price : i.estimatedPrice };
  }), [targetAnalyzedItems, targetMarket]);
  const marketPending = Object.values(targetMarket).filter(m => m.status === 'pending').length;
  const marketTotal = Object.keys(targetMarket).length;

  // 1:1 Gear Comparison Logic
  const standardSlots = ['Weapon', 'Offhand', 'Weapon Swap', 'Offhand Swap', 'Body Armour', 'Helmet', 'Gloves', 'Boots', 'Amulet', 'Ring 1', 'Ring 2', 'Ring 3', 'Belt',
    // Newer PoB equipment slots (body-part items with a single implicit); hidden unless a build uses them.
    'Head', 'Body', 'Arm', 'Leg'];
  const jewelSlots = Array.from(new Set([
    ...analyzedItems.filter(i => i.type === 'Jewel').map(i => i.slot),
    ...pricedTargetItems.filter(i => i.type === 'Jewel').map(i => i.slot)
  ])).sort();

  const comparisonSlots = [...standardSlots, ...jewelSlots];
  
  const gearComparison = comparisonSlots
    .map(slot => {
      let current = analyzedItems.find(i => i.slot === slot);
      let target = pricedTargetItems.find(i => i.slot === slot);

      // Special handling for Jewels: if we have a Jewel slot with no target/current, 
      // try to find a matching jewel by name in the other list to align them
      if (slot.startsWith('Jewel') || slot.includes('Jewel')) {
        if (current && !target) {
          target = pricedTargetItems.find(i => i.type === 'Jewel' && i.name.toLowerCase() === current?.name.toLowerCase());
        } else if (target && !current) {
          current = analyzedItems.find(i => i.type === 'Jewel' && i.name.toLowerCase() === target?.name.toLowerCase());
        }
      }

      const isMatched = !!(current && target && current.name.toLowerCase() === target.name.toLowerCase());
      const mods = compareItems(current, target);
      const upgrades = mods.filter(m => m.type !== 'Match');
      
      return { slot, current, target, isMatched, upgrades };
    })
    .filter((g, index, self) => {
      // Filter out duplicates that might occur due to name-matching logic
      if (!g.current && !g.target) return false;
      
      // If this item was already matched in a previous slot, skip it
      const isDuplicate = self.slice(0, index).some(prev => 
        (g.current && prev.current === g.current) || 
        (g.target && prev.target === g.target)
      );
      
      return !isDuplicate;
    });

  const totalImprovementCost = gearComparison.reduce((sum, g) => {
    if (!g.isMatched && g.target && g.target.estimatedPrice) {
      return sum + g.target.estimatedPrice;
    }
    return sum;
  }, 0) + gemGroups.reduce((sum, group) => {
    const targetGroup = targetGemGroups.find(tg => tg.slot === group.slot);
    if (!targetGroup) return sum;
    
    let groupGemCost = 0;
    group.gems.forEach(gem => {
      const targetGem = targetGroup.gems.find(tg => tg.name.toLowerCase() === gem.name.toLowerCase());
      if (targetGem && (targetGem.level > gem.level || targetGem.quality > gem.quality) && targetGem.price) {
        groupGemCost += targetGem.price;
      }
    });
    return sum + groupGemCost;
  }, 0);

  // ── Trade URLs for target items you don't already have (pure, so derive per render) ──
  const tradeUrls: Record<string, string> = {};
  for (const g of gearComparison) {
    if (!g.target || g.isMatched) continue;
    const url = g.target.market?.url || buildItemTradeUrl(g.target, selectedLeague);
    if (url) tradeUrls[g.slot] = url;
  }

  const rankedGaps = rankGaps(gearComparison, swapImpact.bySlot, divineRate, budget);

  // ── Export everything as a standalone HTML file to send to a friend ──────────────────────
  // ── Build advice: tree, anoint, gems (works with just your PoB). With a target, its notables/keystones are
  // valued in your build too. Waits until decoding finishes so it runs once per build.
  const focusIds = useMemo(() => (targetBuildData && treeDiff
    ? [...treeDiff.keystonesOnlyInTarget, ...treeDiff.notablesOnlyInTarget].filter(n => !n.ascendancyName).map(n => n.id)
    : []), [targetBuildData, treeDiff]);
  useEffect(() => {
    if (!currentXml || loading) return;
    let cancelled = false;
    setAdvice({ status: 'pending' });
    fetchBuildAdvice(currentXml, focusIds)
      .then(data => { if (!cancelled) setAdvice({ status: 'done', data }); })
      .catch(e => { if (!cancelled) setAdvice({ status: 'error', error: e.message }); });
    return () => { cancelled = true; };
  }, [currentXml, loading, focusIds, adviceRun]);
  const targetNodeValues = useMemo(() => focusValues(advice.data), [advice.data]);

  const reportStillLoading = marketPending > 0 || swapImpact.status === 'pending' || advice.status === 'pending';
  const handleExportReport = () => {
    const b = buildData?.PathOfBuilding?.Build?.[0]?.$ ?? {};
    const styles = [archetype?.isCrit && 'Crit', archetype?.isMinion && 'Minion', archetype?.isSpell && 'Spell', archetype?.isAttack && 'Attack']
      .filter(Boolean) as string[];
    const html = buildReportHtml({
      generatedAt: new Date(),
      league: selectedLeague,
      divineRate,
      budgetDivine: budget,
      character: {
        className: b.className ?? '',
        ascendancy: b.ascendClassName && b.ascendClassName !== 'None' ? b.ascendClassName : '',
        level: b.level ?? '',
        skill: archetype?.mainSkillName ?? '',
        damageType: archetype?.damageType ?? '',
        defenseType: archetype?.defenseType ?? '',
        styles,
        dps: archetype?.totalDPS ?? 0,
        targetDps: targetArchetype?.totalDPS || undefined,
      },
      hasTarget: !!targetBuildData,
      simulation: swapImpact.status,
      ranked: rankedGaps,
      tradeUrls,
      totalCostChaos: totalImprovementCost,
      gems: targetGemGroups.length ? diffGems(gemGroups, targetGemGroups) : undefined,
      tree: treeDiff,
      mastery: masteryDiff,
      cluster: clusterDiff,
      found: foundUpgrades ?? undefined,
      advice: advice.data,
    });
    const slug = `${b.ascendClassName || b.className || 'build'}-${archetype?.mainSkillName || ''}`
      .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    downloadReport(html, `upgrade-report-${slug}-${new Date().toISOString().slice(0, 10)}.html`);
  };

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 p-4 md:p-8 font-sans text-[13px]">
      <div className="max-w-7xl mx-auto space-y-8">
        <header className="text-center space-y-3">
          <div className="flex items-center justify-center gap-4">
            <img src="/poe-gem.svg" alt="Exile's Lens" className="w-12 h-12 drop-shadow-[0_0_12px_rgba(251,191,36,0.5)]" />
            <h1 className="text-5xl font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-amber-300 via-orange-500 to-red-600 tracking-tight">Exile's Lens</h1>
          </div>
          <p className="text-slate-500 text-sm font-semibold uppercase tracking-[0.2em]">Path of Exile · Build Analysis & Optimization</p>
          <div className="flex items-center justify-center gap-2 pt-1">
            <span className="text-[10px] font-black text-slate-600 uppercase tracking-widest">Pricing league</span>
            {availableLeagues.length > 0 ? (
              <select
                value={selectedLeague}
                onChange={e => setSelectedLeague(e.target.value)}
                className="bg-slate-900 border border-slate-700 text-slate-200 text-[11px] font-black rounded-lg px-3 py-1.5 focus:outline-none focus:ring-1 focus:ring-amber-500 cursor-pointer hover:border-slate-500 transition-colors"
              >
                {availableLeagues.map(l => (
                  <option key={l} value={l}>{l}</option>
                ))}
              </select>
            ) : (
              <span className="text-[11px] font-black text-slate-500 animate-pulse">Loading…</span>
            )}
            {selectedLeague && (
              <span className={`text-[10px] font-mono ${divineRate === 150 ? 'text-red-500/60' : 'text-amber-500/60'}`}>
                1 div = {divineRate}c{divineRate === 150 ? ' (fallback)' : ''}
              </span>
            )}
          </div>
        </header>

        {/* Tab Bar */}
        <div className="flex gap-2 border-b border-slate-800 pb-0 max-w-4xl mx-auto">
          <button
            onClick={() => setActiveTab('optimize')}
            className={`px-6 py-3 font-black uppercase tracking-widest text-[11px] rounded-t-xl transition-colors ${
              activeTab === 'optimize'
                ? 'bg-amber-600 text-white shadow-lg shadow-amber-900/30'
                : 'text-slate-500 hover:text-slate-300 hover:bg-slate-800'
            }`}
          >
            ⚡ Optimize
          </button>
          <button
            onClick={() => setActiveTab('reverse')}
            className={`px-6 py-3 font-black uppercase tracking-widest text-[11px] rounded-t-xl transition-colors ${
              activeTab === 'reverse'
                ? 'bg-purple-600 text-white shadow-lg shadow-purple-900/30'
                : 'text-slate-500 hover:text-slate-300 hover:bg-slate-800'
            }`}
          >
            🔄 Reverse Engineer
          </button>
        </div>

        {activeTab === 'optimize' && (!buildData ? (
          <section className="bg-slate-900 p-8 rounded-2xl border border-slate-800 shadow-2xl max-w-4xl mx-auto space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-3">
                <div className="flex items-center justify-between px-1">
                  <h2 className="text-sm font-bold text-slate-400 uppercase tracking-widest">My Current PoB</h2>
                  {pobString && (
                    <button onClick={() => { setSavingSlot(savingSlot === 'current' ? null : 'current'); setSaveName(''); }} className="text-[9px] font-black uppercase tracking-tight text-amber-500/70 hover:text-amber-400 transition-colors">
                      {savingSlot === 'current' ? 'Cancel' : '+ Save'}
                    </button>
                  )}
                </div>
                <textarea className="w-full h-40 p-4 bg-slate-950 text-amber-100 border border-slate-700 rounded-xl focus:ring-2 focus:ring-amber-500 font-mono text-[10px]" placeholder="Paste your PoB..." value={pobString} onChange={(e) => setPobString(e.target.value)} />
                {savingSlot === 'current' && (
                  <div className="flex gap-2 items-center">
                    <input
                      autoFocus
                      type="text"
                      placeholder="Name (optional)"
                      className="flex-1 px-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-[11px] text-slate-200 focus:outline-none focus:ring-1 focus:ring-amber-500"
                      value={saveName}
                      onChange={e => setSaveName(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') { save(pobString, saveName, 'current'); setSavingSlot(null); setSaveName(''); }
                        if (e.key === 'Escape') { setSavingSlot(null); setSaveName(''); }
                      }}
                    />
                    <button onClick={() => { save(pobString, saveName, 'current'); setSavingSlot(null); setSaveName(''); }} className="px-3 py-1.5 text-[10px] font-black uppercase text-amber-400 bg-amber-900/20 border border-amber-800/30 rounded-lg hover:bg-amber-900/40 transition-colors">Save</button>
                  </div>
                )}
              </div>
              <div className="space-y-3">
                <div className="flex items-center justify-between px-1">
                  <h2 className="text-sm font-bold text-slate-400 uppercase tracking-widest">Target PoB (Optional)</h2>
                  {targetPobString && (
                    <button onClick={() => { setSavingSlot(savingSlot === 'target' ? null : 'target'); setSaveName(''); }} className="text-[9px] font-black uppercase tracking-tight text-purple-500/70 hover:text-purple-400 transition-colors">
                      {savingSlot === 'target' ? 'Cancel' : '+ Save'}
                    </button>
                  )}
                </div>
                <textarea className="w-full h-40 p-4 bg-slate-950 text-purple-100 border border-slate-700 rounded-xl focus:ring-2 focus:ring-purple-500 font-mono text-[10px]" placeholder="Paste target PoB..." value={targetPobString} onChange={(e) => setTargetPobString(e.target.value)} />
                {savingSlot === 'target' && (
                  <div className="flex gap-2 items-center">
                    <input
                      autoFocus
                      type="text"
                      placeholder="Name (optional)"
                      className="flex-1 px-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-[11px] text-slate-200 focus:outline-none focus:ring-1 focus:ring-purple-500"
                      value={saveName}
                      onChange={e => setSaveName(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') { save(targetPobString, saveName, 'target'); setSavingSlot(null); setSaveName(''); }
                        if (e.key === 'Escape') { setSavingSlot(null); setSaveName(''); }
                      }}
                    />
                    <button onClick={() => { save(targetPobString, saveName, 'target'); setSavingSlot(null); setSaveName(''); }} className="px-3 py-1.5 text-[10px] font-black uppercase text-purple-400 bg-purple-900/20 border border-purple-800/30 rounded-lg hover:bg-purple-900/40 transition-colors">Save</button>
                  </div>
                )}
              </div>
            </div>
            {error && <p className="text-red-400 text-sm font-bold bg-red-900/10 border border-red-900/30 rounded-xl px-4 py-3">{error}</p>}
            <button onClick={handleDecode} disabled={loading || !pobString} className="w-full py-4 bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white font-bold rounded-xl shadow-lg uppercase tracking-widest transition-colors">{loading ? 'Analyzing...' : 'Analyze Builds'}</button>
            <SavedPoBPanel
              current={savedCurrent}
              target={savedTarget}
              mode="optimize"
              onLoadCurrent={str => setPobString(str)}
              onLoadTarget={str => setTargetPobString(str)}
              onDeleteCurrent={id => remove(id, 'current')}
              onDeleteTarget={id => remove(id, 'target')}
              onMoveTargetToReverse={id => move(id, 'target', 'reverse')}
            />
          </section>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-8 animate-in fade-in duration-700">
            {/* Reset + Share buttons */}
            <div className="lg:col-span-4 flex justify-end gap-2">
              <button
                onClick={handleExportReport}
                title={reportStillLoading ? 'Prices or Path of Building results are still loading - exporting now leaves some out' : 'Download a report file you can send to a friend'}
                className="px-4 py-2 text-[10px] font-black uppercase tracking-widest text-green-400 hover:text-green-300 bg-green-900/20 hover:bg-green-900/30 border border-green-800/30 rounded-lg transition-colors"
              >
                ⬇ Export Report{reportStillLoading ? ' (still loading…)' : ''}
              </button>
              <button
                onClick={copyShareLink}
                className="px-4 py-2 text-[10px] font-black uppercase tracking-widest text-amber-400 hover:text-amber-300 bg-amber-900/20 hover:bg-amber-900/30 border border-amber-800/30 rounded-lg transition-colors"
              >
                {copied ? '✓ Copied!' : '⬡ Share Link'}
              </button>
              <button
                onClick={handleResetOptimize}
                className="px-4 py-2 text-[10px] font-black uppercase tracking-widest text-slate-400 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors"
              >
                ← Analyze New Build
              </button>
            </div>
            {/* Sidebar */}
            <aside className="lg:col-span-1 space-y-6 text-[12px] relative z-0">
              <div className="bg-slate-900 p-6 rounded-2xl border border-slate-800 shadow-xl">
                <h3 className="text-amber-500 font-bold uppercase tracking-wider text-[10px] mb-4">Character Info</h3>
                <div className="space-y-3">
                  <div className="flex justify-between border-b border-slate-800 pb-2"><span className="text-slate-400 uppercase font-black tracking-tighter">Skill</span><span className="text-white font-black truncate max-w-[60%]">{archetype?.mainSkillName}</span></div>
                  <div className="border-b border-slate-800 pb-2 space-y-1.5">
                    <div className="flex justify-between">
                      <span className="text-slate-400 uppercase font-black tracking-tighter">Type</span>
                      <span className={`font-black tracking-widest ${archetype?.damageType === 'Chaos' ? 'text-purple-400' : archetype?.damageType === 'Physical' ? 'text-slate-300' : 'text-amber-400'}`}>{archetype?.damageType}</span>
                    </div>
                    {archetype?.breakdown && (
                      <div className="flex gap-0.5 h-1.5 rounded-full overflow-hidden">
                        {(archetype.breakdown.ele ?? 0) > 0 && <div style={{ width: `${archetype.breakdown.ele}%` }} className="bg-amber-400" />}
                        {(archetype.breakdown.phys ?? 0) > 0 && <div style={{ width: `${archetype.breakdown.phys}%` }} className="bg-slate-300" />}
                        {(archetype.breakdown.chaos ?? 0) > 0 && <div style={{ width: `${archetype.breakdown.chaos}%` }} className="bg-purple-400" />}
                      </div>
                    )}
                  </div>
                  <div className="flex justify-between border-b border-slate-800 pb-2">
                    <span className="text-slate-400 uppercase font-black tracking-tighter">Defense</span>
                    <span className={`font-black tracking-widest ${archetype?.defenseType === 'ES' ? 'text-blue-400' : archetype?.defenseType === 'Hybrid' ? 'text-teal-400' : 'text-green-400'}`}>{archetype?.defenseType}</span>
                  </div>
                  <div className="flex justify-between border-b border-slate-800 pb-2">
                    <span className="text-slate-400 uppercase font-black tracking-tighter">Style</span>
                    <div className="flex gap-1 flex-wrap justify-end">
                      {archetype?.isCrit && <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded-full bg-yellow-900/30 border border-yellow-700/30 text-yellow-400">Crit</span>}
                      {archetype?.isMinion && <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded-full bg-purple-900/30 border border-purple-700/30 text-purple-400">Minion</span>}
                      {archetype?.isSpell && !archetype?.isMinion && <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded-full bg-blue-900/30 border border-blue-700/30 text-blue-400">Spell</span>}
                      {archetype?.isAttack && !archetype?.isMinion && <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-slate-300">Attack</span>}
                    </div>
                  </div>
                  <div className="flex justify-between border-b border-slate-800 pb-2 items-start">
                    <span className="text-slate-400 uppercase font-black tracking-tighter">DPS</span>
                    <div className="text-right">
                      <span className="text-white font-mono font-black">
                        {(archetype?.totalDPS ?? 0) > 0 ? `${(archetype!.totalDPS / 1_000_000).toFixed(2)}M` : 'N/A'}
                      </span>
                      {targetArchetype && targetArchetype.totalDPS > 0 && (
                        <p className="text-[9px] mt-0.5">
                          <span className="text-green-400 font-bold">→ {(targetArchetype.totalDPS / 1_000_000).toFixed(2)}M</span>
                          {(archetype?.totalDPS ?? 0) > 0 && (
                            <span className="text-slate-600 ml-1">
                              (+{Math.max(0, (((targetArchetype.totalDPS - archetype!.totalDPS) / archetype!.totalDPS) * 100)).toFixed(0)}%)
                            </span>
                          )}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {targetBuildData && totalImprovementCost > 0 && (
                <div className="bg-slate-900 p-6 rounded-2xl border border-amber-500/30 shadow-xl bg-gradient-to-br from-slate-900 to-amber-900/10">
                  <h3 className="text-amber-500 font-bold uppercase tracking-wider text-[10px] mb-4">Total Improvement Cost</h3>
                  <div className="flex items-baseline gap-2">
                    <span className="text-3xl font-black text-white">{(totalImprovementCost / divineRate).toFixed(1)}</span>
                    <span className="text-amber-500 font-bold uppercase text-[10px]">Divine Orbs</span>
                  </div>
                  <p className="text-[10px] text-slate-500 mt-1 font-bold">
                    ≈ {Math.round(totalImprovementCost).toLocaleString()} chaos
                    <span className="text-slate-600 ml-1">({divineRate}c / div)</span>
                  </p>
                </div>
              )}
              
              {targetBuildData && (
                <div className="bg-slate-900 p-6 rounded-2xl border border-slate-800 shadow-xl">
                  <h3 className="text-slate-400 font-bold uppercase tracking-wider text-[10px] mb-3">Budget Filter</h3>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min="0"
                      step="0.5"
                      placeholder="No limit"
                      value={budget || ''}
                      onChange={e => setBudget(Number(e.target.value))}
                      className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white text-xs focus:outline-none focus:border-amber-500/50"
                    />
                    <span className="text-[10px] text-slate-500 font-bold shrink-0">divine</span>
                  </div>
                  {budget > 0 && (
                    <div className="flex items-center justify-between mt-1.5">
                      <span className="text-[9px] text-slate-600">≈ {Math.round(budget * divineRate).toLocaleString()}c</span>
                      <button onClick={() => setBudget(0)} className="text-[10px] text-slate-600 hover:text-slate-400 transition-colors">
                        Clear
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div className="bg-slate-900 p-6 rounded-2xl border border-slate-800 shadow-xl">
                <h3 className="text-amber-500 font-bold uppercase tracking-wider text-[10px] mb-1">Optimization Gaps</h3>
                <p className="text-[9px] text-slate-600 font-bold mb-4">
                  {swapImpact.status === 'done' ? 'Ranked by power per divine · simulated in your build with Path of Building'
                    : swapImpact.status === 'pending' ? 'Simulating each upgrade in Path of Building…'
                    : swapImpact.status === 'error' ? `PoB simulation unavailable: ${swapImpact.error}`
                    : 'Ranked by how different the target item is'}
                </p>
                <div className="space-y-3">
                  {(() => {
                    if (rankedGaps.length === 0) {
                      return <p className="text-[11px] text-slate-600 italic">{budget > 0 ? `No upgrades within ${budget} divine.` : 'No gaps detected.'}</p>;
                    }
                    return rankedGaps.map(({ gear: g, priority, value }, idx) => {
                      const isTopCritical = idx === 0 && priority === 3;
                      const borderCls = priority === 3 ? 'border-red-600' : priority === 2 ? 'border-amber-500' : 'border-slate-700';
                      const badgeCls = priority === 3
                        ? 'text-red-400 bg-red-900/20 border-red-800/30'
                        : priority === 2
                          ? 'text-amber-400 bg-amber-900/20 border-amber-800/30'
                          : 'text-yellow-600 bg-yellow-900/10 border-yellow-800/20';
                      const badgeLabel = priority === 3 ? 'CRITICAL' : priority === 2 ? 'PRIORITY' : 'UPGRADE';
                      const priceText = (() => {
                        const p = g.target?.estimatedPrice;
                        if (!p || p <= 10) return '';
                        return p >= divineRate ? `~${(p / divineRate).toFixed(1)} div` : `~${Math.round(p)}c`;
                      })();
                      return (
                        <div key={idx} className={`p-3 bg-slate-950 rounded-lg border-l-4 ${borderCls}`}>
                          {/* Row 1: slot · badges */}
                          <div className="flex justify-between items-center mb-1">
                            <p className="text-[9px] text-slate-500 uppercase font-black">{slotLabel(g.slot)}</p>
                            <div className="flex items-center gap-1 shrink-0">
                              {isTopCritical && (
                                <span className="text-[8px] font-black uppercase text-red-300 bg-red-900/30 border border-red-800/30 px-1.5 py-0.5 rounded-full">⚠ TOP</span>
                              )}
                              <span className={`text-[8px] font-black uppercase border px-1.5 py-0.5 rounded-full ${badgeCls}`}>{badgeLabel}</span>
                            </div>
                          </div>
                          {/* Row 2: item name · price */}
                          <div className="flex justify-between items-baseline gap-2 mb-1">
                            <p className={`text-[11px] font-black truncate ${getRarityColor(g.target?.rarity || '')}`}>{g.target?.name}</p>
                            <span className="text-[10px] text-amber-400 font-black shrink-0 min-w-[48px] text-right">{priceText}</span>
                          </div>
                          {/* Row 3: PoB-simulated impact of equipping this in your build */}
                          {(() => {
                            const entry = swapImpact.bySlot[g.slot];
                            if (entry?.impact) {
                              const imp = entry.impact;
                              const v = value!;
                              const cls = (x: number) => (x >= 0.5 ? 'text-green-400' : x <= -0.5 ? 'text-red-400' : 'text-slate-500');
                              return (
                                <div className="mb-1 space-y-0.5">
                                  <div className="flex justify-between items-baseline gap-2 text-[10px] font-black">
                                    <span>
                                      <span className={cls(imp.dpsPct)}>{formatPct(imp.dpsPct)} DPS</span>
                                      <span className="text-slate-600"> · </span>
                                      <span className={cls(imp.ehpPct)}>{formatPct(imp.ehpPct)} EHP</span>
                                    </span>
                                    {g.target?.estimatedPrice ? (
                                      <span className="text-[9px] text-slate-500" title="% power (DPS + EHP) gained per divine spent">
                                        {v > 0 ? `${v.toFixed(v >= 10 ? 0 : 1)}%/div` : 'no gain'}
                                      </span>
                                    ) : null}
                                  </div>
                                  {imp.warnings.map(w => (
                                    <p key={w} className="text-[9px] font-bold text-red-400/80">⚠ {w}</p>
                                  ))}
                                </div>
                              );
                            }
                            if (swapImpact.status === 'pending' && g.target?.raw && g.target.type !== 'Jewel') {
                              return <p className="text-[9px] text-slate-600 font-bold animate-pulse mb-1">Simulating in PoB…</p>;
                            }
                            if (entry?.error) {
                              return <p className="text-[9px] text-slate-600 mb-1" title={entry.error}>PoB couldn't simulate this item</p>;
                            }
                            return null;
                          })()}
                          {/* Row 4: trade link (URL pre-computed with stat filters) */}
                          {tradeUrls[g.slot] && (
                            <a href={tradeUrls[g.slot]} target="_blank" rel="noopener noreferrer"
                              className="text-[8px] font-black text-blue-400/50 hover:text-blue-400 uppercase tracking-widest transition-colors block">
                              ↗ Trade
                            </a>
                          )}
                        </div>
                      );
                    });
                  })()}
                </div>
              </div>
            </aside>

            {/* Main Content */}
            <div className="lg:col-span-3 space-y-12 relative z-10">
              
              {/* FIND UPGRADES: works with just your own PoB */}
              {buildData && currentXml && (
                <FindUpgradesSection
                  xml={currentXml}
                  currentItems={analyzedItems}
                  league={selectedLeague}
                  divineRate={divineRate}
                  defaultMaxDivine={budget > 0 ? budget : 5}
                  results={foundUpgrades}
                  onResults={setFoundUpgrades}
                />
              )}

              {/* TREE + GEM ADVICE: also work with just your own PoB (one PoB run feeds both) */}
              {buildData && currentXml && (
                <TreeAdviceSection
                  state={advice}
                  nodeMap={treeNodeMap}
                  currentIds={currentNodeIds}
                  onRetry={() => setAdviceRun(n => n + 1)}
                />
              )}
              {buildData && currentXml && <GemAdviceSection state={advice} />}

              {/* CURRENT / TARGET BUILD PANELS */}
              {buildData && (
                <BuildPanel
                  title="Current Status"
                  subtitle="Snapshot of Your Active Build"
                  icon="🛡️"
                  borderColor="border-blue-900/30"
                  iconBg="bg-blue-600"
                  items={analyzedItems}
                  keystones={currentKeystones}
                  isOpen={sections.current}
                  onToggle={() => toggleSection('current')}
                  equipmentLabel="Active Equipment"
                  jewelsLabel="Active Jewels"
                  gearComparison={gearComparison}
                />
              )}
              {targetBuildData && (
                <BuildPanel
                  title="Target Breakdown"
                  subtitle="Surgical View of the Advanced Build"
                  icon="🏆"
                  borderColor="border-purple-900/30"
                  iconBg="bg-purple-600"
                  items={pricedTargetItems}
                  keystones={targetKeystones}
                  isOpen={sections.target}
                  onToggle={() => toggleSection('target')}
                  equipmentLabel="Equipment Matrix"
                  jewelsLabel="Reference Jewels"
                />
              )}

              {/* 1:1 COMPARISON SECTION */}
              {targetBuildData && (
                <GearMatchUpSection
                  gearComparison={gearComparison}
                  isOpen={sections.comparison}
                  onToggle={() => toggleSection('comparison')}
                  tradeUrls={tradeUrls}
                  divineRate={divineRate}
                  marketProgress={marketTotal ? { done: marketTotal - marketPending, total: marketTotal } : undefined}
                  impacts={swapImpact.bySlot}
                />
              )}

              {/* TREE COMPARISON SECTION */}
              {targetBuildData && treeDiff && (
                <TreeComparisonSection
                  treeDiff={treeDiff}
                  treeNodeMap={treeNodeMap}
                  currentNodeIds={currentNodeIds}
                  targetNodeIds={targetNodeIds}
                  masteryDiff={masteryDiff}
                  clusterDiff={clusterDiff}
                  nodeValues={targetNodeValues}
                  valuesPending={advice.status === 'pending'}
                  isOpen={sections.tree}
                  onToggle={() => toggleSection('tree')}
                />
              )}

              {/* SOCKET LINKS SECTION */}
              <SocketLinksSection
                gemGroups={gemGroups}
                targetGemGroups={targetGemGroups}
                isOpen={sections.sockets}
                onToggle={() => toggleSection('sockets')}
              />

            </div>
          </div>
        ))}

        {/* ── Reverse Engineer Tab ────────────────────────────────────────── */}
        {activeTab === 'reverse' && (
          <div className="max-w-7xl mx-auto">
            {!reverseAnalyzed ? (
              <section className="bg-slate-900 p-8 rounded-2xl border border-purple-900/30 shadow-2xl max-w-2xl mx-auto space-y-4">
                <div className="space-y-2">
                  <h2 className="text-lg font-black text-white uppercase tracking-tight">Endgame PoB</h2>
                  <p className="text-slate-400 text-sm">
                    Paste a level 95–100 endgame Path of Building export (e.g. from a guide) and we'll
                    reverse-engineer a leveling roadmap: which passive nodes to take at each campaign
                    milestone, which unique items to acquire, and the final gem setup to build toward.
                  </p>
                </div>
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest">PoB String</span>
                    {reversePobString && (
                      <button onClick={() => { setSavingSlot(savingSlot === 'reverse' ? null : 'reverse'); setSaveName(''); }} className="text-[9px] font-black uppercase tracking-tight text-purple-500/70 hover:text-purple-400 transition-colors">
                        {savingSlot === 'reverse' ? 'Cancel' : '+ Save'}
                      </button>
                    )}
                  </div>
                  <textarea
                    className="w-full h-48 p-4 bg-slate-950 text-purple-100 border border-slate-700 rounded-xl focus:ring-2 focus:ring-purple-500 font-mono text-[10px] resize-none"
                    placeholder="Paste endgame PoB string here..."
                    value={reversePobString}
                    onChange={e => setReversePobString(e.target.value)}
                  />
                  {savingSlot === 'reverse' && (
                    <div className="flex gap-2 items-center">
                      <input
                        autoFocus
                        type="text"
                        placeholder="Name (optional)"
                        className="flex-1 px-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-[11px] text-slate-200 focus:outline-none focus:ring-1 focus:ring-purple-500"
                        value={saveName}
                        onChange={e => setSaveName(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter') { save(reversePobString, saveName, 'reverse'); setSavingSlot(null); setSaveName(''); }
                          if (e.key === 'Escape') { setSavingSlot(null); setSaveName(''); }
                        }}
                      />
                      <button onClick={() => { save(reversePobString, saveName, 'reverse'); setSavingSlot(null); setSaveName(''); }} className="px-3 py-1.5 text-[10px] font-black uppercase text-purple-400 bg-purple-900/20 border border-purple-800/30 rounded-lg hover:bg-purple-900/40 transition-colors">Save</button>
                    </div>
                  )}
                </div>
                {reverseError && (
                  <p className="text-red-400 text-sm font-bold bg-red-900/10 border border-red-900/30 rounded-xl px-4 py-3">
                    {reverseError}
                  </p>
                )}
                <button
                  onClick={handleReverseAnalyze}
                  disabled={reverseLoading || !reversePobString}
                  className="w-full py-4 bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white font-black rounded-xl shadow-lg uppercase tracking-widest transition-colors"
                >
                  {reverseLoading ? 'Analyzing...' : 'Generate Leveling Roadmap'}
                </button>
                <SavedPoBPanel
                  mode="reverse"
                  saved={savedReverse}
                  onLoad={str => setReversePobString(str)}
                  onDelete={id => remove(id, 'reverse')}
                  onMoveToTarget={id => move(id, 'reverse', 'target')}
                />
              </section>
            ) : (
              <div className="space-y-6">
                <div className="flex justify-end gap-2">
                  <button
                    onClick={copyShareLink}
                    className="px-4 py-2 text-[10px] font-black uppercase tracking-widest text-purple-400 hover:text-purple-300 bg-purple-900/20 hover:bg-purple-900/30 border border-purple-800/30 rounded-lg transition-colors"
                  >
                    {copied ? '✓ Copied!' : '⬡ Share Link'}
                  </button>
                  <button
                    onClick={handleExportRoadmap}
                    title={reverseTreeOrder === 'pending' || !reverseGemPlan || levellingPob.status === 'building' ? 'Still ranking passives / loading gem sources / writing the levelling PoB: exporting now leaves those out' : 'Download the roadmap as a file you can send to a friend'}
                    className="px-4 py-2 text-[10px] font-black uppercase tracking-widest text-green-400 hover:text-green-300 bg-green-900/20 hover:bg-green-900/30 border border-green-800/30 rounded-lg transition-colors"
                  >
                    ⬇ Export Roadmap{reverseTreeOrder === 'pending' || !reverseGemPlan || levellingPob.status === 'building' ? ' (still loading…)' : ''}
                  </button>
                  <button
                    onClick={() => { setReverseAnalyzed(false); setReverseStages([]); }}
                    className="px-4 py-2 text-[10px] font-black uppercase tracking-widest text-slate-400 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors"
                  >
                    ← Analyze New Build
                  </button>
                </div>
                {reverseArchetype && (
                  <ReverseEngineerPanel
                    className={reverseClassName}
                    ascendancyName={reverseAscendancyName}
                    buildLevel={reverseBuildLevel}
                    archetype={reverseArchetype}
                    items={reverseItems}
                    gemGroups={reverseGemGroups}
                    stages={reverseStages}
                    nodeMap={treeNodeMap}
                    nodeValues={reverseNodeValues}
                    treeOrder={reverseTreeOrder}
                    gemPlan={reverseGemPlan}
                    choices={reverseChoices}
                    levellingPob={levellingPob}
                  >
                    <ProgressCheckSection stages={reverseStages} nodeMap={treeNodeMap} gemPlan={reverseGemPlan} />
                  </ReverseEngineerPanel>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
