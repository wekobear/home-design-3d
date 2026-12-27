import type { HouseData, Point2D } from '../types/house';
import type { FurnitureItem } from '../types/furniture';
import { fitsRoom, roomAt, type wallFootprints } from './furnitureStaging';

// Project the stroke onto a wall. Try both faces (also works for shared partitions)
// and leave the existing solid-wall and room checks in charge of the final fit.
export function drawCabinet(
  house: HouseData,
  solids: ReturnType<typeof wallFootprints>,
  start: Point2D,
  end: Point2D,
  id: string
): FurnitureItem | null {
  const choices = house.walls
    .map((wall) => {
      const [[x, z], [a, b]] = wall.points;
      const length = Math.hypot(a - x, b - z),
        ux = (a - x) / length,
        uz = (b - z) / length;
      const along = ([px, pz]: Point2D) => Math.max(0, Math.min(length, (px - x) * ux + (pz - z) * uz));
      const s = along(start),
        t = along(end);
      const dist = ([px, pz]: Point2D, r: number) => Math.hypot(px - x - ux * r, pz - z - uz * r);
      return {
        wall,
        ux,
        uz,
        x,
        z,
        lo: Math.min(s, t),
        hi: Math.max(s, t),
        error: Math.max(dist(start, s), dist(end, t)),
      };
    })
    .sort((a, b) => a.error - b.error);
  for (const { wall, ux, uz, x, z, lo, hi, error } of choices) {
    if (error > 0.65 || hi - lo < 0.3) continue;
    const side = ((start[1] + end[1]) / 2 - z) * ux - ((start[0] + end[0]) / 2 - x) * uz;
    const gaps = house.openings
      .filter((o) => o.wall === wall.id)
      .map((o) => ({
        center: (o.center[0] - x) * ux + (o.center[1] - z) * uz,
        half: o.width / 2,
      }));
    if (gaps.some((g) => lo < g.center + g.half && hi > g.center - g.half)) continue;
    const d = 0.56,
      h = Math.min(2.4, wall.height - 0.02);
    if (h < 0.6) continue;
    for (const face of side < 0 ? [-1, 1] : [1, -1]) {
      const normal = face * ((wall.thickness + d) / 2 + 0.006);
      const cx = x + (ux * (lo + hi)) / 2 - uz * normal,
        cz = z + (uz * (lo + hi)) / 2 + ux * normal;
      const room = roomAt(house.rooms, cx, cz);
      if (!room) continue;
      const item = {
        id,
        assetId: 'custom_cabinet',
        roomId: room.id,
        x: cx,
        z: cz,
        rotY: ((face < 0 ? 180 : 0) - (Math.atan2(uz, ux) * 180) / Math.PI + 360) % 360,
        w: Math.min(5, Math.floor((hi - lo) * 100) / 100),
        d,
        h,
      };
      // Trim at the ends for wall thickness near a corner, never pass through it.
      const full = Math.round(item.w * 100);
      for (let i = full; i >= Math.max(30, full - 55); i--) {
        item.w = i / 100;
        if (fitsRoom(item, room, solids)) return item;
      }
    }
  }
  return null;
}
