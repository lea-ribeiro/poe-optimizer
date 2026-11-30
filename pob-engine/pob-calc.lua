-- Headless Path of Building calculator for poe-optimizer.
--
-- Run with the *installed PoB directory as the working directory* (so PoB finds its own
-- Modules/Classes/Data), passing this engine folder and a job file:
--   cd "%APPDATA%\Path of Building Community"
--   luajit <engineDir>\pob-calc.lua <engineDir> <job.json>
--
-- job.json: { "xml": "<PathOfBuilding ...>", "swaps": [ { "id": "...", "slot": "Boots", "raw": "<item text>" } ] }
-- Prints one line: @@RESULT {"base": {...stats}, "swaps": [{ "id", "stats" | "error" }]}
--
-- Adapted from PoB's own src/HeadlessWrapper.lua (v2.69.0): same SimpleGraphic stubs, but with
-- absolute paths so nothing has to be copied into the user's PoB install.

local engineDir, jobPath = arg[1], arg[2]
-- PoB ships its pure-Lua libraries (xml, dkjson, base64, sha1...) in ./lua and C modules in ./
package.path = "./lua/?.lua;./lua/?/init.lua;" .. package.path
package.cpath = "./?.dll;" .. package.cpath

dofile(engineDir .. "/_SimpleGraphic.def.lua")
function GetVirtualScreenSize() return 1920, 1080 end

__callbackTable__ = {}
function runCallback(name, ...)
	if __callbackTable__[name] then
		return __callbackTable__[name](...)
	elseif __mainObject__ and __mainObject__[name] then
		return __mainObject__[name](__mainObject__, ...)
	end
end

local l_require = require
function require(name)
	if name == "lcurl.safe" then return end -- no network needed
	return l_require(name)
end

dofile("Launch.lua")
__mainObject__.continuousIntegrationMode = false
runCallback("OnInit")
runCallback("OnFrame")
if __mainObject__.promptMsg then
	io.stderr:write("PoB startup failed: " .. tostring(__mainObject__.promptMsg) .. "\n")
	os.exit(2)
end

local dkjson = require "dkjson"
local f = assert(io.open(jobPath, "rb"))
local job = dkjson.decode(f:read("*a"))
f:close()

__mainObject__.main:SetMode("BUILD", false, "poe-optimizer", job.xml)
runCallback("OnFrame")
local build = __mainObject__.main.modes["BUILD"]
runCallback("OnFrame")
local calcFunc = build.calcsTab:GetMiscCalculator()
local baseOutput = calcFunc({})

local STATS = {
	"CombinedDPS", "TotalDPS", "TotalDotDPS", "FullDPS", "TotalEHP", "Life", "EnergyShield", "Mana",
	"Armour", "Evasion", "FireResist", "ColdResist", "LightningResist", "ChaosResist",
	"SpellSuppressionChance", "EffectiveSpellSuppressionChance", "BlockChance", "SpellBlockChance",
	"PhysicalMaximumHitTaken", "Str", "Dex", "Int", "ReqStr", "ReqDex", "ReqInt",
}
local function pick(o)
	local r = {}
	for _, k in ipairs(STATS) do
		if type(o[k]) == "number" then r[k] = o[k] end
	end
	return r
end

