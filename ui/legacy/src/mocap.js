/* ===================== Popai Animator — Mocap: video tracking -> bone keys, Moho rig round trip =====================
   Workflow: import a Moho rig (.popairig) or use any bone layer -> load a video -> track the body (AI) and/or
   click-to-track points -> link bones to points (Aim or Move) -> bake to ordinary bone keys -> edit them on the
   timeline -> export .popaianim and import it in Moho with the Popai Mocap tool.
   Tracks are stored in video pixels in S.doc.mocap; the video itself is not saved in the project. */

const MC = { video: null, url: '', ready: false, busy: null, stop: false, status: '', armAdd: false, drag: null, hooked: false, ortP: null, grab: null, lb: null, sel: null, pending: -1, link: null };
const MOCAP_BODY = [
  ['head', 'Head', '#ffd166'], ['neck', 'Neck', '#ffd166'], ['hips', 'Hips', '#ffd166'],
  ['l_shoulder', 'L shoulder', '#4dabf7'], ['r_shoulder', 'R shoulder', '#ff6b6b'],
  ['l_elbow', 'L elbow', '#4dabf7'], ['r_elbow', 'R elbow', '#ff6b6b'],
  ['l_wrist', 'L hand', '#4dabf7'], ['r_wrist', 'R hand', '#ff6b6b'],
  ['l_hip', 'L hip', '#4dabf7'], ['r_hip', 'R hip', '#ff6b6b'],
  ['l_knee', 'L knee', '#4dabf7'], ['r_knee', 'R knee', '#ff6b6b'],
  ['l_ankle', 'L foot', '#4dabf7'], ['r_ankle', 'R foot', '#ff6b6b'],
];
const MOCAP_LINES = [['head', 'neck'], ['neck', 'hips'], ['neck', 'l_shoulder'], ['neck', 'r_shoulder'], ['l_shoulder', 'l_elbow'], ['l_elbow', 'l_wrist'],
  ['r_shoulder', 'r_elbow'], ['r_elbow', 'r_wrist'], ['hips', 'l_hip'], ['hips', 'r_hip'], ['l_hip', 'l_knee'], ['l_knee', 'l_ankle'], ['r_hip', 'r_knee'], ['r_knee', 'r_ankle']];
const MOCAP_COCO = ['nose', 'l_eye', 'r_eye', 'l_ear', 'r_ear', 'l_shoulder', 'r_shoulder', 'l_elbow', 'r_elbow', 'l_wrist', 'r_wrist', 'l_hip', 'r_hip', 'l_knee', 'r_knee', 'l_ankle', 'r_ankle'];
const MOCAP_POINT_COLORS = ['#63e6be', '#d68cff', '#ffa94d', '#ff8fb1', '#a9e34b', '#74c0fc', '#ffe066'];

function mcDefault() {
  return { v: 1, rig: null, video: { name: '', vw: 0, vh: 0, dur: 0, start: 1, scale: 1, x: 0, y: 0, opacity: 0.6, top: false, show: true },
    points: [], links: [], smooth: 2, scale: 1, step: 1, from: 1, to: S.doc ? S.doc.end : 72 };
}
function mcGet() { return (S.doc && S.doc.mocap) || mcDefault(); }
function mcEdit(label, fn) { return edit(label, () => { if (!S.doc.mocap) S.doc.mocap = mcDefault(); return fn(S.doc.mocap); }); }
function mcRig() {
  const m = mcGet(), L = m.rig && findLayer(m.rig);
  if (L && L.type === 'bone') return L;
  return activeBoneLayer();
}
function mcBoneLayers() { return allLayers().filter((L) => L.type === 'bone'); }

// ---------- video <-> document space ----------
function mcFit(m = mcGet()) {
  const v = m.video; if (!v.vw || !v.vh) return null;
  const s = Math.min(S.doc.w / v.vw, S.doc.h / v.vh) * (v.scale || 1);
  return { s, ox: v.x || 0, oy: v.y || 0, vw: v.vw, vh: v.vh };
}
function mcV2D(u, w, m) { const f = mcFit(m); return f ? [(u - f.vw / 2) * f.s + f.ox, (w - f.vh / 2) * f.s + f.oy] : null; }
function mcD2V(x, y, m) { const f = mcFit(m); return f ? [(x - f.ox) / f.s + f.vw / 2, (y - f.oy) / f.s + f.vh / 2] : null; }
function mcTime(f, m = mcGet()) { return (f - (m.video.start ?? 1)) / S.doc.fps; }

// cleaned, gap-filled, smoothed track of one point over [f0, f1] in document space
function mcSeries(p, f0, f1, smooth = 0, m = mcGet()) {
  const n = f1 - f0 + 1; if (n < 1) return null;
  const raw = new Array(n).fill(null); let any = false;
  for (let i = 0; i < n; i++) { const k = p.k && p.k[f0 + i]; if (k) { raw[i] = mcV2D(k[0], k[1], m); any = any || !!raw[i]; } }
  if (!any) return null;
  // fill gaps: linear between known values, hold at the ends
  let prev = -1;
  for (let i = 0; i < n; i++) {
    if (!raw[i]) continue;
    if (prev < 0) for (let j = 0; j < i; j++) raw[j] = raw[i].slice();
    else for (let j = prev + 1; j < i; j++) { const t = (j - prev) / (i - prev); raw[j] = [raw[prev][0] + (raw[i][0] - raw[prev][0]) * t, raw[prev][1] + (raw[i][1] - raw[prev][1]) * t]; }
    prev = i;
  }
  for (let j = prev + 1; j < n; j++) raw[j] = raw[prev].slice();
  let out = raw;
  const r = Math.max(0, Math.round(smooth || 0));
  if (r > 0) {
    out = raw.map((_, i) => {
      let sx = 0, sy = 0, sw = 0;
      for (let j = Math.max(0, i - r); j <= Math.min(n - 1, i + r); j++) { const w = r + 1 - Math.abs(j - i); sx += raw[j][0] * w; sy += raw[j][1] * w; sw += w; }
      return [sx / sw, sy / sw];
    });
  }
  return (f) => out[clamp(Math.round(f) - f0, 0, n - 1)];
}

