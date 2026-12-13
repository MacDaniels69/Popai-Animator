/**
 * Panel docking for the Animation workspace: Tools, Layers, Inspector and Timeline
 * can be docked left / right / bottom, floated, or hidden. Layout and dock widths are
 * remembered in localStorage. Restored from the 0.4.1 build.
 */

type Place = 'left' | 'right' | 'bottom' | 'floating' | 'hidden';
interface PanelDef { id: string; title: string; home: Place }
interface PanelState { place: Place; width: number; height: number; x: number; y: number }
type Layout = Record<string, PanelState>;

const PANELS: PanelDef[] = [
  { id: 'toolbar', title: 'Tools', home: 'left' },
  { id: 'layersPanel', title: 'Layers', home: 'right' },
  { id: 'sidePanel', title: 'Inspector · Style · Switch · AI · Jobs', home: 'right' },
  { id: 'timeline', title: 'Timeline', home: 'bottom' },
];
const STORAGE_KEY = 'popai.workspace.docks.v1';
const PLACES: Place[] = ['left', 'right', 'bottom', 'floating', 'hidden'];
const PLACE_LABELS: Record<Place, string> = { left: 'Left', right: 'Right', bottom: 'Bottom', floating: 'Float', hidden: 'Hide' };

/** Valid layout for the current window size, keeping saved values where possible. */
function normalise(saved: Partial<Record<string, Partial<PanelState>>> | null, width: number, height: number): Layout {
  const layout: Layout = {};
  PANELS.forEach((panel, index) => {
    const s = saved?.[panel.id] || {};
    const num = (key: keyof PanelState, fallback: number) =>
      Number.isFinite(s[key] as number) ? Number(s[key]) : fallback;
    const w = Math.min(Math.max(140, num('width', panel.id === 'toolbar' ? 150 : 380)), Math.max(140, width - 16));
    const h = Math.min(Math.max(100, num('height', panel.id === 'timeline' ? 260 : 400)), Math.max(100, height - 80));
    layout[panel.id] = {
      place: PLACES.includes(s.place as Place) ? (s.place as Place) : panel.home,
      width: w,
      height: h,
      x: Math.min(Math.max(0, num('x', 80 + index * 45)), Math.max(0, width - w)),
      y: Math.min(Math.max(70, num('y', 100 + index * 25)), Math.max(70, height - h)),
    };
  });
  return layout;
}

export interface Docking {
  place(id: string, place: Place): void;
  reset(): void;
  state(): Layout;
  dispose(): void;
  refresh: () => void;
}

