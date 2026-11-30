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
