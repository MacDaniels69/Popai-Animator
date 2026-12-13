<#
.SYNOPSIS
  Tests the Popai Animator Mocap feature end to end on this Windows PC and writes a report.

.DESCRIPTION
  1. Checks tools (git, node, npm, Edge; ffmpeg optional)
  2. Gets the repo on branch restore-0.4.1-mocap (clones it if missing; never touches main or uncommitted work)
  3. npm ci, unit tests (vitest), engine regression tests (incl. 11 mocap checks), build
  4. Real-browser test in Microsoft Edge: rig import, video, Track body (AI), Track points, Link, Bake, Undo, Export
  5. Checks the installed desktop app and the Moho script (Popai_Mocap.lua v2.1)
  Results: <repo>\ui\test-results\mocap\SUMMARY.md, report.json, screenshots, export.popaianim

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\tools\Test-PopaiMocap.ps1 -Video "G:\002.Projects\clip.mp4"
.EXAMPLE
  .\Test-PopaiMocap.ps1 -Video "C:\clips\walk.mp4" -Rig "C:\rigs\Tawanda.popairig" -Frames 48 -Headed
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$Video,
  [string]$Rig = '',
  [string]$RepoPath = (Join-Path $env:USERPROFILE 'Documents\GitHub\Popai-Animator'),
  [string]$Branch = 'restore-0.4.1-mocap',
  [int]$Frames = 24,
  [switch]$Headed,
  [switch]$SkipInstall,     # skip npm ci (faster re-runs)
  [switch]$SkipUnitTests,
  [string]$MohoScripts = (Join-Path $env:USERPROFILE 'Documents\Moho 14 Content Folder\Moho Pro\Scripts')
)

$ErrorActionPreference = 'Stop'
$results = New-Object System.Collections.ArrayList
function Add-Result([string]$Name, [bool]$Ok, [string]$Detail = '') {
  [void]$results.Add([pscustomobject]@{ Step = $Name; Ok = $Ok; Detail = $Detail })
  $tag = if ($Ok) { 'PASS' } else { 'FAIL' }
  $color = if ($Ok) { 'Green' } else { 'Red' }
  Write-Host ("{0}  {1}  {2}" -f $tag, $Name, $Detail) -ForegroundColor $color
}
function Run-Native([string]$Name, [scriptblock]$Block, [string]$LogFile) {
  Write-Host "`n=== $Name ===" -ForegroundColor Cyan
  $old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { & $Block *>&1 | Tee-Object -FilePath $LogFile | Out-Host; $code = $LASTEXITCODE } finally { $ErrorActionPreference = $old }
  $tail = (Get-Content $LogFile -Tail 3 -ErrorAction SilentlyContinue) -join ' / '
  Add-Result $Name ($code -eq 0) ("exit $code; log: $LogFile; " + $tail)
  return ($code -eq 0)
}

# ---------- 1. tools ----------
Write-Host "=== Checking tools ===" -ForegroundColor Cyan
foreach ($t in 'git', 'node', 'npm') {
  $c = Get-Command $t -ErrorAction SilentlyContinue
  Add-Result "Tool: $t" ([bool]$c) $(if ($c) { $c.Source } else { 'not found - install it first' })
}
if (Get-Command node -ErrorAction SilentlyContinue) {
  $nv = (node -v).TrimStart('v'); Add-Result 'Node.js 20 or newer' ([int]($nv.Split('.')[0]) -ge 20) "v$nv"
}
$edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
Add-Result 'Microsoft Edge installed' ([bool]$edge) $edge
$ffmpeg = Get-Command ffmpeg -ErrorAction SilentlyContinue
if (-not (Test-Path -LiteralPath $Video)) { Add-Result 'Video file exists' $false $Video; throw "Video not found: $Video" }
Add-Result 'Video file exists' $true $Video
if ($Rig -and -not (Test-Path -LiteralPath $Rig)) { Add-Result 'Rig file exists' $false $Rig; $Rig = '' }

# ---------- 2. repo ----------
Write-Host "`n=== Repository ===" -ForegroundColor Cyan
if (-not (Test-Path (Join-Path $RepoPath '.git'))) {
  Write-Host "Cloning into $RepoPath"
  git clone --branch $Branch https://github.com/MacDaniels69/Popai-Animator.git $RepoPath
}
Push-Location $RepoPath
try {
  $dirty = git status --porcelain
  $current = (git rev-parse --abbrev-ref HEAD).Trim()
  if ($dirty -and $current -ne $Branch) {
    Add-Result 'Repo ready' $false "Uncommitted changes on '$current' - not switching branches. Commit/stash them or pass -RepoPath to a clean clone."
    throw 'Repo has uncommitted changes'
  }
  git fetch origin $Branch | Out-Host
  if ($current -ne $Branch) { git checkout $Branch | Out-Host }
  if (-not $dirty) { git pull --ff-only origin $Branch | Out-Host }
  $head = (git log -1 --format='%h %s').Trim()
  Add-Result 'Repo on mocap branch' ((git rev-parse --abbrev-ref HEAD).Trim() -eq $Branch) $head
} finally { Pop-Location }

