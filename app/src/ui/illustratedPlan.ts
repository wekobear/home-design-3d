// High-fidelity 2D plan renderer: one SVG in world metres (x right, -Z up),
// two aligned styles — 'cad' (engineering line drawing, mm dimensions) and
// 'color' (interior-designer coloured plan). Rendering only: no room labels,
// no interactions; the host owns click targets and name tags.

import type { HouseData, WallData, OpeningData, Point2D } from '../types/house';
import type { FurnitureItem } from '../types/furniture';
import { baseAsset, finishOf } from '../data/furnitureCatalog';
import { cabinetSpecOf } from '../data/cabinetConfig';

type Style = 'cad' | 'color';

const SVG_NS = 'http://www.w3.org/2000/svg';
const INK = '#33475e'; // single engineering ink for the CAD style
/** Paper colours, only used to "cut" wall openings; the host paints the sheet. */
const PAPER: Record<Style, string> = { cad: '#eef4fa', color: '#f7f4ef' };

interface Palette {
  ink: string;
  wallFill: string;
  wallEdge: string;
  wood: string;
  woodEdge: string;
  fabric: string;
  fabricDark: string;
  linen: string;
  stone: string;
  stoneEdge: string;
  steel: string;
  sage: string;
  caramel: string;
  white: string;
  glass: string;
  block: string; // generic furniture fill
  filled: boolean; // tonal fills allowed?
  shadow: boolean; // soft drop shadows allowed?
}

const PALETTES: Record<Style, Palette> = {
  color: {
    ink: '#5b5348', wallFill: '#4c443a', wallEdge: '#38322b',
    wood: '#dcbf95', woodEdge: '#b3926a', fabric: '#cfd4c8', fabricDark: '#aeb6a6',
    linen: '#f2ede2', stone: '#eae2d4', stoneEdge: '#c3b7a1',
    steel: '#b9c2c6', sage: '#8ba190', caramel: '#d8a878', white: '#f6f2ea',
    glass: '#d6e3ea', block: '#e0d8c6', filled: true, shadow: true,
  },
  cad: {
    ink: INK, wallFill: '#3f526e', wallEdge: INK,
    wood: 'none', woodEdge: INK, fabric: 'none', fabricDark: INK,
    linen: 'none', stone: 'none', stoneEdge: INK,
    steel: 'none', sage: 'none', caramel: 'none', white: 'none',
    glass: 'none', block: 'none', filled: false, shadow: false,
  },
};

// ---------------------------------------------------------------- svg helpers

function el(name: string, attrs: Record<string, string | number> = {}, parent?: Element): SVGElement {
  const node = document.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (parent) parent.appendChild(node);
  return node;
}

function fmt(v: number): string {
  return String(Math.round(v * 1000) / 1000);
}

/** Local group in metres, centred on the item; mirrors the 3D rotY convention. */
function placed(parent: Element, item: { x: number; z: number; rotY: number }): SVGGElement {
  return el('g', { transform: `translate(${fmt(item.x)} ${fmt(item.z)}) rotate(${fmt(-item.rotY)})` }, parent) as SVGGElement;
}

// ---------------------------------------------------------------- walls & openings

function wallPoly(wall: WallData): string {
  const [a, b] = wall.points;
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const len = Math.hypot(dx, dz) || 1e-6;
  const nx = (-dz / len) * wall.thickness / 2, nz = (dx / len) * wall.thickness / 2;
  const pts: Point2D[] = [
    [a[0] + nx, a[1] + nz], [b[0] + nx, b[1] + nz],
    [b[0] - nx, b[1] - nz], [a[0] - nx, a[1] - nz],
  ];
  return pts.map((p) => `${fmt(p[0])},${fmt(p[1])}`).join(' ');
}

interface OpGeom { host: WallData; dir: Point2D; p1: Point2D; p2: Point2D; inward: Point2D }

/** Wall basis plus the jambs of an opening, and the normal pointing indoors. */
function openingGeom(house: HouseData, op: OpeningData): OpGeom {
  const host = house.walls.find((w) => w.id === op.wall) ?? house.walls[0];
  const [a, b] = host.points;
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const len = Math.hypot(dx, dz) || 1e-6;
  const dir: Point2D = [dx / len, dz / len];
  const cx = op.center[0], cz = op.center[1];
  const hw = op.width / 2;
  const p1: Point2D = [cx - dir[0] * hw, cz - dir[1] * hw];
  const p2: Point2D = [cx + dir[0] * hw, cz + dir[1] * hw];
  // face the house centroid so doors swing into the interior
  let cxm = 0, czm = 0;
  for (const r of house.rooms) { cxm += r.boundary.reduce((s, p) => s + p[0], 0) / r.boundary.length; czm += r.boundary.reduce((s, p) => s + p[1], 0) / r.boundary.length; }
  cxm /= Math.max(1, house.rooms.length); czm /= Math.max(1, house.rooms.length);
  let nx = -dir[1], nz = dir[0];
  if ((cxm - cx) * nx + (czm - cz) * nz < 0) { nx = -nx; nz = -nz; }
  return { host, dir, p1, p2, inward: [nx, nz] };
}

// ---------------------------------------------------------------- patterns & defs

