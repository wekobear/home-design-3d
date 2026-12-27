import defaults from '../data/smartHomeDefaults.json';
import { cats, center, lightIds, rooms, cameras, type CatId, type Channel, type Climate, type Command,
  type HomeState, type Light, type LightId, type Place, type Point, type Room, type Scene, type Source } from './types';

import house from '../data/house.json';
import type { HouseData } from '../types/house';
import { wallPieces } from '../scene/walls';
import { footprint, nearestWall } from '../scene/furnitureStaging';

export const ROBOT_RADIUS = .226;
const clearance = ROBOT_RADIUS + .02;
const dock = defaults.vacuum.dock as Point;
const hub: Point = [.68, -1.65];
const hall: Point[] = [[.59, -3.96], [-.32, -3.96]];
const bedroom: Point[] = [...hall, [-.32, -5.45], [.4, -5.52]];
const terrace: Point[] = [[-1.61, -1.21], [-2.16, -1.97]];

// Each branch goes from the central junction through a doorway and back along
// the same approach. Keep the enclosed second bathroom out of the dry route.
const paths: Partial<Record<Room, { via: Point[]; sweep: Point[] }>> = {
  living: { via: [], sweep: [[2.63,-1.28],[2.63,-3.55],[2.05,-3.55],[2.05,-1.3],[1.52,-1.3],[1.52,-3.6],[.72,-3.6]] },
  entry: { via: [[.3,-.41]], sweep: [[.3,.18],[-1.32,.18],[-1.32,-.35]] },
  kitchen: { via: [[-.4,-.72],[-1.64,-.44]], sweep: [[-4.35,-.36],[-4.35,.04],[-2.32,.04]] },
  balcony_living: { via: terrace, sweep: [[-5.88,-2.23],[-5.88,-1.67],[-2.75,-1.67]] },
  study: { via: [[.48,-.34],[1.9,-.23]], sweep: [[3.98,-.2],[3.98,1.53],[3.33,1.53],[3.33,.38],[2.59,.38],[2.59,1.51]] },
  bedroom_b: { via: [...hall,[-3.55,-3.92]], sweep: [[-6,-3.92],[-6,-6.07],[-5.12,-6.07],[-5.12,-4.45],[-4.21,-4.45],[-4.21,-6.08]] },
  master_bedroom: { via: bedroom, sweep: [[3.9,-5.55],[3.9,-7.17],[3.9,-5.55],[1.14,-5.55],[1.14,-7.46],[1.14,-5.55]] },
  bath_main: { via: bedroom, sweep: [[.26,-6.64],[-.83,-6.91],[-.83,-6.41],[.24,-6.4]] }
};
export const dryRooms = Object.keys(paths) as Room[];
const floor = house as unknown as HouseData;
const barriers = wallPieces(floor.walls,floor.openings).filter(p => p.y0 <= .01)
  .map(({ wall, ux, uz, mid, angle, s0, s1 }) => footprint({
    x: wall.points[0][0] + mid * ux, z: wall.points[0][1] + mid * uz,
    w: s1 - s0, d: wall.thickness, rotY: -angle * 180 / Math.PI,
  }));

// Test the entire centre line, including the rounded ends of a swept disk.
// A sub-millimetre strip avoids a degenerate zero-width separating axis.
export function routeClearance([x,z]: Point, [u,v]: Point) {
  return nearestWall({ x: (x+u)/2, z: (z+v)/2, w: Math.max(.00001,Math.hypot(u-x,v-z)),
    d: .00001, rotY: Math.atan2(z-v,u-x) * 180 / Math.PI }, barriers).distance;
}