// ---------- bake: links -> bone keys ----------
// links: [{id, bone, mode:'aim'|'move', to, from, offset}]; series: pointId -> f => [x,y] in document space
function mcBakeInto(B, links, series, f0, f1, opt = {}) {
  const order = new Map(B.bones.map((b, i) => [b.id, i]));
  const L = links.filter((l) => order.has(l.bone) && series[l.to] && (!l.from || series[l.from])).sort((a, b) => order.get(a.bone) - order.get(b.bone));
  if (!L.length) return 0;
  const step = Math.max(1, Math.round(opt.step || 1)), scale = Number.isFinite(opt.scale) ? opt.scale : 1;
  const frames = []; for (let f = f0; f <= f1; f += step) frames.push(f); if (frames[frames.length - 1] !== f1) frames.push(f1);
  const layerInv = (f) => M.inv(evalLC(B, f).world);
  // offsets are measured on the first baked frame, from the pose the bone has before baking
  const ref = {};
  for (const l of L) {
    const f = f0, fr = boneFrames(B, f, null, true), F = fr[l.bone].F, iW = layerInv(f);
    const to = M.ap(iW, ...series[l.to](f));
    if (l.mode === 'aim') {
      const from = l.from ? M.ap(iW, ...series[l.from](f)) : M.ap(F, 0, 0);
      ref[l.id] = { off: Math.atan2(F[1], F[0]) - Math.atan2(to[1] - from[1], to[0] - from[0]) };
    } else ref[l.id] = { base: M.ap(F, 0, 0), start: to };
  }
  for (const l of L) {
    const path = 'bone:' + l.bone + (l.mode === 'aim' ? ':a' : ':p'), ch = B.ch[path];
    if (ch) { ch.keys = ch.keys.filter((k) => k.f < f0 || k.f > f1); if (!ch.keys.length) delete B.ch[path]; }
  }
  const prevA = {}; let n = 0;
  for (const f of frames) {
    const iW = layerInv(f);
    for (const l of L) {
      const fr = boneFrames(B, f, null, true), me = fr[l.bone], par = me.b.parent && fr[me.b.parent];
      const PF = par ? par.F : M.I(), ps = par ? par.s : 1;
      const to = M.ap(iW, ...series[l.to](f));
      if (l.mode === 'aim') {
        const from = l.from ? M.ap(iW, ...series[l.from](f)) : M.ap(me.F, 0, 0);
        if (Math.hypot(to[0] - from[0], to[1] - from[1]) < 1e-6) continue;
        let wa = Math.atan2(to[1] - from[1], to[0] - from[0]); if (l.offset) wa += ref[l.id].off;
        let a = (wa - Math.atan2(PF[1], PF[0])) / DEG;
        const pv = prevA[l.id] ?? val(B, 'bone:' + l.bone + ':a', f);
        a = pv + ((((a - pv + 180) % 360) + 360) % 360 - 180); prevA[l.id] = a;
        setVal(B, 'bone:' + l.bone + ':a', round(a, 3), f, true);
      } else {
        let P = to;
        if (l.offset) { const r = ref[l.id]; P = [r.base[0] + (to[0] - r.start[0]) * scale, r.base[1] + (to[1] - r.start[1]) * scale]; }
        const lp = M.ap(M.inv(PF), P[0], P[1]);
        setVal(B, 'bone:' + l.bone + ':p', [round(lp[0] / ps, 3), round(lp[1] / ps, 3)], f, true);
      }
      n++;
    }
  }
  return n;
}
function mcBake() {
  const m = mcGet(), B = mcRig();
  if (!B) return toast('Pick the rig (a bone layer) first', 'err');
  if (!m.links.length) return toast('Link at least one bone to a point first', 'err');
  if (!mcFit(m)) return toast('Load the video first', 'err');
  const f0 = Math.max(1, Math.round(m.from || 1)), f1 = Math.max(f0, Math.round(m.to || S.doc.end));
  const series = {};
  for (const p of m.points) { const s = mcSeries(p, f0, f1, m.smooth, m); if (s) series[p.id] = s; }
  const missing = m.links.filter((l) => !series[l.to] || (l.from && !series[l.from]));
  let n = 0;
  const ok = edit('Bake mocap to keys', () => { n = mcBakeInto(B, m.links, series, f0, f1, { step: m.step, scale: m.scale }); if (f1 > S.doc.end) S.doc.end = f1; });
  if (ok === false) return;
  if (!n) return toast('Nothing baked — the linked points have no tracking in that range', 'err');
  toast(`Baked ${n} keys, frames ${f0}–${f1}${missing.length ? ` · ${missing.length} link(s) skipped (no tracking)` : ''}. Edit them on the timeline like any keys.`, 'ok');
}

// ---------- Moho round trip ----------
function mcImportRigText(text) {
  let j; try { j = JSON.parse(text); } catch (e) { throw new Error("This isn't a .popairig file"); }
  if (!j || j.format !== 'popairig' || !Array.isArray(j.bones) || !j.bones.length) throw new Error("This isn't a .popairig file (or it has no bones)");
  if (j.bones.length > 2000) throw new Error('Too many bones');
  const num = (v) => (Number.isFinite(+v) ? +v : 0);
  let B = null;
  edit('Import Moho rig', () => {
    if (!S.doc.layers.length && j.width >= 16 && j.height >= 16 && j.width <= 8192 && j.height <= 8192) {
      S.doc.w = Math.round(j.width); S.doc.h = Math.round(j.height);
      if (j.fps >= 1 && j.fps <= 120) S.doc.fps = Math.round(j.fps);
    }
    const k = S.doc.h / 2;
    B = mkLayer('bone', String(j.layer || 'Moho rig'));
    B.moho = { document: String(j.document || ''), layer: String(j.layer || '') };
    const ids = j.bones.map(() => uid('b'));
    j.bones.forEach((m, i) => {
      const pin = !!m.pin, len = pin ? 6 : Math.max(1, num(m.length) * k), pi = Math.round(num(m.parent));
      const b = { id: ids[i], name: String(m.name || 'Bone ' + (i + 1)), parent: pi >= 0 && pi < ids.length && pi !== i ? ids[pi] : null,
        x: round(num(m.x) * k, 3), y: round(-num(m.y) * k, 3), a: round(-num(m.angle) / DEG, 3), len: round(len, 2), s: 1, str: round(len * 0.45, 2) };
      if (pin) b.pin = true;
      B.bones.push(b);
    });
    sortBones(B);
    S.doc.layers.unshift(B); S.selLayers = [B.id];
    if (!S.doc.mocap) S.doc.mocap = mcDefault();
    S.doc.mocap.rig = B.id;
  });
  return B;
}
function mcExportText(B) {
  const k = S.doc.h / 2, lines = ['popaianim 1', '# Popai Animator mocap: ' + B.name.replace(/\s+/g, ' ')];
  let tracks = 0;
  for (const b of B.bones) for (const prop of ['a', 'p']) {
    const path = 'bone:' + b.id + ':' + prop, ch = B.ch[path];
    if (!ch || !ch.keys.some((q) => q.f > 0)) continue;
    const fs = ch.keys.map((q) => q.f), a0 = Math.max(1, Math.min(...fs)), a1 = Math.max(...fs);
    lines.push((prop === 'a' ? 'angle ' : 'lpos ') + b.name); tracks++;
    for (let f = a0; f <= a1; f++) {
      const v = val(B, path, f);
      lines.push(prop === 'a' ? f + ' ' + (-v * DEG).toFixed(6) : f + ' ' + (v[0] / k).toFixed(6) + ' ' + (-v[1] / k).toFixed(6));
    }
  }
  return { text: lines.join('\n') + '\n', tracks };
}
async function mcSaveText(text, name, desc, ext) {
  if (window.showSaveFilePicker) {
    try {
      const h = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: desc, accept: { 'application/octet-stream': [ext] } }] });
      const w = await h.createWritable(); await w.write(text); await w.close(); return true;
    } catch (e) { if (e && e.name === 'AbortError') return false; }
  }
  await download(new Blob([text], { type: 'text/plain' }), name); return true;
}
function mcImportRig() {
  pickFile('.popairig,application/json', async (file) => {
    try { const B = mcImportRigText(await readAsText(file)); toast(`Imported “${B.name}” — ${B.bones.length} bones`, 'ok'); }
    catch (e) { toast(e.message, 'err'); }
  });
}
async function mcExport() {
  const B = mcRig(); if (!B) return toast('Pick the rig (a bone layer) first', 'err');
  const r = mcExportText(B); if (!r.tracks) return toast('This rig has no animation to export — bake first', 'err');
  if (await mcSaveText(r.text, (B.name || 'rig').replace(/[^\w\- ]+/g, '_') + '.popaianim', 'Popai mocap animation', '.popaianim'))
    toast(`Exported ${r.tracks} bone tracks. In Moho: Popai Mocap tool → Import animation`, 'ok');
}