function defineDefs(defs: Element, style: Style): void {
  // Light-oak strip flooring: staggered boards, seams, faint grain.
  const wood = el('pattern', { id: 'p-wood', patternUnits: 'userSpaceOnUse', width: 1.44, height: 0.4 }, defs);
  if (style === 'color') {
    el('rect', { width: 1.44, height: 0.4, fill: '#ecdcbf' }, wood);
    for (const [y, x0] of [[0, 0], [0.2, 0.48]] as const) {
      el('rect', { x: fmt(x0), y: fmt(y), width: 0.96, height: 0.19, fill: '#e7d5b4' }, wood);
      el('rect', { x: fmt(x0 + 0.97), y: fmt(y), width: 0.47, height: 0.19, fill: '#efdfc4' }, wood);
      el('line', { x1: fmt(x0), y1: fmt(y + 0.09), x2: fmt(x0 + 0.55), y2: fmt(y + 0.09), stroke: '#dcc59e', 'stroke-width': 0.02 }, wood);
      el('line', { x1: fmt(x0 + 1.02), y1: fmt(y + 0.13), x2: fmt(x0 + 1.43), y2: fmt(y + 0.1), stroke: '#dccba6', 'stroke-width': 0.016 }, wood);
    }
    el('path', { d: 'M0 0H1.44M0 0.2H1.44M0 0.4H1.44M0 0V0.4M0.48 0V0.2M0.97 0.2V0.4M1.44 0V0.2', stroke: '#cbb48e', 'stroke-width': 0.02, fill: 'none' }, wood);
  } else {
    el('path', { d: 'M0 0.2H1.44M0 0.4H1.44M0 0H1.44M0.48 0V0.2M0.97 0.2V0.4M1.44 0V0.2', stroke: INK, 'stroke-width': 0.012, fill: 'none', opacity: 0.3 }, wood);
  }

  // Fine ceramic tile for wet areas.
  const tile = el('pattern', { id: 'p-tile', patternUnits: 'userSpaceOnUse', width: 0.3, height: 0.3 }, defs);
  if (style === 'color') {
    el('rect', { width: 0.3, height: 0.3, fill: '#eef0ec' }, tile);
    el('path', { d: 'M0 0H0.3V0.3', stroke: '#d5d8d0', 'stroke-width': 0.016, fill: 'none' }, tile);
  } else {
    el('path', { d: 'M0 0H0.3V0.3', stroke: INK, 'stroke-width': 0.012, fill: 'none', opacity: 0.3 }, tile);
  }

  // Rug lattice for the fabric field.
  const rug = el('pattern', { id: 'p-rug', patternUnits: 'userSpaceOnUse', width: 0.26, height: 0.26 }, defs);
  el('path', { d: 'M0.13 0L0.26 0.13L0.13 0.26L0 0.13Z', stroke: '#c3bba7', 'stroke-width': 0.016, fill: 'none' }, rug);
  el('circle', { cx: 0.13, cy: 0.13, r: 0.035, fill: '#c3bba7' }, rug);

  if (style === 'color') {
    const blur = el('filter', { id: 'f-soft', x: '-40%', y: '-40%', width: '180%', height: '180%' }, defs);
    el('feGaussianBlur', { stdDeviation: 0.05 }, blur);
    const wsh = el('filter', { id: 'f-wall', x: '-20%', y: '-20%', width: '140%', height: '140%' }, defs);
    el('feDropShadow', { dx: 0.05, dy: 0.09, stdDeviation: 0.06, 'flood-color': '#6b5a42', 'flood-opacity': 0.38 }, wsh);
  }
}

// ---------------------------------------------------------------- rooms

function drawRooms(parent: Element, house: HouseData, style: Style): void {
  const g = el('g', {}, parent);
  for (const room of house.rooms) {
    const d = room.boundary.map((p, i) => `${i ? 'L' : 'M'}${fmt(p[0])} ${fmt(p[1])}`).join('') + 'Z';
    if (style === 'color') {
      el('path', { d, fill: room.floor.material === 'tile_cream' ? 'url(#p-tile)' : 'url(#p-wood)' }, g);
    } else {
      el('path', { d, fill: 'none', stroke: INK, 'stroke-width': 0.012, opacity: 0.28, 'stroke-dasharray': '0.18 0.12' }, g);
    }
  }
}

// ---------------------------------------------------------------- walls layer

function drawWalls(parent: Element, house: HouseData, pal: Palette, style: Style): SVGElement {
  const g = style === 'color' ? el('g', { filter: 'url(#f-wall)' }, parent) : el('g', {}, parent);
  for (const wall of house.walls) {
    el('polygon', { points: wallPoly(wall), fill: pal.wallFill, stroke: pal.wallEdge, 'stroke-width': 0.018, 'stroke-linejoin': 'round' }, g);
    if (style === 'color') {
      // crisp highlight along the wall face for the "thick cut" reading
      el('polygon', { points: wallPoly(wall), fill: 'none', stroke: '#7a6c58', 'stroke-width': 0.012, opacity: 0.55, transform: 'translate(0.015 0.02)' }, g);
    }
  }
  return g;
}

/** Cut the wall band over each opening, then render window / door symbols. */
function drawOpenings(parent: Element, house: HouseData, pal: Palette, style: Style, original:boolean): void {
  const g = el('g', {}, parent);
  for (const op of house.openings) {
    const geo = openingGeom(house, op);
    const t = geo.host.thickness + .018;
    // paper-coloured gap: reads as a cut through the poché on any sheet
    el('line', {
      x1: fmt(geo.p1[0]), y1: fmt(geo.p1[1]), x2: fmt(geo.p2[0]), y2: fmt(geo.p2[1]),
      stroke: PAPER[style], 'stroke-width': fmt(t),
    }, g);
    if (op.type === 'window') drawWindow(g, geo, pal, style);
    else if (op.type === 'door') {
      if(original) {
        // Hinges and folding panel taken from the finished drawing. The entry
        // threshold is shown without a swing symbol on the source sheet.
        if(op.id==='d_entrance')continue;
        if(op.id==='d_master_entry')geo.inward=[0,-1];
        if(op.id==='d_second_bed'){
          [geo.p1,geo.p2]=[geo.p2,geo.p1];
          geo.dir=[0,-1];geo.inward=[-1,0];
        }
        if(op.id==='d_sec_bath_glass'){
          const [x,z]=geo.p1;
          el('path',{d:`M${x} ${z}l.18 .3 .18 -.3`,fill:'none',stroke:pal.ink,'stroke-width':.026},g);
          continue;
        }
      }
      drawDoor(g, geo, op, pal, style);
    }
    else if (style === 'color') {
      el('line', { ...dash(geo.p1, geo.p2), stroke: pal.ink, 'stroke-width': 0.014, 'stroke-dasharray': '0.1 0.08', opacity: 0.6 }, g);
    }
  }
}

