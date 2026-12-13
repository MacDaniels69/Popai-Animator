#!/usr/bin/env node
// Popai Animator — Mocap end-to-end test.
// Serves the built app (ui/dist), opens it in Microsoft Edge (the same engine as the desktop app's WebView2)
// or another Chromium browser, and runs the whole Mocap flow:
//   import rig -> load video -> Track body (AI) -> add + track a custom point -> link bones -> bake -> export .popaianim
// Writes report.json, screenshots and the exported .popaianim into --out. Exit code 0 = all checks passed.
//
// Usage (from ui/):  npm run build  then
//   node scripts/mocap-e2e.mjs --video "C:\path\clip.mp4" [--rig "C:\path\Character.popairig"] [--frames 24]
//        [--out test-results/mocap] [--browser "C:\path\msedge.exe"] [--headed]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const ui = path.resolve(here, '..');
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => {
  if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]);
  return acc;
}, []));
const out = path.resolve(ui, args.out || 'test-results/mocap');
const frames = Math.max(4, Math.min(240, parseInt(args.frames || '24', 10) || 24));
const dist = path.join(ui, 'dist');
fs.mkdirSync(out, { recursive: true });

const report = { started: new Date().toISOString(), video: args.video || null, rig: args.rig || null, frames, checks: [], console: [], timings: {} };
const check = (name, ok, detail = '') => { report.checks.push({ name, ok: !!ok, detail: String(detail) }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); return !!ok; };
const finish = (code) => {
  report.finished = new Date().toISOString();
  report.passed = report.checks.filter((c) => c.ok).length; report.failed = report.checks.filter((c) => !c.ok).length;
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  console.log(`\n${report.passed} passed, ${report.failed} failed. Report: ${path.join(out, 'report.json')}`);
  process.exit(code ?? (report.failed ? 1 : 0));
};

if (!args.video || !fs.existsSync(args.video)) { check('Video file given with --video and exists', false, args.video || 'missing'); finish(2); }
if (!fs.existsSync(path.join(dist, 'index.html'))) { check('App is built (ui/dist/index.html)', false, 'run npm run build first'); finish(2); }
for (const f of ['vendor/ort/ort.wasm.min.mjs', 'vendor/ort/ort-wasm-simd-threaded.wasm', 'models/popai_pose.onnx'])
  check(`Bundled AI file present: ${f}`, fs.existsSync(path.join(dist, f)));

// ---- static server for dist ----
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const server = http.createServer((req, res) => {
  const p = path.normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\])+/, '');
  const file = path.join(dist, p || 'index.html');
  if (!file.startsWith(dist) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' }); fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/index.html`;

// ---- browser ----
const launch = { headless: !args.headed };
if (args.browser) launch.executablePath = args.browser; else launch.channel = process.platform === 'win32' ? 'msedge' : 'chrome';
let browser;
try { browser = await chromium.launch(launch); } catch (e) { check('Browser starts', false, e.message.split('\n')[0]); server.close(); finish(2); }
report.browser = browser.version();
const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') report.console.push(`${m.type()}: ${m.text()}`); });
page.on('pageerror', (e) => report.console.push('PAGE ERROR: ' + e.message));
const shot = (name) => page.screenshot({ path: path.join(out, name) }).catch(() => {});
await page.addInitScript(() => { window.__toasts = []; new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.classList && n.classList.contains('toast')) window.__toasts.push(n.textContent.trim()); }).observe(document, { childList: true, subtree: true }); });
let seen = 0; // only toasts that appeared since the last call
const toasts = () => page.evaluate(() => window.__toasts || []).then((t) => { const n = t.slice(seen); seen = t.length; return n; }).catch(() => []);
const allToasts = () => page.evaluate(() => window.__toasts || []).catch(() => []);