export function route(room?: Room) {
  const points = [dock, hub];
  for (const key of room ? [room] : dryRooms) {
    const branch = paths[key];
    if (!branch) continue;
    const { via, sweep } = branch;
    const outbound = [hub, ...via, ...sweep];
    // A changed floor plan may invalidate a predefined sweep. Never send the
    // robot down a blocked branch, even if its centre alone would fit.
    if (outbound.some((p,i) => i && routeClearance(outbound[i-1],p) < clearance)) continue;
    points.push(...via, ...sweep);
    // Rejoin the doorway only when the turn is clear. Otherwise retrace
    // verified sweep segments until there is a safe line to the doorway.
    const door = via.at(-1) ?? hub;
    for (let i = sweep.length - 1; i > 0 && routeClearance(sweep[i],door) < clearance; i--) {
      points.push(sweep[i-1]);
    }
    points.push(...[...via].reverse(), hub);
  }
  return points;
}

export function emptyHome(source: Source): HomeState {
  return { source, status: 'pending', detail: '连接中', error: '', lights: {}, climate: {}, fridge: {},
    vacuum: { trail: [] }, cameras: {}, presence: {}, cats: { orange: { dwell: {} }, black: { dwell: {} } }, walking: false };
}

export function preset(scene: Scene, id: LightId): Light {
  const [,room,channel] = id.split('.');
  const level = scene === '回家' ? (channel === 'main' && ['living','entry','kitchen','study'].includes(room) ? 82 : 0)
    : scene === '观影' ? (id === 'light.living.strip' ? 34 : id === 'light.living.mood' ? 20 : 0)
    : scene === '晚安' && ['light.master_bedroom.mood','light.entry.strip'].includes(id) ? 12 : 0;
  return level ? { on: true, brightness: level, kelvin: scene === '回家' ? 4100 : 2700 } : { on: false };
}

export function localMidnight(now: number) {
  const d = new Date(now);
  return d.setHours(0,0,0,0);
}

// Milliseconds are credited only while the source is available. A repeated
// sample of the same location must never reset the visit's duration.
export function accrue(state: HomeState, from: number, now: number) {
  const start = localMidnight(now);
  for (const id of cats) {
    const cat = state.cats[id];
    if (from < start) cat.dwell = {};
    if (cat.room && (state.status === 'live' || state.status === 'demo')) {
      cat.dwell[cat.room] = (cat.dwell[cat.room] ?? 0) + Math.max(0, now - Math.max(start, from));
    }
  }
}

function advance(point: Point, queue: Point[], distance: number, reached?: (p: Point) => void): Point {
  while (queue.length && distance > 0) {
    const [x,z] = point;
    const [dx,dz] = [queue[0][0] - x, queue[0][1] - z];
    const length = Math.hypot(dx,dz);
    if (distance < length) return [x + dx * distance / length, z + dz * distance / length];
    point = queue.shift()!;
    reached?.(point);
    distance -= length;
  }
  return point;
}

const stops: Partial<Record<Place, Point[]>> = {
  living: [[2.16,-2.22]], master_bedroom: [...bedroom,[1.12,-6.64]],
  balcony_living: [...terrace,[-3.94,-1.99]], tower: [...terrace,center('tower')]
};
const stop = (place: Place) => stops[place]!.at(-1)!;

export class Demo {
  private path: Point[] = [];
  private homeward: Point[] = [];
  private seconds = 0;
  private trips = {
    orange: { index: 0, wait: 3, path: [] as Point[] },
    black: { index: 0, wait: 8, path: [] as Point[] }
  };

  constructor(private state: HomeState, now: number) {
    state.status = 'demo';
    state.detail = defaults.source;
    state.walking = true;
    for (const id of lightIds) {
      const [,room,channel] = id.split('.');
      const level = defaults.rooms[room as Room][channel as Channel];
      state.lights[id] = { on: level > 0, brightness: level || 70, kelvin: channel === 'main' ? 4000 : 2900 };
    }
    for (const room of rooms) state.presence[room] = defaults.rooms[room].occupied;
    for (const id of cameras) state.cameras[id] = defaults.cameras[id].online;
    state.climate = { ...defaults.climate } as Climate;
    state.fridge = { ...defaults.fridge, mode: 'normal' };
    state.vacuum = { point: dock, status: 'docked', battery: defaults.vacuum.battery, area: 0, trail: [] };
    for (const id of cats) {
      const room = defaults.cats[id].route[0] as Place;
      state.cats[id] = { room, point: stop(room), lastSeen: now, dwell: {} };
    }
  }