// ---------- video ----------
function mcLoadVideo() {
  pickFile('video/*,.mp4,.mov,.webm,.mkv,.m4v', async (file) => {
    const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto';
    const url = URL.createObjectURL(file); v.src = url;
    try {
      await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error("This video can't be played here — try an MP4 (H.264)")); });
    } catch (e) { URL.revokeObjectURL(url); return toast(e.message, 'err'); }
    if (MC.url) URL.revokeObjectURL(MC.url);
    MC.video = v; MC.url = url; MC.ready = true; v.onseeked = () => requestDraw();
    const old = mcGet().video, changed = old.vw && (old.vw !== v.videoWidth || old.vh !== v.videoHeight) && mcGet().points.length;
    mcEdit('Load mocap video', (m) => {
      Object.assign(m.video, { name: file.name, vw: v.videoWidth, vh: v.videoHeight, dur: round(v.duration || 0, 3) });
      const last = (m.video.start ?? 1) + Math.max(0, Math.ceil((v.duration || 0) * S.doc.fps) - 1);
      if (last > S.doc.end) S.doc.end = last;
      if (!m.to || m.to < m.from || m.to > last || m.to === S.doc.end) m.to = Math.max(m.from || 1, last);
    });
    toast(changed ? 'Video loaded — its size differs from the one you tracked before, so the old points may not line up' : `Loaded ${file.name}`, changed ? 'err' : 'ok');
  });
}
function mcSyncVideo(f) {
  const v = MC.video; if (!v || !MC.ready) return;
  const m = mcGet(), t = clamp(mcTime(f, m), 0, Math.max(0, (v.duration || 0) - 0.001));
  if (MC.busy) return; // tracking owns the video while it runs
  if (v.seeking) { MC.pending = t; return; }
  if (Math.abs(v.currentTime - t) > 0.25 / S.doc.fps) v.currentTime = t;
}
function mocapDrawVideo(ctx, V, top) {
  const m = S.doc && S.doc.mocap; if (!m || !MC.video || !MC.ready || !m.video.show || !!m.video.top !== top || S.outputOnly) return;
  if (MC.pending >= 0 && !MC.video.seeking) { MC.video.currentTime = MC.pending; MC.pending = -1; } else mcSyncVideo(S.frame);
  const f = mcFit(m); if (!f) return;
  ctx.save(); M.set(ctx, V); ctx.globalAlpha = clamp(m.video.opacity ?? 0.6, 0, 1);
  try { ctx.drawImage(MC.video, -f.vw / 2 * f.s + f.ox, -f.vh / 2 * f.s + f.oy, f.vw * f.s, f.vh * f.s); } catch (e) { /* frame not ready */ }
  ctx.restore();
}
function mocapDrawOverlay(ctx) {
  const m = S.doc && S.doc.mocap; if (!m || currentTab !== 'mocap' || !mcFit(m)) return;
  const V = viewM(), dpr = Stage.dpr, at = {};
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
  for (const p of m.points) { const k = p.k && p.k[S.frame]; if (k) { const d = mcV2D(k[0], k[1], m); at[p.id] = M.ap(V, d[0], d[1]); } }
  const byBody = Object.fromEntries(m.points.filter((p) => p.body).map((p) => [p.body, p.id]));
  ctx.lineWidth = 2 * dpr; ctx.strokeStyle = 'rgba(255,255,255,.55)';
  for (const [a, b] of MOCAP_LINES) { const A = at[byBody[a]], Bp = at[byBody[b]]; if (A && Bp) { ctx.beginPath(); ctx.moveTo(...A); ctx.lineTo(...Bp); ctx.stroke(); } }
  // links: dashed line from the point to the bone it drives
  const B = mcRig();
  if (B) {
    let bs = []; try { bs = boneScreen(B, true); } catch (e) { bs = []; }
    const byId = Object.fromEntries(bs.map((x) => [x.id, x]));
    ctx.setLineDash([5 * dpr, 4 * dpr]); ctx.lineWidth = 1.5 * dpr; ctx.strokeStyle = 'rgba(255,209,102,.9)';
    for (const l of m.links) { const bn = byId[l.bone], P = at[l.to]; if (!bn || !P) continue; const E = l.mode === 'aim' ? bn.tip : bn.base; ctx.beginPath(); ctx.moveTo(...P); ctx.lineTo(...E); ctx.stroke(); }
    ctx.setLineDash([]);
  }
  for (const p of m.points) {
    const P = at[p.id]; if (!P) continue; const r = (p.id === MC.sel ? 7 : 5) * dpr;
    ctx.beginPath(); ctx.arc(P[0], P[1], r, 0, Math.PI * 2); ctx.fillStyle = p.color || '#63e6be'; ctx.fill();
    ctx.lineWidth = (p.id === MC.sel ? 2.5 : 1.5) * dpr; ctx.strokeStyle = '#111'; ctx.stroke();
    if (p.id === MC.sel) { ctx.font = `${11 * dpr}px Inter, system-ui, sans-serif`; ctx.fillStyle = '#fff'; ctx.fillText(p.name, P[0] + 9 * dpr, P[1] - 7 * dpr); }
  }
  if (MC.link) {
    const L = MC.link;
    for (const p of L.newPts) { const k = p.k[S.frame]; if (!k) continue; const d = mcV2D(k[0], k[1], m), P = M.ap(V, d[0], d[1]); ctx.beginPath(); ctx.arc(P[0], P[1], 6 * dpr, 0, Math.PI * 2); ctx.fillStyle = p.color; ctx.fill(); ctx.lineWidth = 2 * dpr; ctx.strokeStyle = '#fff'; ctx.stroke(); }
    if (L.bone && B) { const bn = boneScreen(B, true).find((x) => x.id === L.bone); if (bn) { ctx.lineWidth = 6 * dpr; ctx.lineCap = 'round'; ctx.strokeStyle = 'rgba(255,209,102,.85)'; ctx.beginPath(); ctx.moveTo(...bn.base); ctx.lineTo(...bn.tip); ctx.stroke(); } }
    const msg = mcLinkPrompt(); ctx.font = `600 ${12 * dpr}px Inter, system-ui, sans-serif`; const w = ctx.measureText(msg).width + 16 * dpr;
    ctx.fillStyle = 'rgba(20,20,24,.85)'; ctx.fillRect(10 * dpr, 40 * dpr, w, 22 * dpr); ctx.fillStyle = '#ffd166'; ctx.fillText(msg, 18 * dpr, 55 * dpr);
  }
  if (MC.armAdd) { ctx.font = `${12 * dpr}px Inter, system-ui, sans-serif`; ctx.fillStyle = '#ffd166'; ctx.fillText('Click the video to place a point', 14 * dpr, 55 * dpr); }
  ctx.restore();
}