/** Wraps the editor panels in dock frames. `refresh` is called whenever the layout changes. */
export function installDocking(refresh: () => void): Docking {
  let saved: Partial<Record<string, Partial<PanelState>>> | null;
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
  } catch {
    saved = null;
  }
  let layout = normalise(saved, innerWidth, innerHeight);

  const main = document.querySelector<HTMLElement>('#main')!;
  const app = document.querySelector<HTMLElement>('#app')!;
  const left = document.createElement('aside');
  const right = document.querySelector<HTMLElement>('#right')!;
  const bottom = document.createElement('section');
  const floating = document.createElement('div');
  left.id = 'dock-left';
  bottom.id = 'dock-bottom';
  floating.id = 'dock-floating';
  left.className = right.className = bottom.className = 'dock-slot';
  main.prepend(left);
  app.append(bottom, floating);
  const slots: Record<Place, HTMLElement> = { left, right, bottom, floating, hidden: floating };

  const frames = new Map<string, HTMLElement>();
  const contents = new Map<string, HTMLElement | null>();
  const save = () => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
    } catch {
      /* storage unavailable */
    }
  };
  let ready = false;
  const observer = new ResizeObserver((entries) => {
    if (!ready) return;
    for (const entry of entries) {
      const id = (entry.target as HTMLElement).dataset.panel!;
      const state = layout[id];
      if (state?.place === 'floating') {
        const box = entry.target.getBoundingClientRect();
        state.width = box.width;
        state.height = box.height;
      }
    }
    save();
    refresh();
  });

  function apply() {
    ready = false;
    for (const panel of PANELS) {
      const state = layout[panel.id];
      const frame = frames.get(panel.id)!;
      if (frame.parentElement !== slots[state.place]) slots[state.place].append(frame);
      frame.hidden = state.place === 'hidden';
      frame.dataset.place = state.place;
      frame.classList.toggle('floating', state.place === 'floating');
      const select = frame.querySelector('select')!;
      select.value = state.place;
      if (state.place === 'floating')
        Object.assign(frame.style, { left: `${state.x}px`, top: `${state.y}px`, width: `${state.width}px`, height: `${state.height}px` });
      else frame.removeAttribute('style');
    }
    // keep the panels in their natural order inside each dock
    for (const place of ['left', 'right', 'bottom'] as const) {
      const slot = slots[place];
      PANELS.filter((p) => layout[p.id].place === place)
        .map((p) => frames.get(p.id)!)
        .forEach((frame, index) => {
          if (slot.children[index] !== frame) slot.insertBefore(frame, slot.children[index] || null);
        });
    }
    main.classList.add('docking-main');
    app.classList.add('docking-app');
    main.style.setProperty(
      '--dock-left',
      left.childElementCount
        ? left.querySelector('[data-panel]:not([hidden])')?.getAttribute('data-panel') === 'toolbar' && left.childElementCount === 1
          ? '72px'
          : '280px'
        : '0px',
    );
    if (left.childElementCount) {
      let width = 0;
      try {
        width = Number(localStorage.getItem('popai.workspace.width.left'));
      } catch {
        /* ignore */
      }
      if (width >= 68 && width <= innerWidth * 0.4) main.style.setProperty('--dock-left', width + 'px');
    }
    main.style.setProperty('--dock-right', right.querySelector('.dock-frame:not([hidden])') ? 'var(--rw,330px)' : '0px');
    app.style.setProperty('--dock-bottom', bottom.childElementCount ? 'var(--tlh,250px)' : '0px');
    bottom.hidden = !bottom.childElementCount;
    document.querySelector<HTMLElement>('#tsplit')!.style.display = bottom.childElementCount ? '' : 'none';
    // the splitter between Layers and Inspector only makes sense when both share a dock
    const splitter = document.querySelector<HTMLElement>('#rsplit')!;
    const layers = frames.get('layersPanel')!;
    const side = frames.get('sidePanel')!;
    if (layers.parentElement === side.parentElement && [left, right].includes(layers.parentElement as HTMLElement)) {
      layers.parentElement!.insertBefore(splitter, side);
      splitter.style.display = '';
    } else splitter.style.display = 'none';
    save();
    refresh();
    ready = true;
  }

  function place(id: string, where: Place) {
    if (layout[id] && PLACES.includes(where)) {
      layout[id].place = where;
      apply();
    }
  }

  // drop targets shown while a panel is dragged
  let drag: { id: string; x: number; y: number; sx: number; sy: number; moved: boolean } | null = null;
  const targets = document.createElement('div');
  targets.className = 'dock-targets';
  for (const [where, label] of [
    ['left', 'Dock left'],
    ['right', 'Dock right'],
    ['bottom', 'Dock bottom'],
  ]) {
    const target = document.createElement('div');
    target.dataset.dockTarget = where;
    target.textContent = label;
    targets.append(target);
  }
  app.append(targets);

  // width grips for the left and right docks
  for (const side of ['left', 'right'] as const) {
    const grip = document.createElement('div');
    grip.className = 'dock-width-grip ' + side;
    grip.setAttribute('role', 'separator');
    grip.setAttribute('aria-label', 'Resize ' + side + ' dock');
    grip.setAttribute('aria-orientation', 'vertical');
    grip.tabIndex = 0;
    let dragging = false;
    const setWidth = (value: number) => {
      const width = Math.max(68, Math.min(innerWidth * 0.4, value));
      if (side === 'left') main.style.setProperty('--dock-left', width + 'px');
      else document.documentElement.style.setProperty('--rw', width + 'px');
      try {
        localStorage.setItem('popai.workspace.width.' + side, String(width));
      } catch {
        /* ignore */
      }
      refresh();
    };
    grip.onpointerdown = (e) => {
      dragging = true;
      grip.setPointerCapture(e.pointerId);
      e.preventDefault();
    };
    grip.onpointermove = (e) => {
      if (dragging) setWidth(side === 'left' ? e.clientX : innerWidth - e.clientX);
    };
    grip.onpointerup = grip.onpointercancel = () => {
      dragging = false;
    };
    grip.onkeydown = (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const current = (side === 'left' ? left : right).getBoundingClientRect().width;
        setWidth(current + (e.key === 'ArrowRight' ? 10 : -10));
        e.preventDefault();
      }
    };
    main.append(grip);
  }

  // wrap each panel in a dock frame with a title bar and a place menu
  PANELS.forEach((panel) => {
    const content = document.getElementById(panel.id);
    contents.set(panel.id, content);
    const frame = document.createElement('section');
    frame.className = 'dock-frame';
    frame.dataset.panel = panel.id;
    frame.setAttribute('aria-label', panel.title + ' panel');
    const title = document.createElement('div');
    title.className = 'dock-title';
    const label = document.createElement('span');
    label.textContent = panel.title;
    label.title = 'Drag to float or dock; double-click to return to the default dock';
    const select = document.createElement('select');
    select.setAttribute('aria-label', `Dock ${panel.title}`);
    for (const where of PLACES) {
      const option = document.createElement('option');
      option.value = where;
      option.textContent = PLACE_LABELS[where];
      select.append(option);
    }
    select.onchange = () => place(panel.id, select.value as Place);
    title.append(label, select);
    frame.append(title, content!);
    frames.set(panel.id, frame);
    observer.observe(frame);
    title.ondblclick = (e) => {
      if (e.target === label || e.target === title) place(panel.id, panel.home);
    };
    title.onpointerdown = (e) => {
      if ((e.target as HTMLElement).closest('select,button') || e.button !== 0) return;
      e.preventDefault();
      const box = frame.getBoundingClientRect();
      drag = { id: panel.id, x: e.clientX - box.left, y: e.clientY - box.top, sx: e.clientX, sy: e.clientY, moved: false };
      title.setPointerCapture(e.pointerId);
    };
    title.onpointermove = (e) => {
      if (!drag || drag.id !== panel.id) return;
      if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 5) return;
      drag.moved = true;
      const state = layout[panel.id];
      state.place = 'floating';
      state.x = Math.max(0, Math.min(innerWidth - state.width, e.clientX - drag.x));
      state.y = Math.max(70, Math.min(innerHeight - 40, e.clientY - drag.y));
      apply();
      title.setPointerCapture(e.pointerId);
      targets.classList.add('show');
      document.querySelectorAll<HTMLElement>('[data-dock-target]').forEach((target) => {
        const r = target.getBoundingClientRect();
        target.classList.toggle('over', e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom);
      });
    };
    const finish = () => {
      if (drag?.id !== panel.id) return;
      const over = targets.querySelector<HTMLElement>('.over');
      if (drag.moved && over) place(panel.id, over.dataset.dockTarget as Place);
      targets.classList.remove('show');
      targets.querySelectorAll('.over').forEach((t) => t.classList.remove('over'));
      drag = null;
      save();
    };
    title.onpointerup = finish;
    title.onpointercancel = finish;
  });

  window.addEventListener('resize', () => {
    layout = normalise(layout, innerWidth, innerHeight);
    apply();
  });
  apply();

  for (const side of ['left', 'right'] as const) {
    let width = 0;
    try {
      width = Number(localStorage.getItem('popai.workspace.width.' + side));
    } catch {
      /* ignore */
    }
    if (width >= 68 && width <= innerWidth * 0.4) {
      if (side === 'left') main.style.setProperty('--dock-left', width + 'px');
      else document.documentElement.style.setProperty('--rw', width + 'px');
    }
  }

  return {
    place,
    reset() {
      layout = normalise(null, innerWidth, innerHeight);
      try {
        localStorage.removeItem('popai.workspace.width.left');
        localStorage.removeItem('popai.workspace.width.right');
      } catch {
        /* ignore */
      }
      document.documentElement.style.setProperty('--rw', '310px');
      document.documentElement.style.setProperty('--tlh', '210px');
      apply();
    },
    state: () => structuredClone(layout),
    dispose() {
      observer.disconnect();
    },
    refresh,
  };
}