function dash(a: Point2D, b: Point2D): Record<string, string> {
  return { x1: fmt(a[0]), y1: fmt(a[1]), x2: fmt(b[0]), y2: fmt(b[1]) };
}

function drawWindow(g: Element, geo: OpGeom, pal: Palette, style: Style): void {
  const half = geo.host.thickness / 2;
  const nx = geo.inward[0], nz = geo.inward[1];
  const line = (off: number, w: number, color: string) =>
    el('line', {
      x1: fmt(geo.p1[0] + nx * off), y1: fmt(geo.p1[1] + nz * off),
      x2: fmt(geo.p2[0] + nx * off), y2: fmt(geo.p2[1] + nz * off),
      stroke: color, 'stroke-width': fmt(w),
    }, g);
  if (style === 'color') {
    line(0, geo.host.thickness * 0.72, pal.glass);
    line(-half * 0.62, 0.028, pal.wallEdge);
    line(half * 0.62, 0.028, pal.wallEdge);
    line(0, 0.03, '#9fb4c0');
  } else {
    // CAD: sill-to-head shown as glazing lines between jamb ticks
    line(0, 0.024, INK);
    line(-half * 0.6, 0.018, INK);
    line(half * 0.6, 0.018, INK);
    for (const p of [geo.p1, geo.p2])
      el('line', { x1: fmt(p[0] + nx * half), y1: fmt(p[1] + nz * half), x2: fmt(p[0] - nx * half), y2: fmt(p[1] - nz * half), stroke: INK, 'stroke-width': 0.03 }, g);
  }
}

function drawDoor(g: Element, geo: OpGeom, op: OpeningData, pal: Palette, style: Style): void {
  const stroke = style === 'cad' ? INK : pal.ink;
  const sw = style === 'cad' ? 0.02 : 0.024;
  const [hx, hz] = geo.p1; // hinge at the p1 jamb
  const leafLen = op.width;
  const [nx, nz] = geo.inward;
  const tipX = hx + nx * leafLen, tipZ = hz + nz * leafLen;
  // swing arc from the far jamb to the leaf tip
  const r = leafLen;
  const large = 0;
  // y-down SVG: clockwise sweep when the inward normal sits at +90° of the wall dir
  const sweep = cross(geo.dir, geo.inward) > 0 ? 1 : 0;
  el('path', {
    d: `M${fmt(geo.p2[0])} ${fmt(geo.p2[1])} A${fmt(r)} ${fmt(r)} 0 ${large} ${sweep} ${fmt(tipX)} ${fmt(tipZ)}`,
    fill: 'none', stroke, 'stroke-width': fmt(sw * 0.5), opacity: 0.75,
  }, g);
  // leaf drawn perpendicular (open 90°)
  el('line', { x1: fmt(hx), y1: fmt(hz), x2: fmt(tipX), y2: fmt(tipZ), stroke, 'stroke-width': fmt(sw), 'stroke-linecap': 'round' }, g);
  // threshold strip across the gap
  el('line', { ...dash(geo.p1, geo.p2), stroke, 'stroke-width': 0.03, opacity: 0.5 }, g);
}

function cross(a: Point2D, b: Point2D): number { return a[0] * b[1] - a[1] * b[0]; }

// ---------------------------------------------------------------- furniture

interface DrawCtx { g: SVGGElement; pal: Palette; style: Style; w: number; d: number; spec?: string }

function shadowFor(parent: Element, w: number, d: number, rx = 0.06): void {
  el('rect', {
    x: fmt(-w / 2 + 0.05), y: fmt(-d / 2 + 0.08), width: fmt(w), height: fmt(d), rx: fmt(rx),
    fill: '#54432c', opacity: 0.2, filter: 'url(#f-soft)',
  }, parent);
}

function rr(c: DrawCtx, x: number, z: number, w: number, d: number, fill: string, rx = 0.04, sw = 0.016): SVGElement {
  return el('rect', {
    x: fmt(x - w / 2), y: fmt(z - d / 2), width: fmt(w), height: fmt(d), rx: fmt(rx),
    fill: c.pal.filled && fill !== 'none' ? fill : 'none',
    stroke: c.style === 'cad' ? INK : c.pal.ink, 'stroke-width': fmt(sw),
  }, c.g);
}

function pillow(c: DrawCtx, cx: number, cz: number, w: number, d: number, fill: string, angle = 0): void {
  if (!c.pal.filled) return;
  el('rect', {
    x: fmt(-w / 2), y: fmt(-d / 2), width: fmt(w), height: fmt(d), rx: fmt(Math.min(w, d) * 0.32),
    fill, stroke: c.pal.ink, 'stroke-width': 0.014,
    transform: `translate(${fmt(cx)} ${fmt(cz)}) rotate(${fmt(angle)})`,
  }, c.g);
}

function sofaBody(c: DrawCtx, withArms: boolean): void {
  const { w, d, pal, style } = c;
  if (style === 'color') shadowFor(c.g, w, d, 0.09);
  rr(c, 0, 0, w, d, pal.fabric, 0.08);
  rr(c, 0, -d / 2 + d * 0.13, w - (withArms ? 0.2 : 0.05), d * 0.2, pal.fabricDark, 0.05);
  const seatW = w - (withArms ? 0.34 : 0.1);
  const seats = withArms ? 3 : 2;
  for (let i = 0; i < seats; i++)
    rr(c, -seatW / 2 + (seatW * (i + 0.5)) / seats, d * 0.1, seatW / seats - 0.04, d * 0.52, pal.fabric, 0.06, 0.013);
  if (withArms)
    for (const sx of [-1, 1]) rr(c, sx * (w / 2 - 0.09), d * 0.08, 0.16, d * 0.6, pal.fabricDark, 0.06, 0.013);
  pillow(c, -w * 0.22, -d * 0.14, w * 0.2, d * 0.3, pal.white, -6);
  pillow(c, w * 0.2, -d * 0.14, w * 0.2, d * 0.3, pal.caramel, 7);
}