-- ── mode "queries": PoB's own "Find best" trade search generator, per slot ─────────────────────
-- job: { mode = "queries", slots = { "Boots", ... }, maxPrice = <chaos>|nil }
-- For each slot PoB tests every mod that can roll there against this build and turns the
-- results into a weighted-sum trade query (same as the Trader tab's "Find best" button).
if job.mode == "queries" then
	-- Same defaults as PoB's trader: Full DPS weight 1, Effective Hit Pool weight 0.5.
	local statWeights = { { stat = "FullDPS", weightMult = 1.0 }, { stat = "TotalEHP", weightMult = 0.5 } }
	local gen = new("TradeQueryGenerator"):TradeQueryGenerator({ itemsTab = build.itemsTab, pbLeague = job.league or "" })
	gen.tradeTypeIndex = 1 -- "securable" = instant buyout
	local out = { base = pick(baseOutput), queries = {} }
	for _, slotName in ipairs(job.slots or {}) do
		local ok, res = pcall(function()
			local slot = build.itemsTab.slots[slotName]
			if not slot then error("unknown slot " .. tostring(slotName)) end
			local generated
			gen.requesterContext = {}
			gen.requesterCallback = function(_, queryTable, errMsg)
				-- Also return PoB's per-mod scores (sorted best first by FinishQuery): weighted-sum
				-- searches need a logged-in trade account, so the app builds simpler searches from these.
				local mods = {}
				for i, m in ipairs(gen.modWeights or {}) do
					if i > 40 then break end
					table.insert(mods, { id = m.tradeModId, weight = m.weight, meanStatDiff = m.meanStatDiff, invert = m.invert })
				end
				generated = { query = queryTable, mods = mods, error = errMsg }
			end
			gen:StartQuery(slot, {
				statWeights = statWeights,
				includeCorrupted = false,
				includeMirrored = false,
				maxPrice = job.maxPrice,
			})
			-- StartQuery returns early (no coroutine) for slots it can't search
			if not gen.calcContext.co and not generated then error("slot not supported for trade search") end
			local guard = 0
			while gen.calcContext.co and guard < 1000000 do gen:OnFrame(); guard = guard + 1 end
			if not generated then error("query generation did not finish") end
			if generated.error then error(generated.error) end
			return generated
		end)
		table.insert(out.queries, ok and { slot = slotName, query = res.query, mods = res.mods } or { slot = slotName, error = tostring(res) })
	end
	io.write("@@RESULT " .. dkjson.encode(out) .. "\n")
	os.exit(0)
end

-- ── mode "nodepower": what each allocated passive is worth to the finished build ─────────────
-- job: { mode = "nodepower", nodes = { "<nodeId>", ... } }
-- For each node, the build's stats with just that node's own stats removed (PoB's override
-- ignores tree connectivity here, so a travel node is valued by its own stats only).
if job.mode == "nodepower" then
	local out = { base = pick(baseOutput), nodes = {} }
	for _, id in ipairs(job.nodes or {}) do
		local node = build.spec.nodes[tonumber(id)]
		if node then
			local ok, res = pcall(function() return pick(calcFunc({ removeNodes = { [node] = true } })) end)
			table.insert(out.nodes, ok and { id = id, stats = res } or { id = id, error = tostring(res) })
		end
	end
	io.write("@@RESULT " .. dkjson.encode(out) .. "\n")
	os.exit(0)
end

-- ── mode "levelling": a levelling version of the build, one loadout per roadmap stage ────────
-- job: { mode = "levelling", mainSkill = "<name>", stages = { {
--   title, level (character level at the end of the stage), links (max gems per group),
--   keepQuality, final (true = the build's own tree + gems, unchanged),
--   nodes = { "<id>", ... } (passives allocated by the end of the stage),
--   main = { "<gem>", ... } (the main link group at this stage, skill first),
--   gems = { ["<gem key>"] = "<gem to run>" } (every other gem: itself or a stand-in; missing = not yet),
--   extra = { label, gems = { ... } } | nil (e.g. the levelling skill before the main one is usable),
-- }, ... } }
-- Returns { xml (the new build), stages = { { title, url, points, missing = {names PoB didn't know}, stats } } }.
-- Each stage gets a passive tree and a skill set with the same title, which PoB shows as a loadout.
if job.mode == "levelling" then
	local tt, st = build.treeTab, build.skillsTab
	local orig = build.spec
	local origSet = st.skillSets[st.activeSkillSetId]
	local function norm(n) return ((n or ""):lower():gsub(" support$", "")) end
	local function gemName(g) return g.gemData and g.gemData.name or g.nameSpec end
	local function isActive(g) return g.gemData and not g.gemData.grantedEffect.support end

	-- The main link group: the build's main group if it holds the main skill, else any that does.
	local function holdsMain(group)
		for _, g in ipairs(group.gemList) do if norm(gemName(g)) == norm(job.mainSkill) then return true end end
	end
	local mainIdx = build.mainSocketGroup
	if not (origSet.socketGroupList[mainIdx] and holdsMain(origSet.socketGroupList[mainIdx])) then
		mainIdx = nil
		for i, group in ipairs(origSet.socketGroupList) do if holdsMain(group) then mainIdx = i break end end
	end
	-- PoB keeps one main-group index for every skill set, so the main group goes first in each of them.
	if mainIdx and mainIdx ~= 1 then
		table.insert(origSet.socketGroupList, 1, table.remove(origSet.socketGroupList, mainIdx))
	end
	local origGroups = origSet.socketGroupList
	-- Gems the build itself has that this PoB version doesn't know (removed/renamed): not our problem to report.
	local alreadyBroken = {}
	for _, group in ipairs(origGroups) do
		for _, g in ipairs(group.gemList) do if not g.gemData and not g.grantedEffect then alreadyBroken[norm(g.nameSpec)] = true end end
	end

	-- Highest gem level usable at this character level (PoB's own "match character level" rule).
	local function levelFor(gemData, charLevel, cap)
		local ge = gemData.grantedEffect
		local maxLevel = gemData.naturalMaxLevel or #ge.levels
		if not ge.levels[maxLevel] then maxLevel = #ge.levels end
		if cap then maxLevel = math.min(maxLevel, cap) end
		for l = maxLevel, 1, -1 do
			if ge.levels[l] and (ge.levels[l].levelRequirement or 1) <= charLevel then return l end
		end
		return 1
	end
	local GEM_FIELDS = { "enabled", "enableGlobal1", "enableGlobal2", "count", "skillPart", "skillPartCalcs",
		"skillStageCount", "skillStageCountCalcs", "skillMineCount", "skillMineCountCalcs", "skillMinion",
		"skillMinionCalcs", "skillMinionItemSet", "skillMinionItemSetCalcs", "skillMinionSkill", "skillMinionSkillCalcs" }
	local function newGem(name, template)
		local g = { nameSpec = name, enabled = true, enableGlobal1 = true, enableGlobal2 = false, count = 1, level = 20, quality = 0 }
		if template then
			for _, k in ipairs(GEM_FIELDS) do g[k] = template[k] end
			g.level, g.quality = template.level, template.quality
			if norm(gemName(template)) == norm(name) then g.gemId, g.skillId = template.gemId, template.skillId end
		end
		return g
	end
	local function newGroup(template, label)
		return {
			enabled = template == nil or template.enabled, includeInFullDPS = template and template.includeInFullDPS,
			groupCount = template and template.groupCount, label = label or (template and template.label),
			slot = template and template.slot, source = template and template.source,
			mainActiveSkill = 1, mainActiveSkillCalcs = 1, gemList = {},
		}
	end
	-- Resolve names, then set levels/quality for the stage (an endgame 21/20 gem is a level-N/0 gem here).
	local function finishGroup(group, stage, missing)
		st:ProcessSocketGroup(group)
		for _, g in ipairs(group.gemList) do
			if g.gemData then
				g.level = levelFor(g.gemData, stage.level, g.level)
				if not stage.keepQuality then g.quality = 0 end
			elseif not g.grantedEffect and not alreadyBroken[norm(g.nameSpec)] then
				table.insert(missing, g.nameSpec)
			end
		end
		st:ProcessSocketGroup(group)
	end
	local function capLinks(gemList, links)
		local out, supports = {}, 0
		for _, g in ipairs(gemList) do
			local active = g.gemData and not g.gemData.grantedEffect.support
			if active or supports < links - 1 then
				table.insert(out, g)
				if not active then supports = supports + 1 end
			end
		end
		return out
	end

	-- ── Gear per stage ──
	-- Campaign stages (stage.gear set): the build's levelling uniques plus plain weapon bases of the
	-- build's weapon types, for the stage's level. Later stages: the finished build's gear.
	local its, cfg = build.itemsTab, build.configTab
	local origItemSet = its.activeItemSet
	local function uniqueRaw(name)
		for _, list in pairs(data.uniques or {}) do
			for _, raw in pairs(list) do
				if type(raw) == "string" and raw:match("^([^\r\n]+)") == name then return raw end
			end
		end
	end
	-- Best plain base of the same weapon type the build uses in that slot, usable at this level.
	local function plainBase(slotName, level)
		local cur = origItemSet[slotName] and its.items[origItemSet[slotName].selItemId]
		if not cur or not cur.base or not cur.base.weapon and cur.base.type ~= "Shield" and cur.base.type ~= "Quiver" then return nil end
		local best, bestScore
		for name, base in pairs(data.itemBases) do
			if base.type == cur.base.type and base.subType == cur.base.subType and not base.hidden
				and ((base.req and base.req.level) or 1) <= level then
				local w = base.weapon
				local score = ((base.req and base.req.level) or 1) * 1000 + (w and ((w.PhysicalMin or 0) + (w.PhysicalMax or 0)) * (w.AttackRateBase or 1) or 0)
				if not bestScore or score > bestScore then best, bestScore = name, score end
			end
		end
		return best and ("Rarity: NORMAL\n" .. best)
	end
	local function equip(itemSet, slotName, raw, rarity)
		local item = new("Item"):Item(raw, rarity)
		if not item.base then return false end
		its:AddItem(item, true)
		itemSet[slotName] = { selItemId = item.id }
		return true
	end
	local function stageItemSet(stage, title)
		local itemSet = its:NewItemSet()
		itemSet.title = title
		if stage.gear then
			local used = {}
			for slotName, name in pairs(stage.gear.uniques or {}) do
				local raw = uniqueRaw(name)
				if raw and equip(itemSet, slotName, raw, "UNIQUE") then used[slotName] = true end
			end
			for _, slotName in ipairs({ "Weapon 1", "Weapon 2" }) do
				-- A one-handed levelling unique in Weapon 1 still leaves room for the build's off-hand.
				if not used[slotName] then
					local raw = plainBase(slotName, stage.level)
					if raw then equip(itemSet, slotName, raw, "NORMAL") end
				end
			end
		else
			for slotName, v in pairs(origItemSet) do
				if type(v) == "table" and v.selItemId then itemSet[slotName] = copyTable(v) end
			end
			itemSet.useSecondWeaponSet = origItemSet.useSecondWeaponSet
		end
		return itemSet
	end

	local specs, sets, itemSets, report = {}, {}, {}, {}
	for _, stage in ipairs(job.stages or {}) do
		local missing = {}
		local spec, set
		if stage.final then
			spec, set = orig, origSet
		else
			spec = new("PassiveSpec"):PassiveSpec(build, orig.treeVersion)
			local hashList, wanted = {}, {}
			for _, id in ipairs(stage.nodes or {}) do
				local n = tonumber(id)
				if n then table.insert(hashList, n); wanted[n] = true end
			end
			local masteries, overrides = {}, {}
			for id, effect in pairs(orig.masterySelections or {}) do if wanted[id] then masteries[id] = effect end end
			for id, ov in pairs(orig.hashOverrides or {}) do if wanted[id] then overrides[id] = copyTable(ov) end end
			spec:ImportFromNodeList(nil, orig.curClassId, orig.curAscendClassId, orig.curSecondaryAscendClassId,
				hashList, overrides, masteries, orig.treeVersion)
			-- Jewels are endgame gear too: campaign stages leave the sockets empty.
			if not stage.gear then
				for nodeId, itemId in pairs(orig.jewels or {}) do if wanted[nodeId] then spec.jewels[nodeId] = itemId end end
			end

			set = st:NewSkillSet()
			for gi, group in ipairs(origGroups) do
				local g2 = newGroup(group)
				if group.source then
					-- Skill granted by an item: comes with the item, keep it as it is.
					for _, gem in ipairs(group.gemList) do table.insert(g2.gemList, newGem(gemName(gem), gem)) end
				elseif gi == 1 and mainIdx then
					local byName = {}
					for _, gem in ipairs(group.gemList) do byName[norm(gemName(gem))] = gem end
					for _, name in ipairs(stage.main or {}) do table.insert(g2.gemList, newGem(name, byName[norm(name)])) end
				else
					for _, gem in ipairs(group.gemList) do
						local use = stage.gems and stage.gems[norm(gemName(gem))]
						if use then table.insert(g2.gemList, newGem(use, gem)) end
					end
				end
				finishGroup(g2, stage, missing)
				if not group.source then g2.gemList = capLinks(g2.gemList, stage.links or 6) end
				local hasActive = group.source ~= nil
				for _, gem in ipairs(g2.gemList) do if isActive(gem) then hasActive = true end end
				if hasActive and #g2.gemList > 0 then
					-- The main group lists its skill first; other groups keep their pick if it still exists.
					g2.mainActiveSkill = (gi == 1 and mainIdx) and 1 or math.min(group.mainActiveSkill or 1, math.max(1, #g2.gemList))
					table.insert(set.socketGroupList, g2)
				end
			end
			if stage.extra and stage.extra.gems and #stage.extra.gems > 0 then
				local g2 = newGroup(nil, stage.extra.label)
				for _, name in ipairs(stage.extra.gems) do table.insert(g2.gemList, newGem(name)) end
				finishGroup(g2, stage, missing)
				table.insert(set.socketGroupList, math.min(2, #set.socketGroupList + 1), g2)
			end
		end
		spec.title, set.title = stage.title, stage.title
		local itemSet = stage.final and origItemSet or stageItemSet(stage, stage.title)
		itemSet.title = stage.title
		table.insert(specs, spec)
		table.insert(sets, set)
		table.insert(itemSets, itemSet)
		table.insert(report, { title = stage.title, missing = missing })
	end

	-- Only the stage trees and skill sets remain (the build's other trees/sets aren't part of the plan).
	tt.specList = specs
	st.skillSets, st.skillSetOrderList = {}, {}
	for _, set in ipairs(sets) do
		st.skillSets[set.id] = set
		table.insert(st.skillSetOrderList, set.id)
	end
	build.mainSocketGroup = 1
	-- One item set per stage (same titles) and one config set, so PoB pairs them up as loadouts.
	its.itemSets, its.itemSetOrderList = {}, {}
	for _, itemSet in ipairs(itemSets) do
		its.itemSets[itemSet.id] = itemSet
		table.insert(its.itemSetOrderList, itemSet.id)
	end
	cfg.configSetOrderList = { cfg.activeConfigSetId }
	local finalLevel = build.characterLevel

	-- Load every stage the way PoB would and record what it makes of it.
	for i, set in ipairs(sets) do
		tt:SetActiveSpec(i)
		st:SetActiveSkillSet(set.id)
		its:SetActiveItemSet(itemSets[i].id)
		-- Stats at the end of the stage: its character level, gear and gem levels.
		build.characterLevel = job.stages[i].level or finalLevel
		build.buildFlag = true
		runCallback("OnFrame")
		local r = report[i]
		r.level = build.characterLevel
		r.points = select(1, tt.specList[i]:CountAllocNodes())
		r.url = tt.specList[i]:EncodeURL("https://www.pathofexile.com/passive-skill-tree/")
		local ok, res = pcall(function() return pick(build.calcsTab:GetMiscCalculator()({})) end)
		r.stats = ok and res or nil
		local main = st.socketGroupList[1]
		r.mainGems = {}
		for _, g in ipairs(main and main.gemList or {}) do table.insert(r.mainGems, gemName(g) .. " " .. tostring(g.level) .. "/" .. tostring(g.quality)) end
	end
	tt:SetActiveSpec(1)
	st:SetActiveSkillSet(sets[1].id)
	its:SetActiveItemSet(itemSets[1].id)
	build.characterLevel = finalLevel
	build.buildFlag = true
	runCallback("OnFrame")
	io.write("@@RESULT " .. dkjson.encode({ xml = build:SaveDB("code"), stages = report }) .. "\n")
	os.exit(0)
end

-- ── mode "advice": tree, anoint and support-gem advice for one build ─────────────────────────
-- job: { mode = "advice", maxDepth = 8, maxSteps = 8, maxLoss = 5, focus = { "<nodeId>", ... } | nil }
-- Also returns anoints (best amulet anoint, tested with the anointed amulet) and gems (what each
-- support in the main link adds, and better supports). Tree parts use PoB's own paths from the
-- current tree (node.path) and refund sets (node.depends):
--   adds       - unallocated nodes within maxDepth points, valued with their whole path
--   masteries  - unallocated reachable mastery effects, and switches for allocated masteries
--   removals   - small allocated branches (<= 8 points) and what the build loses without them
--   plan       - greedy respec: spend free points, then refund the cheapest branches, to buy the best
--                paths; every step is verified with one combined PoB calculation
-- focus: node ids (e.g. a target build's nodes) that are always valued, however far away.
-- Power = % CombinedDPS + % TotalEHP, the same score the app uses for items.
if job.mode == "advice" then
	local t0 = os.clock()
	local spec = build.spec
	local env = build.calcsTab.mainEnv
	local granted = env and env.grantedPassives or {}
	local maxDepth = job.maxDepth or 8
	-- No plan step may cost more than this % of DPS or of EHP (power alone would happily trade one for the other).
	local maxLoss = job.maxLoss or 5
	local focus = {}
	for _, id in ipairs(job.focus or {}) do if tonumber(id) then focus[tonumber(id)] = true end end
	local function pct(a, b) return (b and b > 0) and ((a or 0) - b) / b * 100 or 0 end
	local function powerVs(o, ref) return pct(o.CombinedDPS, ref.CombinedDPS) + pct(o.TotalEHP, ref.TotalEHP) end
	local function power(o) return powerVs(o, baseOutput) end
	-- A change that uncaps a resistance or breaks an attribute requirement the build meets is no advice.
	local function breaks(o)
		for _, el in ipairs({ "Fire", "Cold", "Lightning" }) do
			local b, s = baseOutput[el .. "Resist"], o[el .. "Resist"]
			if b and s and s < b and s < 75 then return true end
		end
		for _, a in ipairs({ "Str", "Dex", "Int" }) do
			if (baseOutput[a] or 0) >= (baseOutput["Req" .. a] or 0) and (o[a] or 0) < (o["Req" .. a] or 0) then return true end
		end
	end
	local function ids(list)
		local r = {}
		for _, n in ipairs(list) do table.insert(r, tostring(n.id)) end
		return r
	end
	local function label(n) return n.dn or n.name or tostring(n.id) end
	local function usable(n)
		return n.modKey ~= "" and not granted[n.id] and not n.ascendancyName
			and n.type ~= "ClassStart" and n.type ~= "AscendClassStart"
	end

	-- Passive points: PoB's own budget (level - 1 + 23 quest points + bandit/other extras).
	local used = spec:CountAllocNodes()
	local extra = build.calcsTab.mainOutput and build.calcsTab.mainOutput.ExtraPoints or 0
	local available = (build.characterLevel or 1) - 1 + 23 + extra
	local free = math.max(0, available - used)

	-- ── Adds ──
	local single, adds = {}, {}
	for id, n in pairs(spec.nodes) do
		local reach = n.path and n.pathDist and n.pathDist < 1000 and (n.pathDist <= maxDepth or focus[id])
		if not n.alloc and reach and usable(n) and n.type ~= "Mastery" and n.type ~= "Socket" then
			local pathOk = true
			for _, p in ipairs(n.path) do
				if p.ascendancyName or p.type == "Mastery" or granted[p.id] then pathOk = false end
			end
			if pathOk then
				if not single[n.modKey] then single[n.modKey] = power(calcFunc({ addNodes = { [n] = true } })) end
				-- Only nodes that are worth something themselves get a whole-path calculation.
				if single[n.modKey] > 0.05 or focus[id] then
					local set = {}
					for _, p in ipairs(n.path) do set[p] = true end
					local out = #n.path > 1 and calcFunc({ addNodes = set }) or calcFunc({ addNodes = { [n] = true } })
					local path = {}
					for i = #n.path, 1, -1 do table.insert(path, n.path[i]) end -- anchor side first
					table.insert(adds, { node = n, path = path, cost = #path, power = power(out), stats = pick(out), focus = focus[id] })
				end
			end
		end
	end
	table.sort(adds, function(a, b) return a.power / a.cost > b.power / b.cost end)

	-- ── Masteries ──
	local function effectNode(node, effect)
		local e = { id = node.id, type = node.type, name = node.name, sd = {} }
		for i, sd in ipairs(effect.sd or {}) do e.sd[i] = sd end
		spec.tree:ProcessStats(e)
		return e
	end
	local function assignable(node, effectId)
		for nodeId, eff in pairs(spec.masterySelections or {}) do
			if eff == effectId and nodeId ~= node.id then return false end
		end
		return true
	end
	local masteries = {}
	for id, n in pairs(spec.nodes) do
		if n.type == "Mastery" and n.masteryEffects and usable(n) then
			local current = n.alloc and spec.masterySelections and spec.masterySelections[id]
			local reach = n.alloc or (n.path and n.pathDist and n.pathDist <= math.min(maxDepth, 3))
			if reach then
				for _, me in ipairs(n.masteryEffects) do
					local effect = spec.tree.masteryEffects[me.effect]
					if effect and me.effect ~= current and assignable(n, me.effect) then
						local en = effectNode(n, effect)
						if en.modKey ~= "" then
							local override
							if n.alloc then
								override = { removeNodes = { [n] = true }, addNodes = { [en] = true } }
							else
								local set = { [en] = true }
								for _, p in ipairs(n.path) do if p ~= n then set[p] = true end end
								override = { addNodes = set }
							end
							local ok, out = pcall(calcFunc, override)
							if ok then
								local entry = { id = tostring(id), name = label(n), effect = table.concat(effect.sd or {}, " / "),
									cost = n.alloc and 0 or #n.path, power = power(out), stats = pick(out) }
								if current then
									local cur = spec.tree.masteryEffects[current]
									entry.from = cur and table.concat(cur.sd or {}, " / ") or nil
								end
								if entry.power > 0.3 and not breaks(out) then table.insert(masteries, entry) end
							end
						end
					end
				end
			end
		end
	end

	-- ── Removals: allocated branches PoB would refund together (the node + what hangs off it) ──
	local removals, seen = {}, {}
	for _, n in pairs(spec.allocNodes) do
		if usable(n) and n.depends and #n.depends <= 8 then
			local set, list, ok = {}, {}, true
			for _, d in ipairs(n.depends) do
				if d.ascendancyName or d.type == "ClassStart" or granted[d.id] then ok = false end
				-- Never suggest dropping a socketed jewel.
				if d.type == "Socket" and spec.jewels and (spec.jewels[d.id] or 0) ~= 0 then ok = false end
				set[d] = true
				table.insert(list, d)
			end
			local key = table.concat((function() local k = ids(list); table.sort(k); return k end)(), ",")
			if ok and not seen[key] then
				seen[key] = true
				local out = calcFunc({ removeNodes = set })
				local loss = -power(out)
				-- PoB measuring nothing usually means utility it can't model (instant warcries, flask
				-- uptime, movement...): listed for the player to judge, never refunded by the plan.
				-- tooBig: on its own already over the plan's loss limit, so it could never fund a step.
				local tooBig = pct(out.CombinedDPS, baseOutput.CombinedDPS) < -maxLoss or pct(out.TotalEHP, baseOutput.TotalEHP) < -maxLoss
				table.insert(removals, { node = n, set = set, list = list, refund = #list, loss = loss, stats = pick(out),
					breaks = breaks(out), noValue = loss < 0.05, tooBig = tooBig })
			end
		end
	end
	table.sort(removals, function(a, b) return a.loss / a.refund < b.loss / b.refund end)

	-- ── Plan: greedy respec, every step checked with the whole plan applied ──
	local planAdd, planRemove, planPaths = {}, {}, {}
	local steps, planPower, planStats = {}, 0, nil
	local planOut = baseOutput -- full output of the plan so far: each step is measured against it
	local usedRemoval = {}
	local function anchored(path, removeSet, addSet)
		local last = path[1]
		for _, l in ipairs(last.linked) do
			if (l.alloc and not removeSet[l]) or addSet[l] then return true end
		end
		return false
	end
	-- One candidate path on top of the plan so far, funded by free points first and then by the
	-- branches that cost least per point. Returns the whole plan's result, or nil if it can't be
	-- funded or would leave a planned path disconnected.
	local function try(c, budget)
		local newNodes = {}
		for _, p in ipairs(c.path) do if not planAdd[p] then table.insert(newNodes, p) end end
		if #newNodes == 0 then return nil end
		local need, picked, refund = #newNodes - free, {}, 0
		local taken = {}
		for k in pairs(planRemove) do taken[k] = true end
		for ri, r in ipairs(removals) do
			if need - refund <= 0 then break end
			if not usedRemoval[ri] and not r.breaks and not r.noValue and not r.tooBig and r.loss / r.refund < budget then
				local clash = false
				for d in pairs(r.set) do if taken[d] then clash = true end end
				if not clash then
					table.insert(picked, ri)
					refund = refund + r.refund
					for d in pairs(r.set) do taken[d] = true end
				end
			end
		end
		if need - refund > 0 then return nil end
		local addSet, removeSet = {}, {}
		for k in pairs(planAdd) do addSet[k] = true end
		for _, p in ipairs(newNodes) do addSet[p] = true end
		for k in pairs(planRemove) do removeSet[k] = true end
		for _, ri in ipairs(picked) do for d in pairs(removals[ri].set) do removeSet[d] = true end end
		if not anchored(c.path, removeSet, {}) then return nil end
		for _, p in ipairs(planPaths) do if not anchored(p, removeSet, {}) then return nil end end
		local out = calcFunc({ addNodes = addSet, removeNodes = removeSet })
		return { out = out, p = power(out), addSet = addSet, removeSet = removeSet, picked = picked, refund = refund, newNodes = newNodes }
	end

	-- Lazy greedy: candidates start at their stand-alone value per point; the best one is re-measured
	-- on top of the plan so far, and taken only if it is still the best after that. So the plan never
	-- pays twice for a bonus it already has (any one Rage node turns Rage on).
	local pool = {}
	for _, c in ipairs(adds) do
		if c.power > 0.3 then table.insert(pool, { c = c, est = c.power / c.cost, fresh = false }) end
	end
	local evals = 0
	while #steps < (job.maxSteps or 8) and #pool > 0 and evals < 200 do
		table.sort(pool, function(a, b) return a.est > b.est end)
		local top = pool[1]
		if top.est <= 0.1 then break end
		if not top.fresh then
			evals = evals + 1
			local r = try(top.c, top.est)
			top.result, top.fresh = r, true
			top.est = r and powerVs(r.out, planOut) / #r.newNodes or -1
		else
			table.remove(pool, 1)
			local r = top.result
			-- No step may cost more than maxLoss % of DPS or EHP, and neither may the plan as a whole.
			local function within(stat)
				return pct(r.out[stat], planOut[stat]) >= -maxLoss and pct(r.out[stat], baseOutput[stat]) >= -maxLoss
			end
			if powerVs(r.out, planOut) > 0.5 and within("CombinedDPS") and within("TotalEHP") and not breaks(r.out) then
				planOut = r.out
				planAdd, planRemove = r.addSet, r.removeSet
				table.insert(planPaths, top.c.path)
				local removed = {}
				for _, ri in ipairs(r.picked) do
					usedRemoval[ri] = true
					local rm = removals[ri]
					table.insert(removed, { id = tostring(rm.node.id), name = label(rm.node), nodes = ids(rm.list), refund = rm.refund })
				end
				free = free + r.refund - #r.newNodes
				table.insert(steps, { id = tostring(top.c.node.id), name = label(top.c.node), type = top.c.node.type, nodes = ids(r.newNodes),
					cost = #r.newNodes, remove = removed, powerAfter = r.p, stats = pick(r.out) })
				planPower, planStats = r.p, pick(r.out)
				for _, x in ipairs(pool) do x.fresh = false end
			end
		end
	end

	-- The planned tree as an official tree link (also imports into PoB).
	local planUrl
	if #steps > 0 then
		local ok, url = pcall(function()
			local hashList, masteries = {}, {}
			for id, n in pairs(spec.allocNodes) do
				if not planRemove[n] and n.type ~= "ClassStart" and n.type ~= "AscendClassStart" then table.insert(hashList, id) end
			end
			for n in pairs(planAdd) do table.insert(hashList, n.id) end
			for id, eff in pairs(spec.masterySelections or {}) do
				if spec.nodes[id] and not planRemove[spec.nodes[id]] then masteries[id] = eff end
			end
			local s2 = new("PassiveSpec"):PassiveSpec(build, spec.treeVersion)
			s2:ImportFromNodeList(nil, spec.curClassId, spec.curAscendClassId, spec.curSecondaryAscendClassId,
				hashList, copyTable(spec.hashOverrides or {}), masteries, spec.treeVersion)
			return s2:EncodeURL("https://www.pathofexile.com/passive-skill-tree/")
		end)
		if ok then planUrl = url end
	end

	local out = { base = pick(baseOutput), points = { used = used, available = available, free = math.max(0, available - used) },
		adds = {}, masteries = {}, removals = {}, plan = { steps = steps, stats = planStats, url = planUrl } }
	-- Several copies of the same node often give the same gain (any one "Rage on Hit" grants Rage):
	-- list each name/gain once, at its best value per point (the lists are sorted that way).
	-- They are measured on top of the plan ("what next"), so a bonus the plan already gets (any
	-- Rage node turns Rage on) doesn't show up again. out.afterPlan = the stats they compare to.
	local shown = {}
	local planBase = planStats and calcFunc({ addNodes = planAdd, removeNodes = planRemove }) or baseOutput
	out.afterPlan = pick(planBase)
	-- Anoints and gems are measured on top of the plan as well, so nothing is counted twice.
	local function onPlan(o) if planStats then o.addNodes, o.removeNodes = planAdd, planRemove end return o end
	local function gain(o) return powerVs(o, planBase) end
	local nextList = {}
	for i, c in ipairs(adds) do
		if i > 80 then break end
		local newNodes = {}
		for _, p in ipairs(c.path) do if not planAdd[p] then table.insert(newNodes, p) end end
		if #newNodes > 0 and c.power > 0.05 and anchored(c.path, planRemove, planAdd) then
			local addSet = {}
			for k in pairs(planAdd) do addSet[k] = true end
			for _, p in ipairs(newNodes) do addSet[p] = true end
			local o = planStats and calcFunc({ addNodes = addSet, removeNodes = planRemove }) or calcFunc({ addNodes = addSet })
			local gain = powerVs(o, planBase)
			if gain > 0.05 then table.insert(nextList, { c = c, cost = #newNodes, gain = gain, stats = pick(o) }) end
		end
	end
	table.sort(nextList, function(a, b) return a.gain / a.cost > b.gain / b.cost end)
	for _, x in ipairs(nextList) do
		local key = label(x.c.node) .. "|" .. string.format("%.1f", x.gain)
		if #out.adds < 25 and not shown[key] then
			shown[key] = true
			table.insert(out.adds, { id = tostring(x.c.node.id), name = label(x.c.node), type = x.c.node.type, cost = x.cost,
				path = ids(x.c.path), stats = x.stats })
		end
	end
	-- Focus nodes (a target build's): each measured on its own against the build as it is now.
	out.focus = {}
	for _, c in ipairs(adds) do
		if c.focus then
			table.insert(out.focus, { id = tostring(c.node.id), name = label(c.node), type = c.node.type, cost = c.cost,
				path = ids(c.path), stats = c.stats })
		end
	end
	table.sort(masteries, function(a, b)
		if a.power ~= b.power then return a.power > b.power end
		return a.cost < b.cost
	end)
	for _, m in ipairs(masteries) do
		if #out.masteries < 15 and not shown["m|" .. m.effect] then
			shown["m|" .. m.effect] = true
			m.power = nil
			table.insert(out.masteries, m)
		end
	end
	-- The weakest points that do something, and (separately) the ones PoB sees no value in.
	local nValued, nNone = 0, 0
	for _, r in ipairs(removals) do
		local keep = (r.noValue and nNone < 15) or (not r.noValue and nValued < 15)
		if keep then
			if r.noValue then nNone = nNone + 1 else nValued = nValued + 1 end
			table.insert(out.removals, { id = tostring(r.node.id), name = label(r.node), type = r.node.type, refund = r.refund,
				nodes = ids(r.list), stats = r.stats, noValue = r.noValue or nil })
		end
	end
	local tTree = os.clock() - t0

	-- ── Anoints: the best notable to anoint on the amulet, verified with the anointed amulet ──
	-- Candidates (notables with an oil recipe) are ranked by their stand-alone value first, then the
	-- top ones are tested for real: the amulet with that anoint instead of its current one.
	out.anoints = { options = {}, current = {} }
	local its = build.itemsTab
	local amuletSlot = its.slots["Amulet"]
	local amulet = amuletSlot and its.items[amuletSlot.selItemId]
	if not amulet or not amulet.base then
		out.anoints.unavailable = "no amulet equipped"
	elseif amulet.base.cannotBeAnointed or amulet.base.subType == "Talisman" or not (amulet.canBeAnointed or amulet.base.type == "Amulet") then
		out.anoints.unavailable = "this amulet can't be anointed"
	else
		local currentSet = {}
		for _, ml in ipairs(amulet.enchantModLines or {}) do
			local name = ml.line:match("^Allocates (.+)$")
			if name then table.insert(out.anoints.current, name); currentSet[name] = true end
		end
		-- PoB's own anoint button: copy the amulet, replace its first enchantment with the anoint.
		local function anointed(node)
			local item = new("Item"):Item(amulet:BuildRaw())
			if #item.enchantModLines >= 1 then table.remove(item.enchantModLines, 1) end
			if node then table.insert(item.enchantModLines, 1, { crafted = true, line = "Allocates " .. node.dn }) end
			item:BuildAndParseRaw()
			return item
		end
		if #out.anoints.current > 0 then
			-- The build without its current anoint, so the UI can say what that anoint is worth.
			local ok, o = pcall(calcFunc, onPlan({ repSlotName = "Amulet", repItem = anointed(nil) }))
			if ok then out.anoints.withoutStats = pick(o) end
		end
		local cands = {}
		for _, n in pairs(spec.nodes) do
			if n.recipe and #n.recipe > 0 and not n.alloc and not currentSet[n.dn] and n.modKey ~= "" and not granted[n.id] then
				if single[n.modKey] == nil then single[n.modKey] = power(calcFunc({ addNodes = { [n] = true } })) end
				if single[n.modKey] > 0.3 then table.insert(cands, { node = n, est = single[n.modKey] }) end
			end
		end
		table.sort(cands, function(a, b) return a.est > b.est end)
		local opts = {}
		for i = 1, math.min(20, #cands) do
			local n = cands[i].node
			local ok, o = pcall(calcFunc, onPlan({ repSlotName = "Amulet", repItem = anointed(n) }))
			if ok and gain(o) > 0.3 and not breaks(o) then
				table.insert(opts, { id = tostring(n.id), name = n.dn, oils = n.recipe, stats = pick(o), p = gain(o) })
			end
		end
		table.sort(opts, function(a, b) return a.p > b.p end)
		for i = 1, math.min(8, #opts) do opts[i].p = nil; table.insert(out.anoints.options, opts[i]) end
	end
	local tAnoint = os.clock() - t0 - tTree

	-- ── Support gems in the main skill's link group ──
	-- PoB's own gem dropdown trick: put another gem in a slot, recalculate, put the old one back.
	-- Each candidate first replaces the weakest support; the best few are then tried in every slot.
	out.gems = { supports = {}, swaps = {} }
	local st = build.skillsTab
	local group = st.socketGroupList[build.mainSocketGroup]
	if group and not group.source and group.displaySkillList and group.displaySkillList[1] then
		local first = group.displaySkillList[group.mainActiveSkill or 1] or group.displaySkillList[1]
		out.gems.skill = first.activeEffect and first.activeEffect.grantedEffect and first.activeEffect.grantedEffect.name
		out.gems.group = group.label ~= "" and group.label or nil
		local inGroup, slots = {}, {}
		for i, g in ipairs(group.gemList) do
			if g.gemData then
				inGroup[g.gemData.grantedEffect.id] = i
				if g.gemData.grantedEffect.support and g.enabled ~= false then table.insert(slots, i) end
			end
		end
		local function withGem(i, gemData)
			local g = group.gemList[i]
			local saved = { g.gemData, g.level, g.enabled, g.displayEffect }
			if gemData then
				g.gemData, g.level, g.displayEffect = gemData, st:ProcessGemLevel(gemData), nil
			else
				g.enabled = false
			end
			local ok, o = pcall(calcFunc, onPlan({}))
			g.gemData, g.level, g.enabled, g.displayEffect = saved[1], saved[2], saved[3], saved[4]
			return ok and o or nil
		end
		-- What each support currently adds (the build with that gem switched off).
		local weakest, weakestPower
		for _, i in ipairs(slots) do
			local g = group.gemList[i]
			local o = withGem(i, nil)
			if o then
				table.insert(out.gems.supports, { name = g.gemData.name, level = g.level, quality = g.quality, stats = pick(o) })
				local loss = -gain(o)
				if not weakestPower or loss < weakestPower then weakest, weakestPower = i, loss end
			end
		end
		if weakest then
			local function supportsSkill(gd)
				for _, skill in ipairs(group.displaySkillList) do
					if calcLib.canGrantedEffectSupportActiveSkill(gd.grantedEffect, skill) then return true end
				end
			end
			local tried, seenName = {}, {}
			for _, gd in pairs(data.gems) do
				local ge = gd.grantedEffect
				if ge and ge.support and not ge.hideFromGemList and not ge.imbuedOnly and not ge.legacy
					and not inGroup[ge.id] and not seenName[gd.name] and supportsSkill(gd) then
					seenName[gd.name] = true
					-- An Awakened version of a gem you have replaces that gem; skip a normal version of an Awakened one you have.
					local target = ge.plusVersionOf and inGroup[ge.plusVersionOf] or nil
					local hasPlus = false
					for id in pairs(inGroup) do
						local other = data.skills[id]
						if other and other.plusVersionOf == ge.id then hasPlus = true end
					end
					if not hasPlus then
						local slot = target or weakest
						local o = withGem(slot, gd)
						if o then table.insert(tried, { gd = gd, slot = slot, fixed = target ~= nil, o = o, p = gain(o) }) end
					end
				end
			end
			table.sort(tried, function(a, b) return a.p > b.p end)
			for k = 1, math.min(6, #tried) do
				local t = tried[k]
				if not t.fixed then
					for _, i in ipairs(slots) do
						if i ~= t.slot then
							local o = withGem(i, t.gd)
							if o and gain(o) > t.p then t.slot, t.o, t.p = i, o, gain(o) end
						end
					end
				end
			end
			table.sort(tried, function(a, b) return a.p > b.p end)
			for _, t in ipairs(tried) do
				if #out.gems.swaps >= 6 or t.p <= 0.5 then break end
				if not breaks(t.o) then
					local old = group.gemList[t.slot]
					table.insert(out.gems.swaps, { add = t.gd.name, remove = old.gemData.name, level = st:ProcessGemLevel(t.gd),
						quality = old.quality, stats = pick(t.o) })
				end
			end
		end
	end
	local tGems = os.clock() - t0 - tTree - tAnoint

	io.stderr:write(string.format("advice: %d adds, %d masteries, %d removals | tree %.1fs, anoints %.1fs, gems %.1fs\n",
		#adds, #masteries, #removals, tTree, tAnoint, tGems))
	io.write("@@RESULT " .. dkjson.encode(out) .. "\n")
	os.exit(0)
end

-- ── mode "swaps" (default): stats with each item equipped, one at a time ─────────────────────
local results = { base = pick(baseOutput), swaps = {} }
for _, swap in ipairs(job.swaps or {}) do
	local ok, res = pcall(function()
		local item = new("Item"):Item(swap.raw)
		if not item.base then error("PoB does not recognise this item base") end
		-- Items from PoB exports may omit quality; real trade listings state it, so keep it as-is.
		if not swap.exact then item:NormaliseQuality() end
		local slot = build.itemsTab.slots[swap.slot]
		if not slot then error("unknown slot " .. tostring(swap.slot)) end
		return pick(calcFunc({ repSlotName = swap.slot, repItem = item }))
	end)
	if ok then
		table.insert(results.swaps, { id = swap.id, stats = res })
	else
		table.insert(results.swaps, { id = swap.id, error = tostring(res) })
	end
end

io.write("@@RESULT " .. dkjson.encode(results) .. "\n")
os.exit(0)
