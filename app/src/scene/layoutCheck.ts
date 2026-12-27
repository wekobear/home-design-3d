import type { FurnitureItem } from '../types/furniture';
import type { HouseData, OpeningData, WallData } from '../types/house';
import { baseAsset, furnitureCatalog } from '../data/furnitureCatalog';

// Plan-level layout checks over any HouseData. Polygons are plain {x,y} quads in
// metres (y is plan z), structurally compatible with the THREE.Vector2 arrays
// that wallFootprints returns, so this module stays three-free and testable.
export interface LayoutIssue { kind: 'overlap' | 'door' | 'passage'; ids: string[]; cm: number; message: string; }

type Pt = { x: number; y: number };
type Poly = readonly Pt[];
type Footprint = Pick<FurnitureItem, 'x' | 'z' | 'w' | 'd' | 'rotY'>;

const FLAT = 0.03;   // rugs and mats are walkable surfaces, never reported
const CLEAR = 0.05;  // gap kept when nudging a piece away
const SILL = 0.01;   // openings at or below this sill are floor-level holes
const TOUCH = 5e-4;  // ignore sub-millimetre float noise
const WALK = { min: 0.15, max: 0.6, face: 0.35, probe: 0.25, depth: 0.2 }; // corridor ergonomics
const EPS = 1e-7;
const MAX_ROUNDS = 16; // cascade cap; beyond this the layout counts as unsolvable

const cmOf = (m: number) => Math.round(m * 1000) / 10;
const cmText = (m: number) => { const v = cmOf(m); return (v % 1 ? v.toFixed(1) : v.toFixed(0)) + ' cm'; };
const mm = (v: number) => Math.round(v * 1000) / 1000;
const nameOf = (item: FurnitureItem) => {
  const base = baseAsset(item.assetId);
  return furnitureCatalog.find(a => a.id === base)?.name ?? base;
};
const quote = (item: FurnitureItem) => `「${nameOf(item)}」`;

export function furnitureRect({ x, z, w, d, rotY }: Footprint): Poly {
  const a = rotY * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) =>
    ({ x: x + (i * w * c + j * d * s) / 2, y: z + (j * d * c - i * w * s) / 2 }));
}

interface WallAxis { p1: [number, number]; ux: number; uy: number; nx: number; ny: number; len: number; t: number; }
function axis(wall: WallData): WallAxis {
  const [p1, p2] = wall.points;
  const dx = p2[0] - p1[0], dy = p2[1] - p1[1], len = Math.hypot(dx, dy);
  return { p1, ux: dx / len, uy: dy / len, nx: -dy / len, ny: dx / len, len, t: wall.thickness };
}

// Wall span [s0,s1] extruded across the wall thickness between normal offsets.
function band(a: WallAxis, s0: number, s1: number, n0: number, n1: number): Poly {
  const at = (s: number, n: number): Pt =>
    ({ x: a.p1[0] + a.ux * s + a.nx * n, y: a.p1[1] + a.uy * s + a.ny * n });
  return [at(s0, n0), at(s1, n0), at(s1, n1), at(s0, n1)];
}

// Ground-level wall solids derived from house data, matching what wallFootprints
// extracts from the rendered wall group: only floor-level openings leave holes.
export function houseWalls(house: HouseData): Poly[] {
  const polys: Poly[] = [];
  for (const wall of house.walls) {
    const a = axis(wall);
    if (a.len < 0.001) continue;
    const holes = house.openings.filter(o => o.wall === wall.id && o.sill <= SILL)
      .map(o => {
        const s = (o.center[0] - a.p1[0]) * a.ux + (o.center[1] - a.p1[1]) * a.uy;
        return [Math.max(0, s - o.width / 2), Math.min(a.len, s + o.width / 2)] as const;
      })
      .filter(([s0, s1]) => s1 - s0 > 0.01).sort((x, y) => x[0] - y[0]);
    let cur = 0;
    const solid = (s0: number, s1: number) => { if (s1 - s0 > 0.005) polys.push(band(a, s0, s1, a.t / 2, -a.t / 2)); };
    for (const [s0, s1] of holes) { solid(cur, s0); cur = Math.max(cur, s1); }
    solid(cur, a.len);
  }
  return polys;
}