function tableTop(c: DrawCtx, shape: 'rect' | 'oval'): void {
  const { w, d, pal, style } = c;
  if (style === 'color') shadowFor(c.g, w, d, shape === 'oval' ? d / 2 : 0.05);
  if (shape === 'oval') {
    el('ellipse', { cx: 0, cy: 0, rx: fmt(w / 2), ry: fmt(d / 2), fill: pal.filled ? pal.wood : 'none', stroke: style === 'cad' ? INK : pal.woodEdge, 'stroke-width': 0.02 }, c.g);
    el('ellipse', { cx: 0, cy: 0, rx: fmt(w / 2 - 0.07), ry: fmt(d / 2 - 0.07), fill: 'none', stroke: pal.ink, 'stroke-width': 0.01, opacity: 0.4 }, c.g);
  } else {
    rr(c, 0, 0, w, d, pal.wood, 0.04);
    rr(c, 0, 0, w - 0.08, d - 0.08, pal.wood, 0.03, 0.01);
  }
  if (style === 'color') {
    for (const sz of [-1, 1]) { // place settings: plate, cutlery, glass
      const z = sz * (d / 2 - 0.22);
      el('circle', { cx: 0, cy: fmt(z), r: 0.13, fill: pal.white, stroke: pal.stoneEdge, 'stroke-width': 0.014 }, c.g);
      el('circle', { cx: 0, cy: fmt(z), r: 0.085, fill: 'none', stroke: pal.stoneEdge, 'stroke-width': 0.01 }, c.g);
      for (const sx of [-1, 1]) {
        el('line', { x1: fmt(sx * 0.19), y1: fmt(z - 0.07), x2: fmt(sx * 0.19), y2: fmt(z + 0.07), stroke: pal.stoneEdge, 'stroke-width': 0.02 }, c.g);
        el('circle', { cx: fmt(sx * 0.27), cy: fmt(z), r: 0.032, fill: pal.glass, stroke: pal.stoneEdge, 'stroke-width': 0.01 }, c.g);
      }
    }
    el('ellipse', { cx: 0, cy: 0, rx: 0.055, ry: 0.1, fill: pal.sage, stroke: pal.stoneEdge, 'stroke-width': 0.01 }, c.g);
  }
}

function bedBody(c: DrawCtx): void {
  const { w, d, pal, style } = c;
  if (style === 'color') shadowFor(c.g, w + 0.04, d + 0.04, 0.05);
  rr(c, 0, 0, w, d, pal.wood, 0.03);
  rr(c, 0, -d * 0.46, w - 0.06, d * 0.08, pal.fabricDark, 0.02); // headboard at -Z end
  rr(c, 0, 0.02, w - 0.1, d - 0.14, pal.linen, 0.05); // mattress
  if (style === 'color') {
    const dz0 = -d * 0.02;
    el('rect', { x: fmt(-w / 2 + 0.06), y: fmt(dz0), width: fmt(w - 0.12), height: fmt(d / 2 + 0.05), rx: 0.05, fill: '#dde4df', stroke: pal.ink, 'stroke-width': 0.014 }, c.g);
    el('rect', { x: fmt(-w / 2 + 0.06), y: fmt(dz0), width: fmt(w - 0.12), height: 0.16, rx: 0.04, fill: '#f6f3ea', stroke: pal.ink, 'stroke-width': 0.012 }, c.g);
    el('rect', { x: fmt(-w / 2 + 0.06), y: fmt(d / 2 - 0.3), width: fmt(w - 0.12), height: 0.22, fill: pal.caramel, stroke: pal.ink, 'stroke-width': 0.012, opacity: 0.85 }, c.g);
    pillow(c, -w * 0.21, -d * 0.3, w * 0.34, 0.42, pal.white);
    pillow(c, w * 0.21, -d * 0.3, w * 0.34, 0.42, pal.white);
    pillow(c, -w * 0.2, -d * 0.37, w * 0.26, 0.3, pal.fabric, 5);
    pillow(c, w * 0.2, -d * 0.37, w * 0.26, 0.3, pal.fabric, -5);
  } else {
    el('rect', { x: fmt(-w / 2 + 0.06), y: fmt(-d * 0.02), width: fmt(w - 0.12), height: fmt(d / 2 + 0.05), rx: 0.05, fill: 'none', stroke: INK, 'stroke-width': 0.012, 'stroke-dasharray': '0.09 0.06' }, c.g);
    for (const sx of [-1, 1]) rr(c, sx * w * 0.21, -d * 0.3, w * 0.34, 0.42, 'none', 0.06, 0.012);
  }
}

function plantBody(c: DrawCtx): void {
  const r = Math.min(c.w, c.d) / 2;
  if (c.style === 'color') {
    const leaves: Array<[number, number, number, string, number]> = [
      [0, 0, r * 1.9, '#9db48d', 0], [-r * 0.9, -r * 0.4, r * 1.2, '#7f9a80', -30],
      [r * 0.9, -r * 0.3, r * 1.15, '#8ba190', 30], [-r * 0.5, r * 0.7, r, '#6f8d7c', -50],
      [r * 0.55, r * 0.6, r * 0.95, '#a9bd97', 48], [0, -r * 0.95, r * 0.85, '#8fae8b', 0],
    ];
    for (const [x, z, len, col, ang] of leaves)
      el('ellipse', {
        cx: fmt(x), cy: fmt(z), rx: fmt(r * 0.52), ry: fmt(len / 2), fill: col,
        stroke: '#5f7a63', 'stroke-width': 0.012, opacity: 0.92,
        transform: `rotate(${ang} ${fmt(x)} ${fmt(z)})`,
      }, c.g);
  }
  el('circle', { cx: 0, cy: 0, r: fmt(r * 0.62), fill: c.pal.filled ? '#cdd4cb' : 'none', stroke: c.style === 'cad' ? INK : c.pal.ink, 'stroke-width': 0.016 }, c.g);
  el('circle', { cx: 0, cy: 0, r: fmt(r * 0.4), fill: c.pal.filled ? '#e8e3d5' : 'none', stroke: c.pal.ink, 'stroke-width': 0.012 }, c.g);
}

