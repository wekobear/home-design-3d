import type { RoomData } from '../types/house';
import type { FurnitureItem } from '../types/furniture';
import { fitsRoom, footprint, overlap, type wallFootprints } from './furnitureStaging';
import { boundsOf } from '../data/designProject';
import { newItemId } from '../state/editorStore';

// Rigid translation preserves offsets, rotations, custom fronts and actual sizes.
// Consider the whole group before adding any items to the target plan.
export function placeTemplate(
  items: FurnitureItem[],
  room: RoomData,
  walls: ReturnType<typeof wallFootprints>,
  existing: readonly FurnitureItem[]
) {
  if (!items.length) return null;
  const box = boundsOf(items.flatMap((it) => footprint(it).map((p) => [p.x, p.y] as [number, number])));
  const dest = boundsOf(room.boundary);
  if (box.width > dest.width || box.depth > dest.depth) return null;
  const offsets = items.map((it) => ({
    ...it,
    id: newItemId(),
    roomId: room.id,
    x: it.x - box.cx,
    z: it.z - box.cz,
  }));
  const occupied = existing.filter((it) => it.h > 0.025).map(footprint);
  const [cx, , cz] = room.cameraIso.target;
  const candidates = [
    [cx, cz],
    [dest.cx, dest.cz],
  ];
  const dx = (dest.width - box.width) / 2,
    dz = (dest.depth - box.depth) / 2;
  const cols = Math.min(28, Math.ceil(dx * 10)),
    rows = Math.min(28, Math.ceil(dz * 10));
  for (let i = -cols; i <= cols; i++)
    for (let j = -rows; j <= rows; j++)
      candidates.push([dest.cx + (dx * i) / (cols + 1), dest.cz + (dz * j) / (rows + 1)]);
  const distance = ([x, z]: number[]) => Math.hypot(x - cx, z - cz);
  candidates.sort((a, b) => distance(a) - distance(b));
  for (const [x, z] of candidates) {
    const group = offsets.map((it) => ({ ...it, x: it.x + x, z: it.z + z }));
    if (
      group.every((it) => {
        const corners = footprint(it);
        return (it.h <= 0.025 || !occupied.some((other) => overlap(other, corners))) && fitsRoom(it, room, walls);
      })
    )
      return group;
  }
  return null;
}