interface Hole { op: OpeningData; wall: WallAxis; s0: number; s1: number; poly: Poly; }
function floorHoles(house: HouseData): Hole[] {
  const byId = new Map(house.walls.map(w => [w.id, w]));
  const holes: Hole[] = [];
  for (const op of house.openings) {
    const wall = byId.get(op.wall);
    if (!wall || op.sill > SILL) continue;
    const a = axis(wall);
    if (a.len < 0.001) continue;
    const s = (op.center[0] - a.p1[0]) * a.ux + (op.center[1] - a.p1[1]) * a.uy;
    const s0 = Math.max(0, s - op.width / 2), s1 = Math.min(a.len, s + op.width / 2);
    if (s1 - s0 < 0.02) continue;
    holes.push({ op, wall: a, s0, s1, poly: band(a, s0, s1, a.t / 2, -a.t / 2) });
  }
  return holes;
}

function roomAt(house: HouseData, x: number, z: number) {
  return house.rooms.some(({ boundary }) => {
    let inside = false;
    for (let i = 0, j = boundary.length - 1; i < boundary.length; j = i++) {
      const [ax, az] = boundary[j], [bx, bz] = boundary[i];
      if ((az > z) !== (bz > z) && x < ax + (bx - ax) * (z - az) / (bz - az)) inside = !inside;
    }
    return inside;
  });
}

// Separating axes of both oriented rectangles; nx/ny push b away from a.
function sat(a: Poly, b: Poly) {
  let depth = Infinity, nx = 1, ny = 0;
  const centre = (r: Poly) => ({
    x: r.reduce((s, p) => s + p.x, 0) / r.length, y: r.reduce((s, p) => s + p.y, 0) / r.length,
  });
  const dx = centre(b).x - centre(a).x, dy = centre(b).y - centre(a).y;
  for (const r of [a, b]) for (let i = 0; i < 2; i++) {
    const ex = r[i + 1].x - r[i].x, ey = r[i + 1].y - r[i].y, len = Math.hypot(ex, ey);
    if (len < EPS) return { hit: false, depth: 0, nx: 0, ny: 0 };
    const px = ex / len, py = ey / len;
    const pa = a.map(p => p.x * px + p.y * py), pb = b.map(p => p.x * px + p.y * py);
    const overlap = Math.min(Math.max(...pa), Math.max(...pb)) - Math.max(Math.min(...pa), Math.min(...pb));
    if (overlap <= EPS) return { hit: false, depth: 0, nx: 0, ny: 0 };
    if (overlap < depth) {
      depth = overlap;
      const dir = dx * px + dy * py >= 0 ? 1 : -1;
      nx = px * dir; ny = py * dir;
    }
  }
  return { hit: true, depth, nx, ny };
}

// Outward-facing edge descriptors of a rectangle.
function edges(poly: Poly) {
  const cx = poly.reduce((s, p) => s + p.x, 0) / poly.length;
  const cy = poly.reduce((s, p) => s + p.y, 0) / poly.length;
  return poly.map((p, i) => {
    const q = poly[(i + 1) % poly.length];
    const ex = q.x - p.x, ey = q.y - p.y, len = Math.hypot(ex, ey);
    let nx = ey / len, ny = -ex / len;
    if (nx * ((p.x + q.x) / 2 - cx) + ny * ((p.y + q.y) / 2 - cy) < 0) { nx = -nx; ny = -ny; }
    return { p, q, ux: ex / len, uy: ey / len, nx, ny, len };
  });
}