function cabinetBody(c: DrawCtx): void {
  rr(c, 0, 0, c.w, c.d, c.pal.wood, 0.02);
  const spec = c.spec ?? '';
  const n = spec.length || Math.max(1, Math.round(c.w / 0.5));
  const colW = c.w / n;
  for (let i = 0; i < n; i++) {
    const x = -c.w / 2 + colW * (i + 0.5);
    const kind = spec[i] ?? 'd';
    rr(c, x, 0, colW - 0.025, c.d - 0.05, kind === 'o' ? c.pal.white : c.pal.fabric, 0.015, 0.012);
    if (kind === 'r') {
      el('line', { x1: fmt(x - colW / 2 + 0.03), y1: 0, x2: fmt(x + colW / 2 - 0.03), y2: 0, stroke: c.pal.ink, 'stroke-width': 0.012, opacity: 0.8 }, c.g);
      el('line', { x1: fmt(x - colW * 0.18), y1: fmt(c.d / 2 - 0.075), x2: fmt(x + colW * 0.18), y2: fmt(c.d / 2 - 0.075), stroke: c.pal.ink, 'stroke-width': 0.02 }, c.g);
    } else if (kind === 'o') {
      el('line', { x1: fmt(x), y1: fmt(-c.d / 2 + 0.05), x2: fmt(x), y2: fmt(c.d / 2 - 0.05), stroke: c.pal.ink, 'stroke-width': 0.012, opacity: 0.6 }, c.g);
    } else {
      el('line', { x1: fmt(x - colW * 0.16), y1: fmt(c.d / 2 - 0.07), x2: fmt(x + colW * 0.16), y2: fmt(c.d / 2 - 0.07), stroke: c.pal.ink, 'stroke-width': 0.018 }, c.g);
    }
  }
}

const drawers: Record<string, (c: DrawCtx) => void> = {
  sofa_long: (c) => sofaBody(c, true),
  sofa_double: (c) => sofaBody(c, false),
  lounge_chair: (c) => {
    rr(c, 0, 0.08, c.w * 0.86, c.d * 0.7, c.pal.fabric, 0.07);
    rr(c, 0, -c.d / 2 + c.d * 0.12, c.w * 0.86, c.d * 0.2, c.pal.fabricDark, 0.05);
    pillow(c, -c.w * 0.18, 0.02, c.w * 0.3, c.d * 0.34, c.pal.caramel, 8);
  },
  coffee_table: (c) => {
    rr(c, 0, 0, c.w, c.d, c.pal.wood, 0.05);
    rr(c, 0, 0, c.w - 0.07, c.d - 0.07, c.pal.wood, 0.04, 0.01);
    if (c.style === 'color') {
      rr(c, -c.w * 0.16, -0.05, 0.26, 0.19, c.pal.white, 0.015, 0.012);
      el('circle', { cx: fmt(c.w * 0.24), cy: 0.08, r: 0.055, fill: c.pal.white, stroke: c.pal.ink, 'stroke-width': 0.012 }, c.g);
      el('circle', { cx: fmt(c.w * 0.24), cy: 0.08, r: 0.032, fill: c.pal.sage }, c.g);
    }
  },
  dining_table: (c) => tableTop(c, 'rect'),
  dining_table_oval: (c) => tableTop(c, 'oval'),
  chair: (c) => {
    rr(c, 0, 0.05, c.w * 0.92, c.d * 0.72, c.pal.fabric, 0.05);
    rr(c, 0, -c.d / 2 + c.d * 0.11, c.w * 0.88, c.d * 0.16, c.pal.fabricDark, 0.03);
  },
  side_table: (c) => {
    const r = Math.min(c.w, c.d) / 2;
    el('circle', { cx: 0, cy: 0, r: fmt(r), fill: c.pal.filled ? c.pal.wood : 'none', stroke: c.style === 'cad' ? INK : c.pal.woodEdge, 'stroke-width': 0.018 }, c.g);
    el('circle', { cx: 0, cy: 0, r: fmt(r - 0.06), fill: 'none', stroke: c.pal.ink, 'stroke-width': 0.01, opacity: 0.5 }, c.g);
  },
  bed_double: bedBody,
  rug_rect: (c) => {
    if (c.style === 'color') {
      el('rect', { x: fmt(-c.w / 2), y: fmt(-c.d / 2), width: fmt(c.w), height: fmt(c.d), rx: 0.05, fill: '#e9e2d2', stroke: c.pal.ink, 'stroke-width': 0.016 }, c.g);
      el('rect', { x: fmt(-c.w / 2 + 0.09), y: fmt(-c.d / 2 + 0.09), width: fmt(c.w - 0.18), height: fmt(c.d - 0.18), rx: 0.03, fill: 'url(#p-rug)', stroke: '#b8ae97', 'stroke-width': 0.014 }, c.g);
      el('rect', { x: fmt(-c.w / 2 + 0.16), y: fmt(-c.d / 2 + 0.16), width: fmt(c.w - 0.32), height: fmt(c.d - 0.32), rx: 0.02, fill: 'none', stroke: '#c8bfa9', 'stroke-width': 0.012 }, c.g);
    } else {
      el('rect', { x: fmt(-c.w / 2), y: fmt(-c.d / 2), width: fmt(c.w), height: fmt(c.d), rx: 0.05, fill: 'none', stroke: INK, 'stroke-width': 0.012, 'stroke-dasharray': '0.1 0.07' }, c.g);
    }
  },
  tv_cabinet: (c) => {
    rr(c, 0, 0, c.w, c.d, c.pal.wood, 0.03);
    const n = Math.max(2, Math.round(c.w / 0.55));
    for (let i = 1; i < n; i++)
      el('line', { x1: fmt(-c.w / 2 + (c.w * i) / n), y1: fmt(-c.d / 2 + 0.03), x2: fmt(-c.w / 2 + (c.w * i) / n), y2: fmt(c.d / 2 - 0.03), stroke: c.pal.ink, 'stroke-width': 0.012, opacity: 0.7 }, c.g);
    for (let i = 0; i < n; i++)
      el('line', { x1: fmt(-c.w / 2 + (c.w * (i + 0.5)) / n), y1: fmt(c.d / 2 - 0.07), x2: fmt(-c.w / 2 + (c.w * (i + 0.5)) / n), y2: fmt(c.d / 2 - 0.035), stroke: c.pal.ink, 'stroke-width': 0.02 }, c.g);
  },
  plant: plantBody,
  custom_cabinet: cabinetBody,
};