// ---------- click-to-link: click a bone, then the spot on the video it should follow ----------
// MC.link = { stage: 'bone' | 'to' | 'from', bone, to, newPts: [] }
function mcLinkStart() {
  if (!mcRig()) return toast('Pick the rig (a bone layer) first', 'err');
  if (!mcFit()) return toast('Load the video first', 'err');
  MC.link = MC.link ? null : { stage: 'bone', newPts: [] }; MC.armAdd = false;
  mcStatus(MC.link ? 'Click a bone on the rig.' : ''); _panelsDirty = true; requestDraw();
}
function mcLinkPrompt() {
  const L = MC.link; if (!L) return '';
  const B = mcRig(), name = L.bone && B ? (B.bones.find((b) => b.id === L.bone) || {}).name : '';
  return L.stage === 'bone' ? 'Click a bone on the rig  (Esc to finish)'
    : L.stage === 'to' ? `Click the spot on the video for “${name}”${mcLinkIsMove(B, L.bone) ? ' to follow' : ' to point at'}  (Shift-click: follow instead)`
    : `Now click where “${name}” starts on the video`;
}
function mcLinkIsMove(B, id) { const b = B && B.bones.find((x) => x.id === id); return !!b && (b.pin || (b.len < 12 && !B.bones.some((x) => x.parent === id))); }
function mcHitBone(B, sx, sy) {
  let best = null, bd = 9 * Stage.dpr;
  for (const x of boneScreen(B, false)) {
    const [ax, ay] = x.base, [bx, by] = x.tip, vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy;
    const t = L2 ? clamp(((sx - ax) * vx + (sy - ay) * vy) / L2, 0, 1) : 0, d = Math.hypot(sx - ax - vx * t, sy - ay - vy * t);
    if (d < bd) { bd = d; best = x.id; }
  }
  return best;
}
// an existing point under the cursor on this frame, else a new point at that spot (added when the link is made)
function mcPointAt(m, sx, sy, name) {
  const V = viewM(), L = MC.link;
  let best = null, bd = 11 * Stage.dpr;
  const cand = m.points.map((p) => ({ id: p.id, k: p.k && p.k[S.frame] })).concat(L.newPts.map((p) => ({ id: p.id, k: p.k[S.frame] })));
  for (const c of cand) { if (!c.k) continue; const d = mcV2D(c.k[0], c.k[1], m), P = M.ap(V, d[0], d[1]), dist = Math.hypot(P[0] - sx, P[1] - sy); if (dist < bd) { bd = dist; best = c.id; } }
  if (best) return best;
  const d = M.ap(M.inv(V), sx, sy), uv = mcD2V(d[0], d[1], m), n = m.points.filter((p) => !p.body).length + L.newPts.length;
  const p = { id: uid('mp'), name: name.slice(0, 60), color: MOCAP_POINT_COLORS[n % MOCAP_POINT_COLORS.length], body: null, k: { [S.frame]: [round(uv[0], 2), round(uv[1], 2)] } };
  L.newPts.push(p); return p.id;
}
function mcLinkClick(e, sx, sy) {
  const L = MC.link, m = mcGet(), B = mcRig(); if (!B) { MC.link = null; return; }
  if (L.stage === 'bone') {
    const id = mcHitBone(B, sx, sy); if (!id) { mcStatus('No bone there — click right on a bone.'); return; }
    L.bone = id; L.to = null; L.from = null; L.stage = 'to'; L.move = false; S.selBone = id; S.selBones = new Set([id]);
  } else if (L.stage === 'to') {
    const b = B.bones.find((x) => x.id === L.bone);
    L.move = e.shiftKey || mcLinkIsMove(B, L.bone);
    L.to = mcPointAt(m, sx, sy, b.name + (L.move ? '' : ' tip'));
    if (L.move) return mcLinkFinish();
    // chain: aim from the parent's tracked point when this bone starts at the parent's tip
    const par = b.parent && B.bones.find((x) => x.id === b.parent), pl = par && m.links.find((l) => l.bone === par.id);
    if (pl && pl.to !== L.to && Math.hypot(b.x - par.len, b.y) <= Math.max(6, par.len * 0.2)) { L.from = pl.to; return mcLinkFinish(); }
    L.stage = 'from';
  } else if (L.stage === 'from') {
    const b = B.bones.find((x) => x.id === L.bone);
    L.from = mcPointAt(m, sx, sy, b.name + ' base');
    if (L.from === L.to) { L.from = null; mcStatus('That is the same spot — click where the bone starts.'); return; }
    return mcLinkFinish();
  }
  mcStatus(mcLinkPrompt()); _panelsDirty = true; requestDraw();
}
function mcLinkFinish() {
  const L = MC.link, B = mcRig(), name = (B.bones.find((b) => b.id === L.bone) || {}).name;
  const used = new Set([L.to, L.from]), add = L.newPts.filter((p) => used.has(p.id));
  mcEdit('Link bone to video', (mm) => {
    for (const p of add) mm.points.push(JSON.parse(JSON.stringify(p)));
    mm.links = mm.links.filter((l) => l.bone !== L.bone);
    mm.links.push({ id: uid('mk'), bone: L.bone, mode: L.move ? 'move' : 'aim', to: L.to, from: L.move ? null : L.from || null, offset: !!L.move });
  });
  const pts = mcGet().points, nm = (id) => (pts.find((p) => p.id === id) || {}).name;
  MC.link = { stage: 'bone', newPts: [] }; MC.sel = L.to;
  const newOnes = add.length ? ` New point${add.length > 1 ? 's' : ''} — press Track points → to follow ${add.length > 1 ? 'them' : 'it'} through the video.` : '';
  mcStatus(`Linked “${name}” → ${L.move ? 'follows' : 'points at'} “${nm(L.to)}”${!L.move && L.from ? ` from “${nm(L.from)}”` : ''}.${newOnes} Click the next bone, or Esc to finish.`);
  _panelsDirty = true; requestDraw();
}