// The corridor two nearly-parallel, opposing edges form, if any.
interface Corridor { gap: number; lo: number; hi: number; px: number; py: number; ux: number; uy: number; nx: number; ny: number; }
function facingGap(a: Poly, b: Poly): Corridor | null {
  let best: Corridor | null = null;
  for (const ea of edges(a)) for (const eb of edges(b)) {
    if (Math.abs(ea.ux * eb.ux + ea.uy * eb.uy) < 0.95) continue;
    if (ea.nx * eb.nx + ea.ny * eb.ny > -0.7) continue;
    const gap = Math.min(
      (eb.p.x - ea.p.x) * ea.nx + (eb.p.y - ea.p.y) * ea.ny,
      (eb.q.x - ea.p.x) * ea.nx + (eb.q.y - ea.p.y) * ea.ny);
    if (gap <= 1e-4 || gap >= WALK.max) continue;
    const t1 = (eb.p.x - ea.p.x) * ea.ux + (eb.p.y - ea.p.y) * ea.uy;
    const t2 = (eb.q.x - ea.p.x) * ea.ux + (eb.q.y - ea.p.y) * ea.uy;
    const lo = Math.max(0, Math.min(t1, t2)), hi = Math.min(ea.len, Math.max(t1, t2));
    if (hi - lo < WALK.face) continue;
    if (!best || gap < best.gap) best = { gap, lo, hi, px: ea.p.x, py: ea.p.y, ux: ea.ux, uy: ea.uy, nx: ea.nx, ny: ea.ny };
  }
  return best;
}

// A corridor only deserves a hint when walls or furniture close off both ends;
// open-ended gaps are seating or reach clearances, not walkways.
function endsBlocked(c: Corridor, blockers: readonly Poly[]) {
  const at = (t: number, n: number): Pt => ({ x: c.px + c.ux * t + c.nx * n, y: c.py + c.uy * t + c.ny * n });
  return [1, -1].every(end => {
    const t = (c.lo + c.hi) / 2 + end * ((c.hi - c.lo) / 2 + WALK.probe / 2);
    const half = WALK.probe / 2, width = c.gap / 2;
    const probe: Poly = [at(t - half, width - width), at(t + half, width - width),
      at(t + half, width + width), at(t - half, width + width)];
    return blockers.some(b => sat(probe, b).hit);
  });
}

// Sutherland–Hodgman clip of a convex subject against a convex clip quad.
function clipConvex(subject: Poly, clip: Poly): Poly {
  let out = [...subject];
  const cx = clip.reduce((s, p) => s + p.x, 0) / clip.length;
  const cy = clip.reduce((s, p) => s + p.y, 0) / clip.length;
  for (let i = 0; i < clip.length && out.length; i++) {
    const p = clip[i], q = clip[(i + 1) % clip.length];
    let nx = q.y - p.y, ny = p.x - q.x;
    if (nx * (cx - p.x) + ny * (cy - p.y) < 0) { nx = -nx; ny = -ny; }
    const side = (v: Pt) => nx * (v.x - p.x) + ny * (v.y - p.y);
    const next: Pt[] = [];
    for (let j = 0; j < out.length; j++) {
      const a = out[j], b = out[(j + 1) % out.length];
      const da = side(a), db = side(b);
      if (da >= 0) next.push(a);
      if ((da > 0 && db < 0) || (da < 0 && db > 0)) {
        const t = da / (da - db);
        next.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      }
    }
    out = next;
  }
  return out;
}

function largestFree(s0: number, s1: number, blocked: [number, number][]) {
  let cur = s0, best = 0;
  for (const [lo, hi] of blocked.slice().sort((a, b) => a[0] - b[0])) {
    if (lo > cur) best = Math.max(best, Math.min(lo, s1) - cur);
    cur = Math.max(cur, Math.min(hi, s1));
  }
  return Math.max(best, s1 - cur);
}