function drawFurniture(parent: Element, items: readonly FurnitureItem[], pal: Palette, style: Style): void {
  const g = el('g', {}, parent);
  for (const item of [...items].sort((a,b)=>(a.id==='f_perch'?2:a.h)-(b.id==='f_perch'?2:b.h))) {
    const local = placed(g, item);
    const finish=finishOf(item.assetId);
    const tint=style==='color' && finish.suffix ? {...pal, fabric:finish.color, wood:finish.color, linen:finish.color, block:finish.color} : pal;
    const ctx: DrawCtx = { g: local, pal:tint, style, w: item.w, d: item.d, spec: cabinetSpecOf(item) ?? undefined };
    if(item.id.startsWith('f_stool_')){
      el('circle',{cx:0,cy:0,r:item.w/2,fill:pal.filled?pal.sage:'none',stroke:pal.ink,'stroke-width':.017},local);
      continue;
    }
    const draw = drawers[baseAsset(item.assetId)];
    if (draw) { draw(ctx); continue; }
    if (style === 'color') shadowFor(local, item.w, item.d, 0.05);
    rr(ctx, 0, 0, item.w, item.d, tint.block, 0.04);
    el('rect', {
      x: fmt(-item.w / 2 + 0.06), y: fmt(-item.d / 2 + 0.06), width: fmt(item.w - 0.12), height: fmt(item.d - 0.12),
      rx: 0.03, fill: 'none', stroke: pal.ink, 'stroke-width': 0.01, opacity: 0.45,
    }, local);
  }
}

// ---------------------------------------------------------------- fixed built-ins

/** Hardcoded fittings only match the built-in example plan; external houses skip them. */
function isOriginalHouse(house: HouseData): boolean {
  const b = house.meta.bounds;
  return Math.abs(b.width - 11.96) < 0.03 && Math.abs(b.depth - 10.67) < 0.03;
}

function fitRect(parent: Element, x: number, z: number, w: number, d: number, fill: string, pal: Palette, rx = 0.02): SVGElement {
  return el('rect', {
    x: fmt(x - w / 2), y: fmt(z - d / 2), width: fmt(w), height: fmt(d), rx: fmt(rx),
    fill: pal.filled ? fill : 'none', stroke: pal.ink, 'stroke-width': 0.014,
  }, parent);
}