// ---------- stage interaction: place and drag points (only while the Mocap tab is open) ----------
function mcHook() {
  if (MC.hooked || !Stage.cv || !Stage.cv.addEventListener) return; MC.hooked = true;
  const pos = (e) => { const r = Stage.cv.getBoundingClientRect(); return [(e.clientX - r.left) * Stage.dpr, (e.clientY - r.top) * Stage.dpr]; };
  const stop = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
  Stage.cv.addEventListener('pointerdown', (e) => {
    if (currentTab !== 'mocap' || e.button !== 0 || MC.busy || Stage.space) return;
    const m = mcGet(); if (!mcFit(m)) return;
    const [sx, sy] = pos(e), V = viewM(), d = M.ap(M.inv(V), sx, sy);
    if (MC.link) { stop(e); mcLinkClick(e, sx, sy); return; }
    if (MC.armAdd) {
      stop(e); MC.armAdd = false;
      const uv = mcD2V(d[0], d[1], m), n = m.points.filter((p) => !p.body).length + 1;
      mcEdit('Add mocap point', (mm) => { const p = { id: uid('mp'), name: 'Point ' + n, color: MOCAP_POINT_COLORS[(n - 1) % MOCAP_POINT_COLORS.length], body: null, k: {} }; p.k[S.frame] = [round(uv[0], 2), round(uv[1], 2)]; mm.points.push(p); MC.sel = p.id; });
      return;
    }
    let best = null, bd = 10 * Stage.dpr;
    for (const p of m.points) { const k = p.k && p.k[S.frame]; if (!k) continue; const dd = mcV2D(k[0], k[1], m), P = M.ap(V, dd[0], dd[1]), dist = Math.hypot(P[0] - sx, P[1] - sy); if (dist < bd) { bd = dist; best = p; } }
    if (!best) return;
    stop(e); Stage.cv.setPointerCapture(e.pointerId); MC.sel = best.id; MC.drag = { id: best.id, began: false }; _panelsDirty = true; requestDraw();
  }, true);
  Stage.cv.addEventListener('pointermove', (e) => {
    if (!MC.drag) return; stop(e);
    const m = S.doc.mocap, p = m && m.points.find((x) => x.id === MC.drag.id); if (!p) return;
    if (!MC.drag.began) { beginEdit('Move mocap point'); MC.drag.began = true; }
    const [sx, sy] = pos(e), d = M.ap(M.inv(viewM()), sx, sy), uv = mcD2V(d[0], d[1], m);
    p.k[S.frame] = [round(uv[0], 2), round(uv[1], 2)]; REV++; requestDraw();
  }, true);
  const end = (e) => { if (!MC.drag) return; stop(e); if (MC.drag.began) commitEdit(); MC.drag = null; };
  Stage.cv.addEventListener('pointerup', end, true); Stage.cv.addEventListener('pointercancel', end, true);
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || (!MC.link && !MC.armAdd)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (MC.link && MC.link.stage !== 'bone') MC.link = { stage: 'bone', newPts: [] }; else MC.link = null;
    MC.armAdd = false; mcStatus(MC.link ? mcLinkPrompt() : ''); _panelsDirty = true; requestDraw();
  }, true);
}

// ---------- frame grabbing ----------
async function mcFrameAt(t) {
  const v = MC.video;
  t = clamp(t, 0, Math.max(0, (v.duration || 0) - 0.001));
  if (Math.abs(v.currentTime - t) > 1e-4 || v.readyState < 2) {
    await new Promise((res) => { const done = () => { v.removeEventListener('seeked', done); res(); }; v.addEventListener('seeked', done); v.currentTime = t; setTimeout(done, 4000); });
  }
  if (v.requestVideoFrameCallback) await new Promise((r) => { let ok = false; v.requestVideoFrameCallback(() => { ok = true; r(); }); setTimeout(() => { if (!ok) r(); }, 80); });
  const c = MC.grab || (MC.grab = document.createElement('canvas')), k = Math.min(1, 960 / v.videoWidth);
  c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(v, 0, 0, c.width, c.height);
  return { c, x, k };
}

// ---------- AI body tracking (YOLO pose, onnxruntime-web) ----------
function mcOrt() {
  if (MC.ortP) return MC.ortP;
  MC.ortP = (async () => {
    const base = new URL('vendor/ort/', document.baseURI).href;
    const ort = await import(/* @vite-ignore */ base + 'ort.wasm.min.mjs');
    ort.env.wasm.wasmPaths = base;
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
    const sess = await ort.InferenceSession.create(new URL('models/popai_pose.onnx', document.baseURI).href, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    return { ort, sess };
  })();
  MC.ortP.catch(() => { MC.ortP = null; });
  return MC.ortP;
}
function mcIou(a, b) {
  const x0 = Math.max(a[0], b[0]), y0 = Math.max(a[1], b[1]), x1 = Math.min(a[2], b[2]), y1 = Math.min(a[3], b[3]);
  const i = Math.max(0, x1 - x0) * Math.max(0, y1 - y0), u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i;
  return u > 0 ? i / u : 0;
}
// decodes YOLO-pose output [1, 56, A] into people in source-image pixels
function mcDecodePose(out, A, map, conf = 0.3) {
  const ppl = [];
  for (let a = 0; a < A; a++) {
    const c = out[4 * A + a]; if (c < conf) continue;
    const cx = out[a], cy = out[A + a], w = out[2 * A + a], h = out[3 * A + a], kp = [];
    for (let j = 0; j < 17; j++) { const [x, y] = map(out[(5 + j * 3) * A + a], out[(6 + j * 3) * A + a]); kp.push([x, y, out[(7 + j * 3) * A + a]]); }
    const [bx0, by0] = map(cx - w / 2, cy - h / 2), [bx1, by1] = map(cx + w / 2, cy + h / 2);
    ppl.push({ c, box: [bx0, by0, bx1, by1], kp });
  }
  ppl.sort((p, q) => q.c - p.c);
  const keep = []; for (const p of ppl) { if (keep.every((q) => mcIou(p.box, q.box) < 0.5)) keep.push(p); if (keep.length >= 12) break; }
  return keep;
}
async function mcPose(img) {
  const { ort, sess } = await mcOrt(), N = 640, cw = img.c.width, ch = img.c.height;
  const r = Math.min(N / cw, N / ch), nw = Math.round(cw * r), nh = Math.round(ch * r), px = (N - nw) >> 1, py = (N - nh) >> 1;
  const lc = MC.lb || (MC.lb = document.createElement('canvas')); lc.width = lc.height = N;
  const g = lc.getContext('2d', { willReadFrequently: true }); g.fillStyle = 'rgb(114,114,114)'; g.fillRect(0, 0, N, N); g.drawImage(img.c, px, py, nw, nh);
  const d = g.getImageData(0, 0, N, N).data, n = N * N, f = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) { f[i] = d[i * 4] / 255; f[n + i] = d[i * 4 + 1] / 255; f[2 * n + i] = d[i * 4 + 2] / 255; }
  const res = await sess.run({ [sess.inputNames[0]]: new ort.Tensor('float32', f, [1, 3, N, N]) });
  const t = res[sess.outputNames[0]], A = t.dims[2];
  return mcDecodePose(t.data, A, (x, y) => [(x - px) / r / img.k, (y - py) / r / img.k]);
}
function mcBodyJoints(kp, vis = 0.3) {
  const k = Object.fromEntries(MOCAP_COCO.map((n, i) => [n, kp[i]])), J = {};
  const ok = (p) => p && p[2] >= vis, mid = (a, b) => (ok(a) && ok(b) ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : null);
  J.head = ok(k.nose) ? [k.nose[0], k.nose[1]] : mid(k.l_ear, k.r_ear);
  J.neck = mid(k.l_shoulder, k.r_shoulder); J.hips = mid(k.l_hip, k.r_hip);
  for (const n of ['l_shoulder', 'r_shoulder', 'l_elbow', 'r_elbow', 'l_wrist', 'r_wrist', 'l_hip', 'r_hip', 'l_knee', 'r_knee', 'l_ankle', 'r_ankle']) J[n] = ok(k[n]) ? [k[n][0], k[n][1]] : null;
  return J;
}
function mcRange() { const m = mcGet(); const f0 = Math.max(1, Math.round(m.from || 1)); return [f0, Math.max(f0, Math.round(m.to || S.doc.end))]; }
async function mcRun(label, fn) {
  if (MC.busy) return; if (!MC.ready) return toast('Load the video first', 'err');
  MC.busy = label; MC.stop = false; MC.status = label + '…'; _panelsDirty = true; requestDraw();
  try { await fn(); } catch (e) { console.error(e); toast(label + ' failed: ' + (e.message || e), 'err'); }
  finally { MC.busy = null; MC.status = ''; _panelsDirty = true; requestDraw(); }
}
function mcStatus(s) { MC.status = s; const el = document.getElementById('mcStatus'); if (el) el.textContent = s; }
function mcTrackBody() {
  return mcRun('Tracking body', async () => {
    mcStatus('Loading the body tracker…'); await mcOrt();
    const m = mcGet(), [f0, f1] = mcRange(), res = {}; let last = null, found = 0;
    for (const [j] of MOCAP_BODY) res[j] = {};
    for (let f = f0; f <= f1; f++) {
      if (MC.stop) break;
      const t = mcTime(f, m); if (t < -1e-6 || t > (MC.video.duration || 0) + 1e-6) continue;
      const img = await mcFrameAt(t), ppl = await mcPose(img);
      if (ppl.length) {
        const area = (p) => (p.box[2] - p.box[0]) * (p.box[3] - p.box[1]), ctr = (p) => [(p.box[0] + p.box[2]) / 2, (p.box[1] + p.box[3]) / 2];
        const person = last ? ppl.reduce((a, b) => (Math.hypot(...ctr(a).map((v, i) => v - last[i])) <= Math.hypot(...ctr(b).map((v, i) => v - last[i])) ? a : b)) : ppl.reduce((a, b) => (area(a) >= area(b) ? a : b));
        last = ctr(person); found++;
        const J = mcBodyJoints(person.kp);
        for (const j in J) if (J[j]) res[j][f] = [round(J[j][0], 2), round(J[j][1], 2)];
      }
      mcStatus(`Tracking body… frame ${f} of ${f1}`); S.frame = f; requestDraw();
    }
    if (!found) return toast('No person was found in the video', 'err');
    mcEdit('Track body', (mm) => {
      for (const [j, name, color] of MOCAP_BODY) {
        let p = mm.points.find((x) => x.body === j);
        if (!p) { p = { id: uid('mp'), name, color, body: j, k: {} }; mm.points.push(p); }
        for (let f = f0; f <= f1; f++) if (res[j][f]) p.k[f] = res[j][f]; else if (!MC.stop) delete p.k[f];
      }
    });
    toast(`Body tracked on ${found} frames${MC.stop ? ' (stopped early)' : ''}`, 'ok');
  });
}