export function inspectLayout(items: readonly FurnitureItem[], house: HouseData): LayoutIssue[] {
  const walls = houseWalls(house);
  const holes = floorHoles(house);
  const solid = items.filter(i => i.h > FLAT);
  const rectOf = new Map(solid.map(i => [i.id, furnitureRect(i)] as const));
  const issues: LayoutIssue[] = [];
  const hitAt = (hit: { hit: boolean; depth: number }) => hit.hit && hit.depth > TOUCH;

  for (let i = 0; i < solid.length; i++) for (let j = i + 1; j < solid.length; j++) {
    const a = solid[i], b = solid[j];
    const hit = sat(rectOf.get(a.id)!, rectOf.get(b.id)!);
    if (!hitAt(hit)) continue;
    issues.push({ kind: 'overlap', ids: [a.id, b.id], cm: cmOf(hit.depth),
      message: `${quote(a)}与${quote(b)}重叠 ${cmText(hit.depth)}` });
  }

  for (const item of solid) {
    const rect = rectOf.get(item.id)!;
    let depth = 0;
    for (const wall of walls) {
      const hit = sat(rect, wall);
      if (hitAt(hit)) depth = Math.max(depth, hit.depth);
    }
    if (depth > 0) issues.push({ kind: 'overlap', ids: [item.id], cm: cmOf(depth),
      message: `${quote(item)}与墙体重叠 ${cmText(depth)}` });
    if (!roomAt(house, item.x, item.z))
      issues.push({ kind: 'overlap', ids: [item.id], cm: 0, message: `${quote(item)}位于房间轮廓之外` });
  }

  for (const item of solid) for (const hole of holes) {
    const hit = sat(rectOf.get(item.id)!, hole.poly);
    if (!hitAt(hit)) continue;
    const what = hole.op.type === 'door' ? '门洞' : '垭口';
    issues.push({ kind: 'door', ids: [item.id], cm: cmOf(hit.depth),
      message: `${quote(item)}遮挡${what} ${hole.op.id}，进入 ${cmText(hit.depth)}` });
  }

  for (let i = 0; i < solid.length; i++) for (let j = i + 1; j < solid.length; j++) {
    const a = solid[i], b = solid[j];
    if (sat(rectOf.get(a.id)!, rectOf.get(b.id)!).hit) continue;
    const c = facingGap(rectOf.get(a.id)!, rectOf.get(b.id)!);
    if (!c || c.gap < WALK.min) continue;
    const blockers = solid.filter(s => s.id !== a.id && s.id !== b.id).map(s => rectOf.get(s.id)!).concat(walls);
    if (!endsBlocked(c, blockers)) continue;
    issues.push({ kind: 'passage', ids: [a.id, b.id], cm: cmOf(c.gap),
      message: `${quote(a)}与${quote(b)}之间通道仅 ${cmText(c.gap)}，建议留 ${Math.round(WALK.max * 100)} cm` });
  }

  for (const hole of holes) {
    if (solid.some(item => sat(rectOf.get(item.id)!, hole.poly).hit)) continue; // the door issue covers it
    const intruders: FurnitureItem[] = [];
    let free = Infinity;
    for (const sign of [1, -1] as const) {
      const approach = band(hole.wall, hole.s0, hole.s1, sign * hole.wall.t / 2, sign * (hole.wall.t / 2 + WALK.max));
      const blocked: [number, number][] = [];
      for (const item of solid) {
        const rect = rectOf.get(item.id)!;
        const clipped = clipConvex(rect, approach);
        if (clipped.length < 3) continue;
        const on = (p: Pt, u: number, v: number) => (p.x - hole.wall.p1[0]) * u + (p.y - hole.wall.p1[1]) * v;
        // A corner grazing the doorway approach is not blocking; measure how
        // deep the whole piece reaches in, not just the clipped sliver.
        const ns = rect.map(p => sign * on(p, hole.wall.nx, hole.wall.ny));
        const reach = Math.min(Math.max(...ns), hole.wall.t / 2 + WALK.max)
          - Math.max(Math.min(...ns), hole.wall.t / 2);
        if (reach < WALK.depth) continue;
        if (!intruders.includes(item)) intruders.push(item);
        const ts = clipped.map(p => on(p, hole.wall.ux, hole.wall.uy));
        blocked.push([Math.min(...ts), Math.max(...ts)]);
      }
      free = Math.min(free, largestFree(hole.s0, hole.s1, blocked));
    }
    if (!intruders.length || free >= WALK.max || free >= hole.s1 - hole.s0 - 0.02) continue;
    const what = hole.op.type === 'door' ? '门洞' : '垭口';
    const who = intruders.slice(0, 2).map(quote).join('、');
    issues.push({ kind: 'passage', ids: intruders.map(i => i.id), cm: cmOf(free),
      message: `${who}使${what} ${hole.op.id} 通行宽度仅 ${cmText(free)}` });
  }

  const rank = { overlap: 0, door: 1, passage: 2 } as const;
  return issues.sort((a, b) => rank[a.kind] - rank[b.kind]);
}