/** Built-in cabinets, kitchen worktop/sink/hob, bath fixtures — original plan only. */
function drawFixedFittings(parent: Element, house: HouseData, pal: Palette, style: Style): void {
  if (!isOriginalHouse(house)) return;
  const g = el('g', {}, parent);
  const R = (x: number, z: number, w: number, d: number, fill: string, rx = 0.02) => fitRect(g, x, z, w, d, fill, pal, rx);
  const colored = style === 'color';

  // kitchen worktop runs with stone edge lines
  R(-3.29, 0.62, 2.6, 0.55, pal.stone);
  R(-5.18, 0.62, 0.62, 0.55, pal.stone);
  R(-5.18, 0.015, 0.64, 0.71, pal.stone);
  if (colored) el('line', { x1: -4.59, y1: 0.345, x2: -1.99, y2: 0.345, stroke: pal.stoneEdge, 'stroke-width': 0.02 }, g);
  // sink + faucet
  R(-5.14, 0.01, 0.43, 0.57, pal.steel, 0.06);
  R(-5.14, 0.01, 0.34, 0.46, pal.glass, 0.05);
  el('circle', { cx: -5.415, cy: 0.01, r: 0.022, fill: pal.ink }, g);
  el('line', { x1: -5.415, y1: 0.01, x2: -5.27, y2: 0.01, stroke: pal.ink, 'stroke-width': 0.028 }, g);
  // two-burner hob
  R(-3.06, 0.665, 0.71, 0.42, colored ? '#3c4148' : 'none', 0.03);
  for (const x of [-3.22, -2.9]) {
    el('circle', { cx: x, cy: 0.665, r: 0.105, fill: colored ? '#a7b0be' : 'none', stroke: pal.ink, 'stroke-width': 0.014 }, g);
    el('circle', { cx: x, cy: 0.665, r: 0.058, fill: colored ? '#222a36' : 'none', stroke: pal.ink, 'stroke-width': 0.012 }, g);
  }

  // tall storage, fridge, counters and peninsula
  R(-5.56, -2.89, 1.46, 0.53, pal.wood);
  R(-4.42, -2.89, 0.72, 0.57, pal.steel, 0.04);
  if (colored) el('line', { x1: -4.06, y1: -3.16, x2: -4.06, y2: -2.62, stroke: pal.stoneEdge, 'stroke-width': 0.02 }, g);
  R(-2.93, -2.96, 2.22, 0.395, pal.wood);
  R(-5.21, -1.07, 2.22, 0.59, pal.white);
  R(-3.31, -1.1, 1.51, 0.62, pal.wood);
  if (colored) for (const x of [-3.87, -3.31, -2.75]) el('line', { x1: x, y1: -1.38, x2: x, y2: -0.82, stroke: pal.stoneEdge, 'stroke-width': 0.014, opacity: 0.7 }, g);

  // entry shoe cabinet, study desk run on the east wall
  R(0.76, 0.79, 1.21, 0.31, pal.wood);
  R(3.22, 2.06, 1.8, 0.32, pal.wood);
  R(4.711, .633, .648, 2.403, pal.wood, 0.03);
  if (colored) {
    for (const z of [0.13, 1.5]) R(4.78, z, 0.29, 0.16, pal.white, 0.015);
    R(4.64, 0.827, 0.26, 0.19, pal.sage, 0.02);
  }

  // living display cabinet (stone doors) + master wardrobe
  R(2.39, -4.96, 3.18, 0.54, pal.stone);
  if (colored) for (let i = 0; i < 6; i++) el('line', { x1: 0.8 + i * 0.53, y1: -5.21, x2: 0.8 + i * 0.53, y2: -4.71, stroke: pal.stoneEdge, 'stroke-width': 0.014 }, g);
  R(-3.85, -6.24, 0.56, 0.53, pal.wood);
  el('line', { x1: -3.85, y1: -6.48, x2: -3.85, y2: -6.0, stroke: pal.ink, 'stroke-width': 0.014 }, g);

  // second bedroom window bench + reading shelf
  R(-5.21, -6.31, 2.19, 0.42, pal.wood);
  if (colored) R(-5.21, -6.31, 2.15, 0.4, pal.sage, 0.03);

  R(3.86,-4.2,.541,.397,pal.sage,.025);
  R(3.86,-4.299,.297,.207,pal.white,.04);
  for(const x of [3.727,3.993])el('circle',{cx:x,cy:-4.096,r:.085,fill:colored?pal.glass:'none',stroke:pal.ink,'stroke-width':.014},g);
  R(-.925,-6.438,.325,.29,pal.white,.128);
  R(.58,-7.015,.059,.685,pal.steel,.012);
  // bathrooms: vanity units with oval basins
  R(-1.71, -4.97, 0.52, 0.75, pal.wood);
  el('ellipse', { cx: -1.71, cy: -4.97, rx: 0.22, ry: 0.175, fill: pal.filled ? pal.white : 'none', stroke: pal.ink, 'stroke-width': 0.014 }, g);
  el('ellipse', { cx: -1.71, cy: -4.97, rx: 0.17, ry: 0.14, fill: pal.filled ? pal.glass : 'none' }, g);
  R(-.92, -7.63, 1.04, .51, pal.wood);
  el('ellipse', { cx: -.92, cy: -7.63, rx: .22, ry: .175, fill: pal.filled ? pal.white : 'none', stroke: pal.ink, 'stroke-width': 0.014 }, g);
  R(-1.81, -5.935, 0.55, 0.39, pal.white);
  el('ellipse', { cx: -1.81, cy: -5.935, rx: .17, ry: .08, fill: pal.filled ? pal.glass : 'none', stroke: pal.ink, 'stroke-width': 0.014 }, g);
  // wall-hung toilet
  R(0.04, -7.81, 0.42, 0.16, pal.white, 0.03);
  el('ellipse', { cx: 0.04, cy: -7.52, rx: 0.19, ry: 0.26, fill: pal.filled ? pal.white : 'none', stroke: pal.ink, 'stroke-width': 0.014 }, g);
  el('ellipse', { cx: 0.04, cy: -7.5, rx: 0.13, ry: 0.19, fill: pal.filled ? pal.glass : 'none' }, g);
  // shower rose, floor drain
  el('circle', { cx: -2.32, cy: -6.25, r: 0.11, fill: 'none', stroke: pal.ink, 'stroke-width': 0.016, 'stroke-dasharray': '0.05 0.035' }, g);
  el('circle', { cx: -2.32, cy: -6.25, r: 0.03, fill: pal.ink }, g);
  el('circle', { cx: -1.665, cy: -5.81, r: 0.05, fill: 'none', stroke: pal.ink, 'stroke-width': 0.014 }, g);
  el('line', { x1: -1.715, y1: -5.81, x2: -1.615, y2: -5.81, stroke: pal.ink, 'stroke-width': 0.012 }, g);
  el('line', { x1: -1.665, y1: -5.86, x2: -1.665, y2: -5.76, stroke: pal.ink, 'stroke-width': 0.012 }, g);
}

// ---------------------------------------------------------------- dimensions (CAD)

/** Cluster coordinates that repeat within tol — real wall lines become chain points. */
function cluster(values: number[], tol = 0.06): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  const out: number[] = [];
  for (const v of sorted) if (!out.length || v - out[out.length - 1] > tol) out.push(v);
  return out;
}

function dimText(parent: Element, x: number, z: number, valueM: number, rotate = false): void {
  const t = el('text', {
    x: fmt(x), y: fmt(z), fill: INK, 'font-size': 0.24, 'text-anchor': 'middle',
    'font-family': "'SF Mono', ui-monospace, Menlo, monospace",
    ...(rotate ? { transform: `rotate(-90 ${fmt(x)} ${fmt(z)})` } : {}),
  }, parent);
  t.textContent = String(Math.round(valueM * 1000)); // millimetres
}