$ui = Join-Path $RepoPath 'ui'
$out = Join-Path $ui 'test-results\mocap'
New-Item -ItemType Directory -Force -Path $out | Out-Null
Push-Location $ui
try {
  # ---------- 3. install, tests, build ----------
  if (-not $SkipInstall) { [void](Run-Native 'npm ci' { npm ci --no-audit --no-fund } (Join-Path $out 'npm-ci.log')) }
  if (-not $SkipUnitTests) {
    [void](Run-Native 'Unit tests (vitest + composition)' { npm test } (Join-Path $out 'unit-tests.log'))
    [void](Run-Native 'Engine regression tests (incl. mocap)' { npm run test:legacy } (Join-Path $out 'legacy-tests.log'))
  }
  $built = Run-Native 'Build (engine + typecheck + vite)' { npm run build } (Join-Path $out 'build.log')

  # ---------- 4. browser end-to-end ----------
  $videoForTest = $Video
  if ($built) {
    $e2eArgs = @('scripts/mocap-e2e.mjs', '--video', $videoForTest, '--frames', "$Frames", '--out', $out)
    if ($Rig) { $e2eArgs += @('--rig', $Rig) }
    if ($edge) { $e2eArgs += @('--browser', $edge) }
    if ($Headed) { $e2eArgs += '--headed' }
    $ok = Run-Native 'Mocap end-to-end in Edge' { node @e2eArgs } (Join-Path $out 'e2e.log')
    $playFail = Select-String -Path (Join-Path $out 'e2e.log') -Pattern 'FAIL  Video loads' -Quiet
    if (-not $ok -and $playFail -and $ffmpeg) {
      $conv = Join-Path $out 'video-h264.mp4'
      Write-Host "Video could not be played - converting to H.264 MP4 with ffmpeg and retrying" -ForegroundColor Yellow
      & ffmpeg -v error -y -i $Video -c:v libx264 -pix_fmt yuv420p -an $conv
      $e2eArgs[2] = $conv
      [void](Run-Native 'Mocap end-to-end in Edge (converted video)' { node @e2eArgs } (Join-Path $out 'e2e-converted.log'))
    }
  }
} finally { Pop-Location }

# ---------- 5. installed app + Moho script ----------
Write-Host "`n=== Installed app and Moho script ===" -ForegroundColor Cyan
$exe = @("$env:LOCALAPPDATA\Popai Animator\popai-animator.exe", "$env:ProgramFiles\Popai Animator\popai-animator.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($exe) {
  $vi = (Get-Item $exe).VersionInfo
  Add-Result 'Desktop app installed' $true ("$exe  v$($vi.ProductVersion)  modified $((Get-Item $exe).LastWriteTime)")
} else { Add-Result 'Desktop app installed' $false 'popai-animator.exe not found in %LOCALAPPDATA% or Program Files' }
$lua = Join-Path $MohoScripts 'Tool\Popai_Mocap.lua'
if (Test-Path $lua) {
  $txt = Get-Content $lua -Raw
  Add-Result 'Moho script Popai_Mocap.lua is v2.1' ($txt -match 'return "2\.1"') $lua
  Add-Result 'Moho script reads lpos tracks' ($txt -match 'lposTracks')
  $list = Join-Path $MohoScripts 'Tool\_tool_list.txt'
  Add-Result 'Popai Mocap is in Moho tool list' ((Test-Path $list) -and ((Get-Content $list -Raw) -match 'Popai_Mocap')) $list
} else { Add-Result 'Moho script installed' $false $lua }

# ---------- summary ----------
$pass = ($results | Where-Object Ok).Count; $fail = ($results | Where-Object { -not $_.Ok }).Count
$md = @("# Popai Mocap test - $(Get-Date -Format 'yyyy-MM-dd HH:mm')", '', "Video: $Video", "Rig: $(if ($Rig) { $Rig } else { 'built-in test rig' })", "Passed: $pass  Failed: $fail", '', '| Result | Step | Detail |', '|---|---|---|')
foreach ($r in $results) { $md += "| $(if ($r.Ok) { 'PASS' } else { '**FAIL**' }) | $($r.Step) | $($r.Detail -replace '\|', '/') |" }
$rep = Join-Path $out 'report.json'
if (Test-Path $rep) {
  $j = Get-Content $rep -Raw | ConvertFrom-Json
  $md += '', '## Browser end-to-end checks', '', '| Result | Check | Detail |', '|---|---|---|'
  foreach ($c in $j.checks) { $md += "| $(if ($c.ok) { 'PASS' } else { '**FAIL**' }) | $($c.name) | $(($c.detail -replace '\|', '/') -replace "`r?`n", ' ') |" }
  if ($j.timings.secondsPerFrame) { $md += '', "AI tracking speed: $($j.timings.secondsPerFrame) s per frame" }
  if ($j.console.Count) { $md += '', '## Console errors/warnings (first 15)', '' ; $md += ($j.console | Select-Object -First 15 | ForEach-Object { "- $_" }) }
}
$md += '', "Files: $out (SUMMARY.md, report.json, *.log, 1-video.png, 2-tracked.png, 3-baked.png, 4-panel.png, export.popaianim)"
$md | Set-Content -Path (Join-Path $out 'SUMMARY.md') -Encoding UTF8
Write-Host "`n$pass passed, $fail failed. Summary: $(Join-Path $out 'SUMMARY.md')" -ForegroundColor $(if ($fail) { 'Red' } else { 'Green' })
if ($fail) { exit 1 } else { exit 0 }