try {
  await page.goto(url); await page.waitForFunction(() => window.PopaiApp && window.PopaiMocap, null, { timeout: 30000 });
  check('App loads with the Mocap module', true, report.browser);
  const blank = page.getByText('Quick blank').first(); if (await blank.isVisible().catch(() => false)) await blank.click();
  await page.click('#sideTabs button[data-tab=mocap]');
  check('Mocap tab opens', await page.locator('[data-mc=video]').isVisible());

  // rig
  const rigText = args.rig ? fs.readFileSync(args.rig, 'utf8') : JSON.stringify({ format: 'popairig', version: 1, layer: 'Test rig', fps: 24, width: 1280, height: 720, bones: [
    { name: 'Spine', parent: -1, x: 0, y: -0.15, angle: 1.5708, length: 0.35 }, { name: 'Head', parent: 0, x: 0.35, y: 0, angle: 0, length: 0.15 },
    { name: 'L arm', parent: 0, x: 0.3, y: 0, angle: 2.6, length: 0.22 }, { name: 'L forearm', parent: 2, x: 0.22, y: 0, angle: 0.3, length: 0.2 },
    { name: 'R arm', parent: 0, x: 0.3, y: 0, angle: -2.6, length: 0.22 }, { name: 'R forearm', parent: 4, x: 0.22, y: 0, angle: -0.3, length: 0.2 },
    { name: 'Root pin', parent: -1, x: 0, y: -0.15, angle: 0, length: 0, pin: true }] });
  const rig = await page.evaluate((t) => { try { const B = PopaiMocap.mcImportRigText(t); return { ok: true, name: B.name, bones: B.bones.length }; } catch (e) { return { ok: false, err: e.message }; } }, rigText);
  check(`Rig imports${args.rig ? ' (' + path.basename(args.rig) + ')' : ' (built-in test rig)'}`, rig.ok && rig.bones > 0, rig.ok ? `${rig.name}, ${rig.bones} bones` : rig.err);

  // video
  const chooser = page.waitForEvent('filechooser'); await page.click('[data-mc=video]'); await (await chooser).setFiles(args.video);
  const vid = await page.waitForFunction(() => PopaiMocap.MC.ready && PopaiApp.S.doc.mocap.video, null, { timeout: 20000 }).then((h) => h.jsonValue()).catch(() => null);
  if (!check('Video loads and plays in the engine', vid, vid ? `${vid.vw}x${vid.vh}, ${vid.dur}s` : 'not playable — convert to MP4 (H.264), e.g. ffmpeg -i in.mov -c:v libx264 -pix_fmt yuv420p -an out.mp4; toasts: ' + (await toasts()).join(' | '))) throw new Error('stop');
  const last = Math.min(frames, Math.max(1, Math.floor(vid.dur * (await page.evaluate(() => PopaiApp.S.doc.fps)))));
  await page.evaluate((n) => PopaiApp.edit('test range', () => { PopaiApp.S.doc.mocap.from = 1; PopaiApp.S.doc.mocap.to = n; }), last);
  await shot('1-video.png');

  // AI body tracking
  let t0 = Date.now();
  await page.click('[data-mc=body]');
  await page.waitForFunction(() => !PopaiMocap.MC.busy, null, { timeout: 60000 + last * 20000 });
  report.timings.trackBodySeconds = (Date.now() - t0) / 1000; report.timings.secondsPerFrame = +(report.timings.trackBodySeconds / last).toFixed(3);
  const body = await page.evaluate((n) => { const m = PopaiApp.S.doc.mocap, pts = m.points.filter((p) => p.body); const head = pts.find((p) => p.body === 'head');
    return { joints: pts.length, headFrames: head ? Object.keys(head.k).filter((f) => f >= 1 && f <= n).length : 0, sample: head && head.k[1] }; }, last);
  check('Track body (AI) finds the 15 joints', body.joints === 15, `${body.joints} joints, ${report.timings.secondsPerFrame}s per frame; toasts: ${(await toasts()).join(' | ')}`);
  check('Head tracked on most frames', body.headFrames >= Math.ceil(last * 0.7), `${body.headFrames}/${last} frames, frame 1 at ${JSON.stringify(body.sample)}`);
  await page.evaluate(() => { PopaiApp.setFrame(1); }); await page.waitForTimeout(400); await shot('2-tracked.png');

  // custom point: place on the head position of frame 1 and track forward
  const head1 = await page.evaluate(() => { const h = PopaiApp.S.doc.mocap.points.find((p) => p.body === 'head'); const k = h && (h.k[1] || h.k[Object.keys(h.k)[0]]); return k ? { k } : null; });
  if (head1) {
    await page.evaluate((k) => PopaiApp.edit('test point', () => { const m = PopaiApp.S.doc.mocap; m.points.push({ id: 'testpt', name: 'Test point', color: '#63e6be', body: null, k: { 1: [k[0], k[1]] } }); }), head1.k);
    await page.evaluate(() => { PopaiMocap.MC.sel = 'testpt'; PopaiApp.setFrame(1); });
    t0 = Date.now(); await page.click('[data-mc=points]'); await page.waitForFunction(() => !PopaiMocap.MC.busy, null, { timeout: 60000 + last * 5000 });
    const tp = await page.evaluate(() => Object.keys(PopaiApp.S.doc.mocap.points.find((p) => p.id === 'testpt').k).length);
    check('Track points follows a custom point', tp >= 2, `${tp} frames in ${((Date.now() - t0) / 1000).toFixed(1)}s (the point may stop early if the feature changes a lot — that is expected); toasts: ${(await toasts()).join(' | ')}`);
  } else check('Track points follows a custom point', false, 'no head position to start from');

  // links: auto-link all bones at frame 1
  await page.evaluate(() => { const S = PopaiApp.S, B = PopaiApp.findLayer(S.doc.mocap.rig); PopaiApp.setFrame(1); S.selBones = new Set(B.bones.map((b) => b.id)); S.selBone = null; });
  await page.click('[data-mc=link]'); await page.waitForTimeout(300);
  const links = await page.evaluate(() => { const S = PopaiApp.S, m = S.doc.mocap, B = PopaiApp.findLayer(m.rig); return m.links.map((l) => ({ bone: B.bones.find((b) => b.id === l.bone)?.name, mode: l.mode, to: m.points.find((p) => p.id === l.to)?.name, from: l.from ? m.points.find((p) => p.id === l.from)?.name : null })); });
  check('Link selected bones creates a link per bone', links.length === rig.bones, `${links.length} links: ` + links.map((l) => `${l.bone}→${l.mode}:${l.to}${l.from ? ' from ' + l.from : ''}`).join(', '));
  report.links = links;

  // click to link: click a bone, then two spots on the video (tip, then base) with real mouse clicks
  {
    const pagePt = (c) => page.evaluate((c) => { const St = PopaiApp.Stage, r = St.cv.getBoundingClientRect(); return [r.left + c[0] / St.dpr, r.top + c[1] / St.dpr]; }, c);
    const bn = await page.evaluate(() => { const B = PopaiApp.findLayer(PopaiApp.S.doc.mocap.rig); PopaiApp.setFrame(1); const x = PopaiApp.boneScreen(B, false).find((q) => !q.b.pin && q.b.len > 20) || PopaiApp.boneScreen(B, false)[0]; return { name: x.b.name, c: [x.base[0] + (x.tip[0] - x.base[0]) * 0.55, x.base[1] + (x.tip[1] - x.base[1]) * 0.55] }; });
    const vw = vid.vw, vh = vid.vh, before = await page.evaluate(() => PopaiApp.S.doc.mocap.points.length);
    await page.click('[data-mc=clicklink]');
    await page.mouse.click(...(await pagePt(bn.c))); await page.waitForTimeout(150);
    for (const [u, w] of [[vw * 0.37, vh * 0.31], [vw * 0.63, vh * 0.69]]) { const c = await page.evaluate(([u, w]) => PopaiMocap._v2canvas(u, w), [u, w]); await page.mouse.click(...(await pagePt(c))); await page.waitForTimeout(150); }
    const st = await page.evaluate(() => document.getElementById('mcStatus')?.textContent || '');
    await shot('2b-click-link.png'); await page.keyboard.press('Escape');
    const res = await page.evaluate((n) => { const m = PopaiApp.S.doc.mocap, B = PopaiApp.findLayer(m.rig), b = B.bones.find((x) => x.name === n), l = m.links.find((x) => x.bone === b.id); return { link: l && { mode: l.mode, to: (m.points.find((p) => p.id === l.to) || {}).name, from: (m.points.find((p) => p.id === l.from) || {}).name }, points: m.points.length, mode: !!PopaiMocap.MC.link }; }, bn.name);
    check('Click to link: bone + spots on the video make a link', res.link && res.points >= before && !res.mode, `${bn.name} → ${JSON.stringify(res.link)}; status: ${st}`);
  }
  // bake
  await page.click('[data-mc=bake]'); await page.waitForTimeout(500);
  const baked = await page.evaluate((n) => { const B = PopaiApp.findLayer(PopaiApp.S.doc.mocap.rig); const chans = Object.entries(B.ch).filter(([k]) => k.startsWith('bone:'));
    return { channels: chans.length, keys: chans.reduce((s, [, c]) => s + c.keys.filter((q) => q.f >= 1 && q.f <= n).length, 0), anyNaN: chans.some(([, c]) => c.keys.some((q) => JSON.stringify(q.v).includes('null'))) }; }, last);
  check('Bake to keys writes bone keys', baked.channels > 0 && baked.keys >= last, `${baked.channels} channels, ${baked.keys} keys`);
  check('Baked keys are valid numbers', !baked.anyNaN);
  const undo = await page.evaluate(() => { const B = () => PopaiApp.findLayer(PopaiApp.S.doc.mocap.rig); const before = Object.keys(B().ch).length; PopaiApp.runCmd('edit.undo'); const after = Object.keys(B().ch).length; PopaiApp.runCmd('edit.redo'); return { before, after, redo: Object.keys(B().ch).length }; }).catch((e) => ({ err: e.message }));
  check('Undo/redo of the bake works', undo.after < undo.before && undo.redo === undo.before, JSON.stringify(undo));
  await page.evaluate((n) => PopaiApp.setFrame(Math.ceil(n / 2)), last); await page.waitForTimeout(500); await shot('3-baked.png');

  // export
  const ex = await page.evaluate(() => { const B = PopaiApp.findLayer(PopaiApp.S.doc.mocap.rig); return PopaiMocap.mcExportText(B); });
  fs.writeFileSync(path.join(out, 'export.popaianim'), ex.text);
  const lines = ex.text.trim().split(/\r?\n/), bad = lines.filter((l) => !/^(popaianim 1|# .*|(angle|lpos|pos) .+|\d+ -?\d+(\.\d+)?( -?\d+(\.\d+)?)?)$/.test(l));
  check('Export to Moho produces a valid .popaianim', lines[0] === 'popaianim 1' && ex.tracks > 0 && !bad.length, `${ex.tracks} tracks, ${lines.length} lines${bad.length ? '; bad lines: ' + bad.slice(0, 3).join(' / ') : ''}`);
  check('Export has no frame 0 keys (Moho setup frame untouched)', !lines.some((l) => /^0 /.test(l)));

  // project save/load keeps tracking
  const saved = await page.evaluate(() => { const js = PopaiMocap._engine.serialize(); const o = JSON.parse(js); PopaiMocap._engine.validateProject(o); return { points: o.doc.mocap.points.length, bytes: js.length }; }).catch((e) => ({ err: e.message }));
  check('Project with mocap data saves and validates', saved.points >= 15, JSON.stringify(saved));
  // panel screenshot
  const side = await page.$('#sidePanel'); if (side) await side.screenshot({ path: path.join(out, '4-panel.png') });
} catch (e) {
  if (e.message !== 'stop') check('Unexpected error', false, e.stack || e.message);
  await shot('error.png');
} finally {
  report.toasts = await allToasts();
  const cspOrWasm = report.console.filter((l) => /Content Security|wasm|WebAssembly|backend/i.test(l));
  check('No WebAssembly / security-policy errors in the console', !cspOrWasm.length, cspOrWasm.slice(0, 2).join(' | '));
  await browser.close(); server.close();
}
finish();