  command(cmd: Command) {
    const s = this.state;
    switch (cmd.type) {
      case 'light': Object.assign(s.lights[cmd.id]!, cmd.patch); break;
      case 'scene': for (const id of lightIds) Object.assign(s.lights[id]!, preset(cmd.scene, id)); break;
      case 'climate': Object.assign(s.climate, cmd.patch); break;
      case 'fridge': Object.assign(s.fridge, cmd.patch); break;
      case 'walk': s.walking = !s.walking; break;
      case 'vacuum': {
        const v = s.vacuum;
        if (cmd.action === 'pause') {
          if (v.status === 'cleaning') v.status = 'paused';
        } else if (cmd.action === 'return_to_base') {
          if (v.status !== 'returning' && v.status !== 'docked') {
            this.path = [...this.homeward].reverse();
            v.status = 'returning';
          }
        } else if (v.status === 'paused' && !cmd.room) v.status = 'cleaning';
        else if (v.status === 'docked' && v.battery! >= 15 && (!cmd.room || paths[cmd.room])) {
          this.path = route(cmd.room).slice(1);
          this.homeward = [dock];
          Object.assign(v, { status: 'cleaning', area: 0, trail: [dock] });
        }
        break;
      }
    }
  }

  tick(delta: number, now: number) {
    const s = this.state, v = s.vacuum;
    const previous = this.seconds;
    this.seconds += delta;
    if (v.status === 'cleaning' || v.status === 'returning') {
      const cleaning = v.status === 'cleaning';
      v.point = advance(v.point!, this.path, delta * (cleaning ? .64 : 1), p => {
        if (!cleaning) return;
        v.trail.push(p);
        // At a junction the return route can skip completed rooms.
        if (p === hub) this.homeward = [dock];
        this.homeward.push(p);
      });
      if (cleaning) {
        v.area! += delta * .19;
        v.battery! = Math.max(0, v.battery! - delta * .21);
        if (!this.path.length || v.battery! < 12) this.command({ type: 'vacuum', action: 'return_to_base' });
      } else if (!this.path.length) v.status = 'docked';
    } else if (v.status === 'docked') v.battery! = Math.min(100, v.battery! + delta * .18);
    if (Math.floor(previous / 4) !== Math.floor(this.seconds / 4)) {
      const ac = s.climate;
      const desired = ac.on && ac.mode !== 'dry' ? ac.target! : 27;
      ac.current! += (desired - ac.current!) * .12;
      ac.humidity = Math.round((ac.on && ac.mode === 'dry' ? 48 : 56) + 3 * Math.sin(this.seconds / 24));
      const person = ['living','entry','kitchen','balcony_living','living','master_bedroom'][Math.floor(this.seconds / 18) % 6];
      for (const room of rooms) s.presence[room] = room === person || room === 'study';
    }
    if (s.walking) for (const id of cats) this.walk(id, delta, now);
  }

  private walk(id: CatId, delta: number, now: number) {
    const cat = this.state.cats[id], trip = this.trips[id];
    if ((trip.wait -= delta) > 0) return;
    const itinerary = defaults.cats[id].route as Place[];
    if (!trip.path.length) {
      const from = stops[itinerary[trip.index]]!;
      trip.index = (trip.index + 1) % itinerary.length;
      const to = stops[itinerary[trip.index]]!;
      trip.path = from[0] === to[0] ? [to.at(-1)!] : [...from.slice(0,-1).reverse(),hub,...to];
    }
    const [x,z] = cat.point = advance(cat.point!, trip.path, delta * (.88 + .23 * Math.sin(this.seconds * 1.8)));
    const room = !trip.path.length ? itinerary[trip.index] : x < -1.91 ? 'balcony_living' : z < -4.5 ? 'master_bedroom' : 'living';
    if (cat.room !== room || !trip.path.length) cat.lastSeen = now;
    cat.room = room;
    if (!trip.path.length) trip.wait = id === 'orange' ? 7 : 11;
  }
}