// ---------- click-to-track points (normalised cross-correlation template tracker) ----------
function mcGray(img) {
  const { c, x } = img, d = x.getImageData(0, 0, c.width, c.height).data, g = new Float32Array(c.width * c.height);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
  return { g, w: c.width, h: c.height };
}
function mcPatch(G, cx, cy, R) {
  const n = 2 * R + 1, out = new Float32Array(n * n); let s = 0;
  for (let y = -R, i = 0; y <= R; y++) for (let x = -R; x <= R; x++, i++) { const X = clamp(Math.round(cx) + x, 0, G.w - 1), Y = clamp(Math.round(cy) + y, 0, G.h - 1); out[i] = G.g[Y * G.w + X]; s += out[i]; }
  const mean = s / out.length; let v = 0; for (let i = 0; i < out.length; i++) { out[i] -= mean; v += out[i] * out[i]; }
  return { p: out, norm: Math.sqrt(v) || 1e-6, R };
}
function mcMatch(G, T, cx, cy, S0) {
  const R = T.R, n = 2 * R + 1; let best = -2, bx = cx, by = cy; const sc = {};
  for (let dy = -S0; dy <= S0; dy++) for (let dx = -S0; dx <= S0; dx++) {
    const X0 = Math.round(cx) + dx, Y0 = Math.round(cy) + dy; if (X0 - R < 0 || Y0 - R < 0 || X0 + R >= G.w || Y0 + R >= G.h) continue;
    let s = 0, s2 = 0, sp = 0;
    for (let y = 0, i = 0; y < n; y++) { const row = (Y0 - R + y) * G.w + X0 - R; for (let x = 0; x < n; x++, i++) { const v = G.g[row + x]; s += v; s2 += v * v; sp += v * T.p[i]; } }
    const cnt = n * n, varr = s2 - (s * s) / cnt, score = sp / (Math.sqrt(Math.max(varr, 1e-6)) * T.norm);
    sc[dx + ',' + dy] = score; if (score > best) { best = score; bx = X0; by = Y0; }
  }
  // sub-pixel refinement (parabola through neighbours)
  const ddx = bx - Math.round(cx), ddy = by - Math.round(cy), g = (a, b) => sc[a + ',' + b];
  let fx = 0, fy = 0;
  const l = g(ddx - 1, ddy), r = g(ddx + 1, ddy), u = g(ddx, ddy - 1), d = g(ddx, ddy + 1);
  if (l !== undefined && r !== undefined) { const den = l - 2 * best + r; if (den < 0) fx = clamp(0.5 * (l - r) / den, -0.5, 0.5); }
  if (u !== undefined && d !== undefined) { const den = u - 2 * best + d; if (den < 0) fy = clamp(0.5 * (u - d) / den, -0.5, 0.5); }
  return { x: bx + fx, y: by + fy, score: best };
}
function mcTrackPoints() {
  return mcRun('Tracking points', async () => {
    const m = mcGet(), [, f1] = mcRange(), start = S.frame;
    const todo = m.points.filter((p) => !p.body && p.k && p.k[start]);
    if (!todo.length) return toast('Place a point on this frame first (Add point), then track it', 'err');
    let img = await mcFrameAt(mcTime(start, m)), G = mcGray(img);
    const R = Math.max(6, Math.round(10 * img.k * Math.max(1, img.c.width / 640))), SR = Math.round(R * 2.2);
    const st = todo.map((p) => { const x = p.k[start][0] * img.k, y = p.k[start][1] * img.k; return { p, x, y, T0: mcPatch(G, x, y, R), T: mcPatch(G, x, y, R), alive: true }; });
    const res = Object.fromEntries(todo.map((p) => [p.id, {}])); let lost = 0, f = start;
    for (f = start + 1; f <= f1; f++) {
      if (MC.stop || !st.some((s) => s.alive)) break;
      const t = mcTime(f, m); if (t > (MC.video.duration || 0) + 1e-6) break;
      img = await mcFrameAt(t); G = mcGray(img);
      for (const s of st) {
        if (!s.alive) continue;
        const a = mcMatch(G, s.T, s.x, s.y, SR), b = mcMatch(G, s.T0, s.x, s.y, SR), r = b.score > a.score - 0.05 ? b : a;
        if (r.score < 0.5) { s.alive = false; lost++; continue; }
        s.x = r.x; s.y = r.y; res[s.p.id][f] = [round(s.x / img.k, 2), round(s.y / img.k, 2)];
        if (r.score > 0.85) s.T = mcPatch(G, s.x, s.y, R);
      }
      mcStatus(`Tracking points… frame ${f} of ${f1}`); S.frame = f; requestDraw();
    }
    mcEdit('Track points', (mm) => { for (const p of mm.points) if (res[p.id]) Object.assign(p.k, res[p.id]); });
    S.frame = start;
    toast(lost ? `${lost} point(s) lost the target — drag them back into place on that frame and track again` : `Tracked to frame ${Math.min(f, f1)}`, lost ? 'err' : 'ok');
  });
}

