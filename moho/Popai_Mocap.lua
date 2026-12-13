-- **************************************************
-- Popai Mocap  (Moho 14 tool script)  v2
-- Bridge between Moho and the Mocap panel in Popai Animator.
--
--  Export rig...        saves the current bone layer's skeleton to a
--                       .popairig file for Popai Animator (Mocap panel)
--  Import animation...  loads a .popaianim file from Popai Animator and keys
--                       the bones (angles and positions). Ctrl+Z undoes it.
-- Popai Studio
-- **************************************************

ScriptName = "Popai_Mocap"

Popai_Mocap = {}

function Popai_Mocap:Name()        return "Popai Mocap" end
function Popai_Mocap:Version()     return "2.1" end
function Popai_Mocap:UILabel()     return "Popai Mocap" end
function Popai_Mocap:Creator()     return "Popai Studio" end
function Popai_Mocap:Description()
	return "Export the rig to Popai Animator's Mocap panel, and import the animation made there"
end
function Popai_Mocap:ColorizeIcon() return true end

-- **************************************************
-- Helpers
-- **************************************************

local function BoneLayer(moho)
	local l = moho.layer
	while l ~= nil do
		if l:LayerType() == MOHO.LT_BONE then return moho:LayerAsBone(l) end
		l = l:Parent()
	end
	return nil
end

local function JsonStr(s)
	s = tostring(s):gsub("\\", "\\\\"):gsub('"', '\\"'):gsub("\n", "\\n")
	return '"' .. s .. '"'
end

local function Num(n)
	if n ~= n or n == math.huge or n == -math.huge then return "0" end
	return string.format("%.6f", n)
end