// Minimal-displacement fix for the selected piece's conflicts: it stays put and
// conflicting neighbours are nudged apart, cascading until everything is legal.
// Returns the whole new item list (untouched pieces keep their references), or
// null when no nudge chain can settle legally.
export function suggestLayout(items: readonly FurnitureItem[], selectedId: string,
  house: HouseData, walls: Poly[]): FurnitureItem[] | null {
  const selected = items.find(i => i.id === selectedId);
  if (!selected || selected.h <= FLAT) return null;
  const holes = floorHoles(house);
  const legal = (item: FurnitureItem) => {
    const rect = furnitureRect(item);
    return !walls.some(w => sat(rect, w).hit) && !holes.some(h => sat(rect, h.poly).hit)
      && roomAt(house, item.x, item.z);
  };
  if (!legal(selected)) return null;
  const rest = items.filter(i => i.id !== selectedId && i.h > FLAT);
  const moved = new Map<string, FurnitureItem>();
  const rectAt = () => new Map(items.map(i => [i.id, furnitureRect(moved.get(i.id) ?? i)] as const));
  const push = (id: string, nx: number, ny: number, dist: number) => {
    const src = moved.get(id) ?? items.find(i => i.id === id)!;
    moved.set(id, { ...src, x: mm(src.x + nx * dist), z: mm(src.z + ny * dist) });
  };

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const rectOf = rectAt();
    const sel = rectOf.get(selectedId)!;
    let pushed = false;
    // 1. Clear the selected piece's own overlaps first.
    for (const other of rest) {
      const hit = sat(sel, rectOf.get(other.id)!);
      if (hit.hit) {
        push(other.id, hit.nx, hit.ny, hit.depth + CLEAR);
        pushed = true;
        break;
      }
    }
    // 2. Widen corridors that pinch the selected piece to the walkable standard.
    if (!pushed) for (const other of rest) {
      const c = facingGap(sel, rectOf.get(other.id)!);
      if (!c || c.gap < WALK.min || c.gap >= WALK.max) continue;
      const blockers = rest.filter(o => o.id !== other.id).map(o => rectOf.get(o.id)!).concat(walls);
      if (!endsBlocked(c, blockers)) continue;
      push(other.id, c.nx, c.ny, WALK.max - c.gap + 0.005);
      pushed = true;
      break;
    }
    // 3. Keep already-moved pieces from colliding with anything else. One
    // overlap per round: the pair is symmetric and would otherwise be resolved
    // twice from both directions.
    if (!pushed) resolving:
    for (const other of rest) {
      if (!moved.has(other.id)) continue;
      for (const mate of rest) {
        if (mate.id === other.id) continue;
        const hit = sat(rectOf.get(other.id)!, rectOf.get(mate.id)!);
        if (!hit.hit) continue;
        // Pieces not yet moved yield first; with two movers the later one does.
        const victim = !moved.has(mate.id) ? mate
          : rest.indexOf(mate) > rest.indexOf(other) ? mate : other;
        const sign = victim === mate ? 1 : -1;
        push(victim.id, sign * hit.nx, sign * hit.ny, hit.depth + CLEAR);
        pushed = true;
        break resolving;
      }
    }
    for (const item of moved.values()) if (!legal(item)) return null;
    if (!pushed) return items.map(i => moved.get(i.id) ?? i);
  }
  return null;
}