// ---------- links ----------
function mcAutoLink() {
  const B = mcRig(), m = mcGet(); if (!B) return toast('Pick the rig (a bone layer) first', 'err');
  const ids = selectedBoneIds().filter((id) => B.bones.some((b) => b.id === id));
  if (!ids.length) return toast('Select a bone on the rig first (Select bone tool)', 'err');
  if (!m.points.length) return toast('Track the body or add points first', 'err');
  const fr = boneFrames(B, S.frame, null, true), W = evalLC(B, S.frame).world;
  const pts = m.points.map((p) => { const k = p.k && (p.k[S.frame] || p.k[Object.keys(p.k)[0]]); return k ? { p, d: mcV2D(k[0], k[1], m) } : null; }).filter(Boolean);
  const nearest = (P, not) => pts.filter((q) => q.p.id !== not).reduce((a, q) => { const d = Math.hypot(q.d[0] - P[0], q.d[1] - P[1]); return !a || d < a.d ? { id: q.p.id, d } : a; }, null);
  mcEdit('Link bones to mocap', (mm) => {
    for (const id of ids) {
      const F = fr[id].F, b = fr[id].b, base = M.ap(W, ...M.ap(F, 0, 0)), tip = M.ap(W, ...M.ap(F, fr[id].len, 0));
      const hasKids = B.bones.some((x) => x.parent === id), mode = b.pin || (!hasKids && b.len < 12) ? 'move' : 'aim';
      const to = nearest(mode === 'aim' ? tip : base), from = mode === 'aim' ? nearest(base, to && to.id) : null;
      mm.links = mm.links.filter((l) => !(l.bone === id && l.mode === mode));
      mm.links.push({ id: uid('mk'), bone: id, mode, to: to ? to.id : pts[0].p.id, from: from && from.d < Math.hypot(tip[0] - base[0], tip[1] - base[1]) * 0.75 ? from.id : null, offset: mode === 'move' });
    }
  });
}

