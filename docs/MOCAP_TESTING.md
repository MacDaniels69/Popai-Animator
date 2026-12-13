# Testing the Popai Animator Mocap feature (guide for Codex)

You are testing a feature another assistant (Claude) built. Claude can't run things on this PC, so it needs you to run the tests here and **send back an exact report**. Don't fix the feature itself. Only fix this test tooling if a script has an obvious syntax problem, and say what you changed.

## What the feature is

Popai Animator is the user's own animation app (Tauri desktop app, React + a JavaScript editor engine). It now has a **Mocap** tab in the right-hand side panel (also under Window > Mocap panel):

1. **Import Moho rig…** reads a `.popairig` file exported from Moho and makes a bone layer with the same pose.
2. **Load video…** puts a reference video under the rig.
3. **Track body (AI)** runs a YOLO pose model (bundled, `ui/public/models/popai_pose.onnx`) through onnxruntime-web (WebAssembly) and tracks 15 joints. **Add point** plus **Track points →** tracks the user's own points.
4. Linking bones to the video:
   - **Click to link:** click a bone on the rig, then click the spot on the video it should follow. A new point is created there, or an existing dot is reused. Pins and zero-length bones need one click and follow the spot. Bones with length point at the spot: they need one click if their parent is already linked (they chain from the parent's point), otherwise a second click for where the bone starts. Esc finishes.
   - **Link selected bones** links each selected bone to the nearest tracked point.
   - **Aim** turns the bone toward the point; **Move** makes the bone follow it.
5. **Bake to keys** writes ordinary bone keys, which can be undone and edited on the timeline.
6. **Export to Moho…** writes a `.popaianim` file. In Moho, the **Popai Mocap** tool (`Popai_Mocap.lua` v2.1) has **Export rig…** and **Import animation…**.

- **Repo:** https://github.com/MacDaniels69/Popai-Animator, branch **`restore-0.4.1-mocap`**.
- **Main code:** `ui/legacy/src/mocap.js`. Stage hooks are in `ui/legacy/src/stage.js`. The panel tab is in `ui/legacy/src/panels.js` and `ui/src/ui/EditorSurface.tsx`. The AI files are copied by `ui/scripts/build-engine.cjs`. The security policy is in `ui/index.html` (it needs `'wasm-unsafe-eval'`).
- **Moho script:** `moho/Popai_Mocap.lua` in the repo. It's installed at `%USERPROFILE%\Documents\Moho 14 Content Folder\Moho Pro\Scripts\Tool\Popai_Mocap.lua`.

## Rules

- Work only on branch `restore-0.4.1-mocap`. **Never push, merge or commit to `main`.** Don't commit or push anything unless the user asks.
- Don't change, move or overwrite the user's projects, videos, Moho files or the installed app. Write test output only inside `ui\test-results\`.
- If the repo clone has uncommitted changes, **stop and ask the user**. Don't stash or reset their work.
- Report what actually happened. If you skipped something, say so.

## Step 1: Pick the test inputs

- **Video (required):** a short clip, 2–10 seconds, of **one person with their whole body visible**. MP4 (H.264) works best. Ask the user which clip to use, or look in `G:\002.Projects` for a small `.mp4` (under 50 MB) and tell the user which one you picked.
- **Rig (optional, recommended):** a `.popairig` exported from Moho. This needs the user, because Moho is a GUI app:
  1. Open the character in Moho and select its bone layer.
  2. Pick the **Popai Mocap** tool and click **Export rig…**.
  3. Save the file, for example as `Tawanda.popairig`.

  Without a rig, the script uses a built-in 7-bone test rig.

## Step 2: Run the automated test

Run this from PowerShell. It clones the repo to `Documents\GitHub\Popai-Animator` if it isn't there. Pass `-RepoPath` if the user's clone is somewhere else.

```powershell
powershell -ExecutionPolicy Bypass -File "<path>\Test-PopaiMocap.ps1" -Video "G:\002.Projects\...\clip.mp4" -Rig "C:\...\Tawanda.popairig" -Frames 24
```

Useful switches:
- `-Headed` shows the Edge window while it runs.
- `-SkipInstall` skips `npm ci` on re-runs.
- `-SkipUnitTests` skips the unit tests.
- `-Frames 48` tests a longer stretch.

The script does five things:
1. Checks git, Node 20+, npm and Edge. ffmpeg is optional and is used to convert unplayable videos.
2. Updates the repo on the mocap branch.
3. Runs `npm ci`, `npm test`, `npm run test:legacy` (including 11 mocap maths checks) and `npm run build`.
4. Runs `ui/scripts/mocap-e2e.mjs` in **Microsoft Edge**, which is the same engine as the desktop app's WebView2. It runs the whole flow: rig import → video → Track body (AI) → Track points → Link selected bones → Click to link (real mouse clicks) → Bake → Undo/Redo → Export → project save.
5. Checks the installed desktop app and the Moho script.

Everything lands in **`ui\test-results\mocap\`**:
- `SUMMARY.md` and `report.json`
- `*.log`
- `1-video.png`, `2-tracked.png`, `3-baked.png`, `4-panel.png`
- `export.popaianim`

## Step 3: Look at the results

- **`2b-click-link.png`:** the yellow banner, the picked bone highlighted and the new dots.
- **`2-tracked.png`:** the coloured dots should sit on the person's head, shoulders, elbows, hands, hips, knees and feet. Say whether they do.
- **`3-baked.png`:** the rig's bones should be posed, with keys on the timeline.
- **`report.json`:** note `timings.secondsPerFrame` (AI speed on this PC) and any `console` errors.

## Step 4: Manual check in the installed desktop app (needs the user, or GUI control)

1. **Check the build:** open Popai Animator. There should be a **Mocap** tab next to Properties, Style and AI. If there isn't, the installed build is older. Tell the user to install the latest build from the GitHub Actions run for branch `restore-0.4.1-mocap`. It's the "Popai-Animator-Windows" artifact; run `Popai-Animator-Setup.exe`.
2. **Load:** Quick blank → Mocap tab → **Import Moho rig…** → **Load video…**
3. **Track:** run **Track body (AI)**. The status line should count frames, and dots should appear on the person.
4. **Add a point:** click **Add point**, click the video, then **Track points →**.
5. **Click to link:**
   - Click **Click to link**. A yellow banner appears on the stage.
   - Click the upper-arm bone, then the elbow on the video. You'll be asked where the bone starts: click the shoulder.
   - Click the forearm bone, then the hand. This needs only one click, because the forearm chains from the elbow.
   - Press Esc. The links list should show both bones.
   - Click **Track points →**. The new dots should follow the arm through the video.
   - Then **Bake to keys** and press play: the rig should move.
6. **Export:** click **Export to Moho…**. A Save dialog should appear and the `.popaianim` file should save. **Note whether the Save dialog appears.** It hasn't been tested in the desktop app yet.

## Step 5: Moho round trip (needs the user)

1. In Moho, open the same character and select the same bone layer.
2. Pick the **Popai Mocap** tool → **Import animation…** → choose the `.popaianim` file.
3. The bones should have keys from frame 1 on, and frame 0 should be unchanged. Ctrl+Z undoes it.
4. Compare a few frames with Popai Animator. The poses should match.

## Expected behaviour (not bugs)

- Videos that browsers can't play (old MPEG-4, some HEVC `.mov`) show "try an MP4 (H.264)". The script converts them with ffmpeg if it's installed.
- **Link selected bones** picks the **nearest** points. If the video isn't lined up with the character (Size %, Offset X/Y), links can go to the wrong joints. Check whether the links make sense, but this isn't a failure.
- A custom point can stop early when the feature changes a lot. The panel says so.
- The video itself isn't saved in the project, only the tracking data.

## What to send back to Claude

Paste this, filled in:

```
Mocap test report
- SUMMARY.md: <paste the whole file>
- Video used: <path, length, resolution>   Rig used: <file or built-in>
- 2-tracked.png: dots on the right joints? <yes/no + notes>
- 3-baked.png: rig posed? <yes/no>
- AI speed: <secondsPerFrame>
- Installed app has Mocap tab? <yes/no>  Version: <from SUMMARY>
- Click to link in the desktop app: <ok / what went wrong>
- Manual app test (Step 4): <each step ok / what went wrong, exact error text>
- Export Save dialog in desktop app: <works / error>
- Moho import (Step 5): <ok / error text / poses match?>
- Anything you changed in the test scripts: <none / what>
```