local function WithExt(path, ext)
	if path:lower():sub(-#ext) == ext then return path end
	return path .. ext
end

-- **************************************************
-- Export rig
-- **************************************************

function Popai_Mocap:ExportRig(moho, boneLayer)
	local path = LM.GUI.SaveFile("Save rig for Popai Animator (.popairig)")
	if path == nil or path == "" then return end
	path = WithExt(path, ".popairig")

	local skel = boneLayer:Skeleton()
	local doc = moho.document
	local lines = {}
	table.insert(lines, "{")
	table.insert(lines, '  "format": "popairig", "version": 1,')
	table.insert(lines, '  "layer": ' .. JsonStr(boneLayer:Name()) .. ',')
	local okName, docName = pcall(function() return doc:Name() end)
	table.insert(lines, '  "document": ' .. JsonStr(okName and docName or "") .. ',')
	table.insert(lines, '  "fps": ' .. Num(doc:Fps()) .. ',')
	table.insert(lines, '  "width": ' .. doc:Width() .. ', "height": ' .. doc:Height() .. ',')
	table.insert(lines, '  "bones": [')
	local v = LM.Vector2:new_local()
	for i = 0, skel:CountBones() - 1 do
		local b = skel:Bone(i)
		local p = b.fAnimPos:GetValue(0)
		v:Set(0, 0)
		b.fRestMatrix:Transform(v)
		local zero = b:IsZeroLength() or b.fLength < 0.0001
		local item = string.format(
			'    {"name": %s, "parent": %d, "x": %s, "y": %s, "angle": %s, "length": %s, ' ..
			'"wx": %s, "wy": %s, "wangle": %s, "fixed": %s, "pin": %s, "hidden": %s}',
			JsonStr(b:Name()), b.fParent, Num(p.x), Num(p.y), Num(b.fAnimAngle:GetValue(0)),
			Num(b.fLength), Num(v.x), Num(v.y), Num(b.fRestMatrix:GetZRotation()),
			tostring(b.fFixedAngle), tostring(zero), tostring(b.fHidden))
		if i < skel:CountBones() - 1 then item = item .. "," end
		table.insert(lines, item)
	end
	table.insert(lines, "  ]")
	table.insert(lines, "}")

	local f = io.open(path, "w")
	if f == nil then
		LM.GUI.Alert(LM.GUI.ALERT_WARNING, "Can't write " .. path)
		return
	end
	f:write(table.concat(lines, "\n"))
	f:close()
	if self.status then
		self.status:SetValue("  Rig exported: " .. skel:CountBones() .. " bones -> " .. (path:match("[^/\\]+$") or path))
	end
end

-- **************************************************
-- Import animation
-- **************************************************

-- .popaianim:  "angle <bone>" (local, radians), "lpos <bone>" (local position)
-- or "pos <bone>" (layer-space position) headers, then "frame value(s)" lines
local function ReadAnim(path)
	local f = io.open(path, "r")
	if f == nil then return nil, "Can't open the file." end
	local first = f:read("*l")
	if first == nil or not first:match("^popaianim") then
		f:close()
		return nil, "This isn't a .popaianim file."
	end
	local tracks, cur = {}, nil
	for line in f:lines() do
		local kind, name = line:match("^(%a+) (.+)$")
		if (kind == "angle" or kind == "pos" or kind == "lpos") and name then
			cur = { kind = kind, bone = name, keys = {} }
			table.insert(tracks, cur)
		elseif cur ~= nil then
			local a, b, c = line:match("^(%-?%d+)%s+(%S+)%s*(%S*)")
			if a then
				table.insert(cur.keys, { f = tonumber(a), x = tonumber(b), y = tonumber(c) })
			end
		end
	end
	f:close()
	return tracks
end

local function Depth(skel, bone)
	local d, p = 0, bone.fParent
	while p >= 0 do
		d = d + 1
		p = skel:Bone(p).fParent
	end
	return d
end

function Popai_Mocap:ImportAnim(moho, boneLayer)
	if moho.document:CurrentDocAction() ~= "" then
		LM.GUI.Alert(LM.GUI.ALERT_INFO, "Go back to the Mainline first.")
		return
	end
	local path = LM.GUI.OpenFile("Choose a .popaianim file from Popai Animator")
	if path == nil or path == "" then return end
	local tracks, err = ReadAnim(path)
	if tracks == nil then LM.GUI.Alert(LM.GUI.ALERT_WARNING, err) return end

	local skel = boneLayer:Skeleton()
	local missing, minF, maxF = {}, math.huge, -math.huge
	local angleTracks, posTracks, lposTracks = {}, {}, {}
	for _, t in ipairs(tracks) do
		t.boneObj = skel:BoneByName(t.bone)
		if t.boneObj == nil then
			missing[t.bone] = true
		elseif #t.keys > 0 then
			for _, k in ipairs(t.keys) do
				if k.f < minF then minF = k.f end
				if k.f > maxF then maxF = k.f end
			end
			if t.kind == "angle" then table.insert(angleTracks, t)
			elseif t.kind == "lpos" then table.insert(lposTracks, t)
			else table.insert(posTracks, t) end
		end
	end
	if #angleTracks + #posTracks + #lposTracks == 0 then
		LM.GUI.Alert(LM.GUI.ALERT_INFO, "No bones in the file match this bone layer.",
			"Export the rig from this layer and link it in the app first.")
		return
	end
	minF = math.max(1, minF)

	moho.document:PrepUndo(boneLayer)
	moho.document:SetDirty()

	-- clear old keys in the range on the channels we are about to write
	local function Clear(ch)
		for id = ch:CountKeys() - 1, 0, -1 do
			local w = ch:GetKeyWhen(id)
			if w >= minF and w <= maxF then ch:DeleteKeyByID(id) end
		end
	end
	for _, t in ipairs(angleTracks) do Clear(t.boneObj.fAnimAngle) end
	for _, t in ipairs(posTracks) do Clear(t.boneObj.fAnimPos) end
	for _, t in ipairs(lposTracks) do Clear(t.boneObj.fAnimPos) end

	-- angles are local (relative to the parent), written directly
	local keys = 0
	for _, t in ipairs(angleTracks) do
		for _, k in ipairs(t.keys) do
			if k.f >= 1 then
				t.boneObj.fAnimAngle:SetValue(k.f, k.x)
				keys = keys + 1
			end
		end
	end

	-- local positions (Popai Animator) are relative to the parent, written directly
	local lv = LM.Vector2:new_local()
	for _, t in ipairs(lposTracks) do
		for _, k in ipairs(t.keys) do
			if k.f >= 1 and k.y ~= nil then
				lv:Set(k.x, k.y)
				t.boneObj.fAnimPos:SetValue(k.f, lv)
				keys = keys + 1
			end
		end
	end

	-- positions arrive in layer space; bones with a parent need the
	-- parent's pose on that frame, so go frame by frame, parents first
	local byFrame, needParent = {}, false
	for _, t in ipairs(posTracks) do
		t.depth = Depth(skel, t.boneObj)
		if t.boneObj.fParent >= 0 then needParent = true end
		for _, k in ipairs(t.keys) do
			if k.f >= 1 then
				byFrame[k.f] = byFrame[k.f] or {}
				table.insert(byFrame[k.f], { t = t, x = k.x, y = k.y })
			end
		end
	end
	local origFrame = moho.frame
	local v = LM.Vector2:new_local()
	local inv = LM.Matrix:new_local()
	local frames = {}
	for f, _ in pairs(byFrame) do table.insert(frames, f) end
	table.sort(frames)
	for _, f in ipairs(frames) do
		local list = byFrame[f]
		table.sort(list, function(a, b) return a.t.depth < b.t.depth end)
		if needParent then moho:SetCurFrame(f, false) end
		local lastDepth = -1
		for _, item in ipairs(list) do
			local bone = item.t.boneObj
			if bone.fParent >= 0 and item.t.depth ~= lastDepth and lastDepth >= 0 then
				boneLayer:UpdateCurFrame() -- parents keyed on this frame are now posed
			end
			lastDepth = item.t.depth
			v:Set(item.x, item.y)
			if bone.fParent >= 0 then
				inv:Set(skel:Bone(bone.fParent).fMovedMatrix)
				inv:Invert()
				inv:Transform(v)
			end
			bone.fAnimPos:SetValue(f, v)
			keys = keys + 1
		end
	end

	if maxF > moho.document:EndFrame() then moho.document:SetEndFrame(maxF) end
	moho:SetCurFrame(origFrame)
	boneLayer:UpdateCurFrame()
	moho:UpdateUI()
	MOHO.Redraw()

	local miss = {}
	for n, _ in pairs(missing) do table.insert(miss, n) end
	if #miss > 0 then
		LM.GUI.Alert(LM.GUI.ALERT_INFO, "Some bones in the file aren't on this layer and were skipped:",
			table.concat(miss, ", "))
	end
	if self.status then
		self.status:SetValue(string.format("  Imported %d keys, frames %d-%d", keys, minF, maxF))
	end
end

-- **************************************************
-- Tool plumbing / top bar
-- **************************************************

function Popai_Mocap:IsEnabled(moho)  return true end
function Popai_Mocap:IsRelevant(moho) return true end
function Popai_Mocap:OnMouseDown(moho, mouseEvent) end
function Popai_Mocap:OnMouseMoved(moho, mouseEvent) end
function Popai_Mocap:OnMouseUp(moho, mouseEvent) end

local MSG_EXPORT = MOHO.MSG_BASE
local MSG_IMPORT = MOHO.MSG_BASE + 1

function Popai_Mocap:DoLayout(moho, layout)
	layout:AddChild(LM.GUI.Button("Export rig...", MSG_EXPORT))
	layout:AddChild(LM.GUI.Button("Import animation...", MSG_IMPORT))
	self.status = LM.GUI.DynamicText("", 360)
	layout:AddChild(self.status)
end

function Popai_Mocap:UpdateWidgets(moho)
	if self.status == nil then return end
	local bl = BoneLayer(moho)
	if bl == nil then
		self.status:SetValue("  Select your character's bone layer")
	else
		self.status:SetValue("  Bone layer: " .. bl:Name() .. " (" .. bl:Skeleton():CountBones() .. " bones)")
	end
end

function Popai_Mocap:HandleMessage(moho, view, msg)
	local bl = BoneLayer(moho)
	if bl == nil then
		LM.GUI.Alert(LM.GUI.ALERT_INFO, "Select your character's bone layer first.")
		return
	end
	if msg == MSG_EXPORT then
		self:ExportRig(moho, bl)
	elseif msg == MSG_IMPORT then
		self:ImportAnim(moho, bl)
	end
end