// ---------- panel ----------
function renderMocap() {
  mcHook();
  if (MC.link && (MC.busy || !mcFit())) MC.link = null;
  const el = $('#tabBody'), m = mcGet(), B = mcRig(), rigs = mcBoneLayers(), busy = !!MC.busy, dis = busy ? 'disabled' : '';
  const v = m.video, fit = mcFit(m);
  const ptOpts = (cur, none) => (none ? `<option value="">${esc(none)}</option>` : '') + m.points.map((p) => `<option value="${esc(p.id)}" ${p.id === cur ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  const boneName = (id) => (B && B.bones.find((b) => b.id === id) || {}).name || '(missing bone)';
  const rigHTML = `<div class="mc-row"><span class="mc-l">Rig</span><select data-mcrig ${dis}>${rigs.length ? rigs.map((L) => `<option value="${esc(L.id)}" ${B && B.id === L.id ? 'selected' : ''}>${esc(L.name)}</option>`).join('') : '<option value="">No bone layer yet</option>'}</select></div>
    <div class="mc-btns"><button class="btn" data-mc="importRig" ${dis}>Import Moho rig…</button><button class="btn" data-mc="export" ${dis}>Export to Moho…</button></div>
    <div class="note">In Moho, use the Popai Mocap tool: <b>Export rig</b> makes the .popairig file, <b>Import animation</b> reads the .popaianim this panel exports.</div>`;
  const vidHTML = (MC.ready ? `<div class="note">${esc(v.name)} · ${v.vw}×${v.vh} · ${round(v.dur, 1)} s</div>` : v.name ? `<div class="note">Tracking was done on <b>${esc(v.name)}</b>. Load it again to see it.</div>` : '<div class="note">Load the reference video. It plays under the rig, starting at the frame below.</div>') +
    `<div class="mc-btns"><button class="btn" data-mc="video" ${dis}>${MC.ready ? 'Change video…' : 'Load video…'}</button></div>
    <div class="mc-grid">
      <label><input type="checkbox" data-mcv="show" ${v.show ? 'checked' : ''}> Show</label><label><input type="checkbox" data-mcv="top" ${v.top ? 'checked' : ''}> On top of the rig</label>
      <span class="mc-l">Opacity</span><input type="range" min="0" max="1" step="0.05" value="${v.opacity ?? 0.6}" data-mcv="opacity">
      <span class="mc-l">Starts at frame</span><input type="number" min="0" step="1" value="${v.start ?? 1}" data-mcv="start" ${dis}>
      <span class="mc-l">Size %</span><input type="number" min="5" max="1000" step="5" value="${round((v.scale || 1) * 100, 1)}" data-mcv="scale" ${dis}>
      <span class="mc-l">Offset X / Y</span><span class="mc-pair"><input type="number" step="1" value="${round(v.x || 0, 1)}" data-mcv="x" ${dis}><input type="number" step="1" value="${round(v.y || 0, 1)}" data-mcv="y" ${dis}></span>
    </div>`;
  const trackHTML = `<div class="mc-grid"><span class="mc-l">Frames</span><span class="mc-pair"><input type="number" min="1" step="1" value="${m.from ?? 1}" data-mcs="from" ${dis}><input type="number" min="1" step="1" value="${m.to ?? S.doc.end}" data-mcs="to" ${dis}></span></div>
    <div class="mc-btns">${busy ? '<button class="btn danger" data-mc="stop">Stop</button>' : `<button class="btn pri" data-mc="body" ${MC.ready ? '' : 'disabled'} title="Finds the person in the video and tracks 15 body joints">Track body (AI)</button><button class="btn ${MC.armAdd ? 'on' : ''}" data-mc="add" ${MC.ready ? '' : 'disabled'} title="Then click the video">Add point</button><button class="btn" data-mc="points" ${MC.ready ? '' : 'disabled'} title="Follows every point you placed on this frame forward through the video">Track points →</button>`}</div>
    <div class="note" id="mcStatus">${esc(MC.status || (fit ? 'Drag a point on the stage to correct it on this frame.' : ''))}</div>
    <div class="mc-list">${m.points.map((p) => { const n = Object.keys(p.k || {}).length, here = p.k && p.k[S.frame]; return `<div class="mc-item ${p.id === MC.sel ? 'on' : ''}" data-mcsel="${esc(p.id)}"><i style="background:${esc(p.color || '#63e6be')};opacity:${here ? 1 : 0.35}"></i><input value="${esc(p.name)}" data-mcname="${esc(p.id)}" ${dis}><span class="mc-n">${n}</span><button class="ib sm" data-mcdel="${esc(p.id)}" title="Delete point" ${dis}>×</button></div>`; }).join('') || '<div class="note">No points yet.</div>'}</div>`;
  const linkHTML = `<div class="mc-btns"><button class="btn pri ${MC.link ? 'on' : ''}" data-mc="clicklink" ${dis || (fit ? '' : 'disabled')} title="Click a bone, then click the spot on the video it should follow. Esc to finish.">${MC.link ? 'Done linking' : 'Click to link'}</button><button class="btn" data-mc="link" ${dis} title="Select bones with the Select bone tool, then press this — each is linked to the nearest points">Link selected bones</button></div>
    ${MC.link ? `<div class="note mc-hint">${esc(mcLinkPrompt())}</div>` : ''}
    <div class="mc-list">${m.links.map((l) => `<div class="mc-link"><div class="mc-row"><b class="mc-bone">${esc(boneName(l.bone))}</b><select data-mcl="${esc(l.id)}" data-k="mode" ${dis}><option value="aim" ${l.mode === 'aim' ? 'selected' : ''}>Aim</option><option value="move" ${l.mode === 'move' ? 'selected' : ''}>Move</option></select><button class="ib sm" data-mcldel="${esc(l.id)}" title="Remove link" ${dis}>×</button></div>
      <div class="mc-row"><span class="mc-l">${l.mode === 'aim' ? 'Points at' : 'Follows'}</span><select data-mcl="${esc(l.id)}" data-k="to" ${dis}>${ptOpts(l.to)}</select></div>
      ${l.mode === 'aim' ? `<div class="mc-row"><span class="mc-l">From</span><select data-mcl="${esc(l.id)}" data-k="from" ${dis}>${ptOpts(l.from, 'the bone’s own base')}</select></div>` : ''}
      <label class="mc-row"><input type="checkbox" data-mcl="${esc(l.id)}" data-k="offset" ${l.offset ? 'checked' : ''} ${dis}> ${l.mode === 'aim' ? 'Keep the bone’s current angle as an offset' : 'Relative to the bone’s pose (scaled below)'}</label></div>`).join('') || '<div class="note">Aim turns a bone to point at a tracked point (arms, legs, spine). Move makes a bone follow a point (pins, root, hands for IK).</div>'}</div>`;
  const bakeHTML = `<div class="mc-grid"><span class="mc-l">Smoothing</span><input type="number" min="0" max="12" step="1" value="${m.smooth ?? 2}" data-mcs="smooth" ${dis}>
      <span class="mc-l">Move scale</span><input type="number" min="0.01" max="100" step="0.05" value="${m.scale ?? 1}" data-mcs="scale" ${dis}>
      <span class="mc-l">Key every</span><span class="mc-pair"><input type="number" min="1" max="24" step="1" value="${m.step ?? 1}" data-mcs="step" ${dis}><span class="note">frames</span></span></div>
    <div class="mc-btns"><button class="btn pri" data-mc="bake" ${dis}>Bake to keys</button></div>
    <div class="note">Baking replaces the linked bones’ keys in the frame range. Undo works; afterwards edit the keys on the timeline or in Curves.</div>`;
  el.innerHTML = sec('Rig', rigHTML, '', true) + sec('Video', vidHTML, '', true) + sec('Tracking', trackHTML, '', true) + sec('Bone links', linkHTML, '', true) + sec('Bake', bakeHTML, '', true);
  const act = { importRig: mcImportRig, export: mcExport, video: mcLoadVideo, body: mcTrackBody, points: mcTrackPoints, link: mcAutoLink, clicklink: mcLinkStart, bake: mcBake,
    stop: () => { MC.stop = true; mcStatus('Stopping…'); }, add: () => { MC.armAdd = !MC.armAdd; MC.link = null; _panelsDirty = true; requestDraw(); } };
  el.querySelectorAll('[data-mc]').forEach((b) => (b.onclick = () => act[b.dataset.mc] && act[b.dataset.mc]()));
  const rs = el.querySelector('[data-mcrig]'); if (rs) rs.onchange = () => { const id = rs.value; if (id) mcEdit('Mocap rig', (mm) => { mm.rig = id; }); };
  el.querySelectorAll('[data-mcv]').forEach((i) => (i.onchange = () => {
    const k = i.dataset.mcv; let val_ = i.type === 'checkbox' ? i.checked : +i.value;
    if (i.type !== 'checkbox' && !Number.isFinite(val_)) return;
    if (k === 'scale') val_ = clamp(val_ / 100, 0.05, 10); if (k === 'start') val_ = Math.max(0, Math.round(val_)); if (k === 'opacity') val_ = clamp(val_, 0, 1);
    mcEdit('Mocap video', (mm) => { mm.video[k] = val_; });
  }));
  el.querySelectorAll('[data-mcs]').forEach((i) => (i.onchange = () => {
    const k = i.dataset.mcs; let x = +i.value; if (!Number.isFinite(x)) return;
    if (k === 'from' || k === 'to' || k === 'step') x = Math.max(1, Math.round(x)); if (k === 'smooth') x = clamp(Math.round(x), 0, 12); if (k === 'scale') x = clamp(x, 0.01, 100);
    mcEdit('Mocap settings', (mm) => { mm[k] = x; });
  }));
  el.querySelectorAll('[data-mcsel]').forEach((r) => (r.onclick = (e) => { if (/INPUT|BUTTON/.test(e.target.tagName)) return; MC.sel = MC.sel === r.dataset.mcsel ? null : r.dataset.mcsel; _panelsDirty = true; requestDraw(); }));
  el.querySelectorAll('[data-mcname]').forEach((i) => (i.onchange = () => { const name = i.value.trim().slice(0, 60); if (name) mcEdit('Rename mocap point', (mm) => { const p = mm.points.find((x) => x.id === i.dataset.mcname); if (p) p.name = name; }); }));
  el.querySelectorAll('[data-mcdel]').forEach((b) => (b.onclick = () => mcEdit('Delete mocap point', (mm) => { const id = b.dataset.mcdel; mm.points = mm.points.filter((p) => p.id !== id); for (const l of mm.links) if (l.from === id) l.from = null; mm.links = mm.links.filter((l) => l.to !== id); if (MC.sel === id) MC.sel = null; })));
  el.querySelectorAll('[data-mcldel]').forEach((b) => (b.onclick = () => mcEdit('Remove mocap link', (mm) => { mm.links = mm.links.filter((l) => l.id !== b.dataset.mcldel); })));
  el.querySelectorAll('[data-mcl]').forEach((i) => (i.onchange = () => mcEdit('Edit mocap link', (mm) => {
    const l = mm.links.find((x) => x.id === i.dataset.mcl); if (!l) return; const k = i.dataset.k;
    if (k === 'offset') l.offset = i.checked; else if (k === 'from') l.from = i.value || null; else if (k === 'mode') { l.mode = i.value === 'move' ? 'move' : 'aim'; if (l.mode === 'move') l.from = null; } else l[k] = i.value;
  })));
}
cmd('win.mocap', 'Window', 'Mocap panel', () => setTab('mocap'));
window.PopaiMocap = { mcLinkStart, mcHitBone, _v2canvas: (u, w) => { const d = mcV2D(u, w); return M.ap(viewM(), d[0], d[1]); }, _engine: { boneFrames, val, evalLC, validateProject, serialize, setVal }, MC, mcDefault, mcSeries, mcBakeInto, mcImportRigText, mcExportText, mcDecodePose, mcBodyJoints, mcV2D, mcD2V, mcPatch, mcMatch, renderMocap };