function drawDimensions(parent: Element, house: HouseData, original: boolean): void {
  const g = el('g', {}, parent);
  const xs: number[] = [], zs: number[] = [];
  for (const w of house.walls) for (const p of w.points) { xs.push(p[0]); zs.push(p[1]); }
  const minX = cluster(xs)[0], maxX = cluster(xs).at(-1)!;
  const minZ = cluster(zs)[0], maxZ = cluster(zs).at(-1)!;

  const chainX = (coords: number[], yLine: number, yFrom: number): void => {
    el('line', { x1: fmt(coords[0]), y1: fmt(yLine), x2: fmt(coords.at(-1)!), y2: fmt(yLine), stroke: INK, 'stroke-width': 0.016 }, g);
    for (const x of coords) {
      el('line', { x1: fmt(x), y1: fmt(yFrom), x2: fmt(x), y2: fmt(yLine + (yLine < (minZ + maxZ) / 2 ? -0.1 : 0.1)), stroke: INK, 'stroke-width': 0.012 }, g);
      el('line', { x1: fmt(x - 0.08), y1: fmt(yLine + 0.08), x2: fmt(x + 0.08), y2: fmt(yLine - 0.08), stroke: INK, 'stroke-width': 0.028 }, g);
    }
    for (let i = 0; i < coords.length - 1; i++) {
      const seg = coords[i + 1] - coords[i];
      if (seg < 0.35) continue;
      dimText(g, (coords[i] + coords[i + 1]) / 2, yLine - 0.09, seg);
    }
  };
  const chainZ = (coords: number[], xLine: number, xFrom: number): void => {
    el('line', { x1: fmt(xLine), y1: fmt(coords[0]), x2: fmt(xLine), y2: fmt(coords.at(-1)!), stroke: INK, 'stroke-width': 0.016 }, g);
    for (const z of coords) {
      el('line', { x1: fmt(xFrom), y1: fmt(z), x2: fmt(xLine + (xLine < (minX + maxX) / 2 ? -0.1 : 0.1)), y2: fmt(z), stroke: INK, 'stroke-width': 0.012 }, g);
      el('line', { x1: fmt(xLine - 0.08), y1: fmt(z - 0.08), x2: fmt(xLine + 0.08), y2: fmt(z + 0.08), stroke: INK, 'stroke-width': 0.028 }, g);
    }
    for (let i = 0; i < coords.length - 1; i++) {
      const seg = coords[i + 1] - coords[i];
      if (seg < 0.35) continue;
      dimText(g, xLine - 0.12, (coords[i] + coords[i + 1]) / 2, seg, true);
    }
  };

  if(original){
    // Extension lines come from the dimensioned sheet. Include the wall
    // thicknesses in the chain, even when their labels cannot fit at this scale.
    const chain = (start:number,mm:number[])=>{
      const values=[start];
      for(const part of mm)values.push(values.at(-1)!+part/1000);
      return values;
    };
    const left=-6.68, top=-8.195;
    const right=left+house.meta.bounds.width, bottom=top+house.meta.bounds.depth;
    chainX(chain(left,[240,3165,120,1775,240,1777,120,3464,240]),top-.62,top-.04);
    chainX([left,right],top-1.23,top-.74);
    chainX(chain(left,[348,1462,240,2723,217,1570,240,1910,240,2810,200]),bottom+.71,bottom+.04);
    chainZ([top,bottom],left-1.2,left-.14);
    chainZ(chain(top,[240,3275,258,3520,262,2875,240]),right+.96,right+.09);
    return;
  }
  const topXs = cluster(house.walls.filter((w) => w.points[0][1] < minZ + 0.02 || w.points[1][1] < minZ + 0.02).flatMap((w) => w.points.map((p) => p[0])));
  const leftZs = cluster(house.walls.filter((w) => w.points[0][0] < minX + 0.02 || w.points[1][0] < minX + 0.02).flatMap((w) => w.points.map((p) => p[1])));
  chainX(topXs, minZ - 0.7, minZ - 0.06);
  chainX([minX, maxX], minZ - 1.35, minZ - 0.85);
  chainZ(leftZs, minX - 0.7, minX - 0.06);
  chainZ([minZ, maxZ], minX - 1.35, minX - 0.85);
}

// ---------------------------------------------------------------- entry point

/**
 * Render the plan as a standalone SVG in world coordinates.
 * @param original draw the hardcoded built-ins of the built-in example plan
 */
export function illustratedPlan(
  house: HouseData,
  items: readonly FurnitureItem[],
  style: 'cad' | 'color',
  original: boolean,
): SVGSVGElement {
  const pal = PALETTES[style];
  const svg = el('svg', {
    width: '100%', height: '100%',
    preserveAspectRatio: 'xMidYMid meet',
  }) as SVGSVGElement;

  const xs: number[] = [], zs: number[] = [];
  for (const w of house.walls) for (const p of w.points) { xs.push(p[0]); zs.push(p[1]); }
  for (const it of items) { xs.push(it.x + it.w / 2, it.x - it.w / 2); zs.push(it.z + it.d / 2, it.z - it.d / 2); }
  const pad = style === 'cad' ? 2 : 0.6;
  const minX = Math.min(...xs) - pad, maxX = Math.max(...xs) + pad;
  const minZ = Math.min(...zs) - pad, maxZ = Math.max(...zs) + pad;
  svg.setAttribute('viewBox', `${fmt(minX)} ${fmt(minZ)} ${fmt(maxX - minX)} ${fmt(maxZ - minZ)}`);

  const defs = el('defs', {}, svg);
  defineDefs(defs, style);

  drawRooms(svg, house, style);
  if (original) drawFixedFittings(svg, house, pal, style); // no-op unless the house matches
  drawFurniture(svg, items, pal, style);
  drawWalls(svg, house, pal, style);
  drawOpenings(svg, house, pal, style,original);
  if (original) el('rect',{x:.8,y:-4.41,width:1.3,height:.067,rx:.016,fill:pal.ink},svg);
  if (style === 'cad') drawDimensions(svg, house, original);
  return svg;
}
