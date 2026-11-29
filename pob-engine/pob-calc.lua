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
