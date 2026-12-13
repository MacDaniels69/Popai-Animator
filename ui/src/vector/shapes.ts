/**
 * Shape helpers shared by the editor engine (bundled into public/engine/legacy.js
 * as the global PopaiShapeModel by scripts/build-engine.cjs).
 * Restored from the 0.4.1 build.
 */
export interface ShapePath {
  id: string;
  pts: string[];
  closed: boolean;
  shapeOwned?: boolean;
  sourcePath?: string;
}
export interface ShapeLayer {
  paths: ShapePath[];
  shapes: { id: string }[];
}
export interface Boundary {
  paths: ShapePath[];
  fillable: boolean;
  reason: string;
}

export const edgeKey = (a: string, b: string) => [a, b].sort().join("|");

export function selectedBoundary(layer: ShapeLayer, selected: Set<string>): Boundary {
  const paths: ShapePath[] = [];
  for (const path of layer.paths.filter((p) => !p.shapeOwned)) {
    const n = path.pts.length;
    if (n < 2) continue;
    if (path.pts.every((id) => selected.has(id))) {
      paths.push(path);
      continue;
    }
    const offset = path.closed ? (path.pts.findIndex((id) => !selected.has(id)) + 1) % n : 0;
    let run: string[] = [];
    const flush = () => {
      if (run.length > 1) paths.push({ id: "", pts: run, closed: false, shapeOwned: true, sourcePath: path.id });
      run = [];
    };
    for (let k = 0; k < n; k++) {
      const id = path.pts[(offset + k) % n];
      if (selected.has(id)) run.push(id);
      else flush();
    }
    flush();
  }
  const closed = paths.filter((p) => p.closed),
    remaining = paths.filter((p) => !p.closed).map((p) => ({ ...p, pts: [...p.pts] }));
  while (remaining.length) {
    const first = remaining.shift()!;
    let ids = [...first.pts],
      joined = false;
    for (;;) {
      const i = remaining.findIndex((p) => p.pts[0] === ids.at(-1) || p.pts.at(-1) === ids.at(-1));
      if (i < 0 || ids.at(-1) === ids[0]) break;
      const next = remaining.splice(i, 1)[0];
      if (next.pts[0] !== ids.at(-1)) next.pts.reverse();
      ids.push(...next.pts.slice(1));
      joined = true;
    }
    if (ids.length > 3 && ids[0] === ids.at(-1)) closed.push({ id: "", pts: ids.slice(0, -1), closed: true, shapeOwned: true });
    else closed.push(joined ? { id: "", pts: ids, closed: false, shapeOwned: true } : first);
  }
  const fillable = closed.length > 0 && closed.every((p) => p.closed && new Set(p.pts).size >= 3);
  return {
    paths: closed,
    fillable,
    reason: !closed.length
      ? "Select at least two connected points."
      : fillable
        ? "Closed boundary: fill and stroke are available."
        : "Open boundary: stroke only. Close the boundary to create a fill.",
  };
}

export function orderedShapes<T extends { id: string }>(layer: { shapes: T[] }, order: unknown): T[] {
  if (!Array.isArray(order)) return layer.shapes;
  const byId = new Map(layer.shapes.map((s) => [s.id, s]));
  const out: T[] = [];
  for (const id of order) {
    const sh = byId.get(id);
    if (sh) {
      out.push(sh);
      byId.delete(id);
    }
  }
  return out.concat([...byId.values()]);
}

export function moveShapeOrder(ids: string[], selected: Set<string>, direction: "front" | "back" | "up" | "down"): string[] {
  const out = [...ids];
  if (direction === "front") return out.filter((id) => !selected.has(id)).concat(out.filter((id) => selected.has(id)));
  if (direction === "back") return out.filter((id) => selected.has(id)).concat(out.filter((id) => !selected.has(id)));
  if (direction === "up") {
    for (let i = out.length - 2; i >= 0; i--)
      if (selected.has(out[i]) && !selected.has(out[i + 1])) [out[i], out[i + 1]] = [out[i + 1], out[i]];
  } else {
    for (let i = 1; i < out.length; i++)
      if (selected.has(out[i]) && !selected.has(out[i - 1])) [out[i], out[i - 1]] = [out[i - 1], out[i]];
  }
  return out;
}
