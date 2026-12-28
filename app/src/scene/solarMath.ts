import type { HouseData, Point2D, WallData } from '../types/house';
import { roomAt } from './furnitureStaging';
import { wallPieces } from './walls';

export interface SunSettings {
  hour: number;
  season: 'spring' | 'summer' | 'autumn' | 'winter';
  latitude: number;
  north: number;
  lamp: number;
  warmth: number;
}

/** Generic demonstration site of the public sample plan: north latitude 30°,
 * on the UTC+8 central meridian (120°E), so the clock reads as Beijing time.
 * The plan's "up" is rotated -90° and the simulation opens on a
 * winter-solstice afternoon. Values are illustrative, not a real address. */
export const demoSun = { season:'winter', hour:15.5, north:-90, latitude:30, longitude:120 } as const;

const rad = Math.PI / 180;
const declination = { spring: 0, summer: 23.44, autumn: 0, winter: -23.44 };

// Approximate equation of time (minutes) for the four representative dates.
// Convert the clock once, before feeding apparent solar time to the projection.
export function localSun(settings:SunSettings, longitude:number) {
  const minutes={spring:-7.5,summer:-1.8,autumn:7.5,winter:1.8}[settings.season];
  const hour=(settings.hour+(4*(longitude-120)+minutes)/60+24)%24;
  return {...settings,hour};
}

/** Apparent solar time, equinoxes and solstices. The bearing is geographic,
 * while x/y/z are the direction toward the sun in plan coordinates. */
export function solarPosition({hour, season, latitude, north}: SunSettings) {
  const h = (hour - 12) * 15 * rad, d = declination[season] * rad, p = latitude * rad;
  const east = -Math.cos(d) * Math.sin(h);
  const n = Math.cos(p) * Math.sin(d) - Math.sin(p) * Math.cos(d) * Math.cos(h);
  const y = Math.sin(p) * Math.sin(d) + Math.cos(p) * Math.cos(d) * Math.cos(h);
  const angle = north * rad;
  return {
    altitude: Math.asin(Math.max(-1, Math.min(1, y))) / rad,
    azimuth: (Math.atan2(east, n) / rad + 360) % 360,
    x: east * Math.cos(angle) + n * Math.sin(angle), y,
    z: east * Math.sin(angle) - n * Math.cos(angle),
  };
}

type Quad = Point2D[];
type Patch = { corners: Quad; bottom: number; top: number; normal?: Point2D };

// Build the mask from full, uncut wall solids. Changing the camera's cutaway
// must never open a new path for sunlight through an opaque wall.
export function solarGeometry(house: HouseData) {
  const panes: (Patch & {normal: Point2D})[] = [], solids: Patch[] = [];
  function add(wall: WallData, origin: Point2D, start: number, end: number,
    bottom: number, top: number, depth: number, window = false) {
    const [a,b] = wall.points;
    const length = Math.hypot(b[0]-a[0], b[1]-a[1]);
    if (!length || top <= bottom || end <= start) return;
    const ux = (b[0]-a[0])/length, uz = (b[1]-a[1])/length;
    const at = (s: number, t: number): Point2D => [origin[0]+ux*s-uz*t, origin[1]+uz*s+ux*t];
    const r = depth / 2;
    const corners = [at(start,r), at(end,r), at(end,-r), at(start,-r)];
    if (!window) { solids.push({corners,bottom,top}); return; }
    // A wall can be drawn in either direction, including around a recess.
    const inside = roomAt(house.rooms, ...at(0, wall.thickness/2+.05));
    const normal: Point2D = inside ? [uz,-ux] : [-uz,ux];
    panes.push({corners,bottom,top,normal});
  }
  for (const piece of wallPieces(house.walls,house.openings)) {
    const {wall,s0,s1,y0,y1} = piece;
    add(wall,wall.points[0],s0,s1,y0,y1,wall.thickness);
  }
  const walls = new Map(house.walls.map(w => [w.id,w]));
  for (const op of house.openings) {
    const wall = walls.get(op.wall);
    if (!wall || wall.kind !== 'exterior') continue;
    if (op.type === 'door') add(wall,op.center,-op.width/2,op.width/2,op.sill,op.top,.055);
    if (op.type !== 'window') continue;
    const half = op.width / 2, sections = Math.ceil(op.width / 1.15);
    const bar = op.sill + .72 * (op.top - op.sill);
    add(wall,op.center,-half+.042,half-.042,op.sill+.044,op.top-.048,0,true);
    add(wall,op.center,-half,half,op.sill,op.sill+.044,wall.thickness+.05);
    add(wall,op.center,-half,half,op.top-.048,op.top,.08);
    add(wall,op.center,-half,-half+.042,op.sill,op.top,.08);
    add(wall,op.center,half-.042,half,op.sill,op.top,.08);
    add(wall,op.center,-half,half,bar-.011,bar+.011,.046);
    for (let i = 1; i < sections; i++) {
      const mid = (i/sections - .5) * (op.width-.042);
      add(wall,op.center,mid-.021,mid+.021,op.sill,op.top,.08);
    }
  }

  return { panes, solids };
}

export function solarMask(house: HouseData) {
  const { panes, solids } = solarGeometry(house);
  // Project each window, then subtract the union of opaque box silhouettes.
  // A box silhouette is its bottom, its top and the four swept edges.
  return (sun: ReturnType<typeof solarPosition>, paint: (polygon: Quad, shadow: boolean) => void) => {
    if (sun.y <= .005) return;
    const dx = -sun.x / sun.y, dz = -sun.z / sun.y;
    function project({corners,bottom,top,normal}: Patch) {
      if (normal && normal[0]*sun.x + normal[1]*sun.z <= 0) return;
      const shift = (h: number) => corners.map(([x,z]): Point2D => [x+h*dx, z+h*dz]);
      const base = shift(bottom), cap = shift(top);
      if (normal) { paint([base[0],base[1],cap[1],cap[0]],false); return; }
      paint(base,true);
      paint(cap,true);
      for (let i=0; i<4; i++) {
        const j=(i+1)%4;
        paint([base[i],base[j],cap[j],cap[i]],true);
      }
    }
    panes.forEach(project);
    solids.forEach(project);
  };
}
