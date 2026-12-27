import type { HouseData, Point2D, RoomData, WallData } from '../types/house';
import type { LayoutPlan } from '../types/furniture';
import { layoutCatalog } from './furnitureCatalog';
import { PLAN_SCHEMA, validatePlan } from './planSchema';
import { wallPieces } from '../scene/walls';
import { fitsRoom, footprint } from '../scene/furnitureStaging';

export const PROJECT_SCHEMA = 'home.project/1';
export interface DesignProject {
  schema: typeof PROJECT_SCHEMA;
  name: string;
  house: HouseData;
  plan: LayoutPlan;
}

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function range(value: unknown, min: number, max: number, field: string): number {
  check(
    typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max,
    field + ' 应在 ' + min + ' 至 ' + max + ' 之间'
  );
  return value;
}
function title(value: unknown) {
  check(typeof value === 'string' && value.trim().length && value.trim().length <= 40, '名称应为 1 至 40 个字符');
  return value.trim();
}
function point(p: unknown): Point2D {
  check(Array.isArray(p) && p.length === 2, '平面坐标应为 [x, z]');
  return [range(p[0], -50, 50, 'X 坐标'), range(p[1], -50, 50, 'Z 坐标')];
}
function uniqueId() {
  const seen = new Set<string>();
  return (id: unknown) => {
    check(
      typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id) && !(id in Object.prototype),
      '请使用字母或数字开头的房间、墙或门窗编号'
    );
    check(!seen.has(id), '编号重复 ' + id);
    seen.add(id);
    return id;
  };
}
export function area(points: Point2D[]) {
  return (
    Math.abs(
      points.reduce((s, [x, z], i) => {
        const [a, b] = points[(i + 1) % points.length];
        return s + x * b - a * z;
      }, 0)
    ) / 2
  );
}
function simplePolygon(points: Point2D[]) {
  const side = ([x, z]: Point2D, [a, b]: Point2D, [c, d]: Point2D) => (a - x) * (d - z) - (b - z) * (c - x);
  for (let i = 0; i < points.length; i++) {
    const a = points[i],
      b = points[(i + 1) % points.length];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.001) return false;
    for (let j = i + 2; j < points.length; j++) {
      if (!i && j === points.length - 1) continue;
      const c = points[j],
        d = points[(j + 1) % points.length];
      if (
        [0, 1].some(
          (k) => Math.max(a[k], b[k]) < Math.min(c[k], d[k]) || Math.max(c[k], d[k]) < Math.min(a[k], b[k])
        )
      )
        continue;
      if (side(a, b, c) * side(a, b, d) <= 0 && side(c, d, a) * side(c, d, b) <= 0) return false;
    }
  }
  return true;
}

export function boundsOf(points: Point2D[]) {
  const xs = points.map((p) => p[0]),
    zs = points.map((p) => p[1]);
  const width = Math.max(...xs) - Math.min(...xs),
    depth = Math.max(...zs) - Math.min(...zs);
  return { width, depth, cx: Math.min(...xs) + width / 2, cz: Math.min(...zs) + depth / 2 };
}

// Only geometry crosses the project boundary. Recompute camera poses and map extents
// rather than depending on a particular apartment's origin or saved viewport.
function readHouse(input: unknown): HouseData {
  const h = input as Partial<HouseData>;
  check(h?.meta?.units === 'meters', '户型长度单位需为 meters');
  check(Array.isArray(h.rooms) && h.rooms.length && h.rooms.length <= 64, '户型应含 1 至 64 个房间');
  check(Array.isArray(h.walls) && h.walls.length && h.walls.length <= 512, '户型应含 1 至 512 面墙');
  check(Array.isArray(h.openings ?? []) && (h.openings?.length ?? 0) <= 512, '门窗数据无效');
  const roomId = uniqueId(),
    wallId = uniqueId(),
    openingId = uniqueId();
  const rooms: RoomData[] = h.rooms.map((r) => {
    const id = roomId(r?.id),
      name = title(r.name);
    check(
      Array.isArray(r.boundary) && r.boundary.length >= 3 && r.boundary.length <= 128,
      name + ' 的轮廓点数量无效'
    );
    const boundary = r.boundary.map(point);
    check(area(boundary) > 0.1 && simplePolygon(boundary), name + ' 的轮廓重叠或面积过小');
    const { cx, cz } = boundsOf(boundary);
    const material = r.floor?.material ?? 'herringbone_wood';
    check(['tile_cream', 'herringbone_wood'].includes(material), name + ' 的地面材质不支持');
    return {
      id,
      name,
      boundary,
      floor: { material },
      cameraIso: { pos: [cx - 4, 6, cz + 4], target: [cx, 0, cz] },
    };
  });
  const walls: WallData[] = h.walls.map((w) => {
    const id = wallId(w?.id);
    check(w.kind === 'interior' || w.kind === 'exterior', id + ' 缺少有效墙体类型');
    check(Array.isArray(w.points) && w.points.length === 2, id + ' 需要两个端点');
    const a = point(w.points[0]),
      b = point(w.points[1]);
    check(Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.01, id + ' 的墙长过短');
    return {
      id,
      kind: w.kind,
      points: [a, b],
      height: range(w.height, 0.1, 8, '墙高'),
      thickness: range(w.thickness, 0.01, 1, '墙厚'),
    };
  });
  const openings = (h.openings ?? []).map((o) => {
    const id = openingId(o?.id),
      wall = walls.find((w) => w.id === o.wall);
    check(wall && ['door', 'opening', 'window'].includes(o.type), id + ' 的所属墙或洞口类型无效');
    const center = point(o.center),
      [[x, z], [a, b]] = wall.points;
    const length = Math.hypot(a - x, b - z),
      width = range(o.width, 0.05, length + 0.001, '洞口宽度');
    const dx = center[0] - x,
      dz = center[1] - z,
      s = (dx * (a - x) + dz * (b - z)) / length;
    check(
      Math.abs(dx * (b - z) - dz * (a - x)) / length < 0.01 &&
        s >= width / 2 - 0.001 &&
        s <= length - width / 2 + 0.001,
      id + ' 不在所属墙段内'
    );
    const sill = range(o.sill, 0, wall.height, '窗台高度'),
      top = range(o.top, sill + 0.05, wall.height, '洞口顶高');
    return { id, wall: wall.id, center, type: o.type, width, sill, top };
  });
  const { width, depth } = boundsOf([...rooms.flatMap((r) => r.boundary), ...walls.flatMap((w) => w.points)]);
  check(Math.max(width, depth) <= 40, '单个户型的宽和深需在 40 米以内');
  return {
    meta: { version: 1, units: 'meters', origin: 'local', north: '-Z', bounds: { width, depth } },
    rooms,
    walls,
    openings,
    items: [],
  };
}

export function readProject(input: unknown): DesignProject {
  const raw = input as Partial<DesignProject>;
  const standalone = raw?.schema === undefined && !!(input as HouseData)?.rooms;
  check(standalone || raw?.schema === PROJECT_SCHEMA, '请选择项目文件或户型 JSON。单独的软装方案请在方案页导入');
  const house = readHouse(standalone ? input : raw.house);
  const map = new Map(house.rooms.map((r) => [r.id, r]));
  const solids = wallPieces(house.walls, house.openings)
    .filter((p) => p.y0 <= 0.01)
    .map((p) => {
      const [x, z] = p.wall.points[0];
      return footprint({
        x: x + p.mid * p.ux,
        z: z + p.mid * p.uz,
        w: p.s1 - p.s0,
        d: p.wall.thickness,
        rotY: (-p.angle * 180) / Math.PI,
      });
    });
  const plan = validatePlan(
    standalone ? { schema: PLAN_SCHEMA, name: '空白方案', items: [] } : raw.plan,
    layoutCatalog,
    new Set(map.keys()),
    (it) => fitsRoom(it, map.get(it.roomId)!, solids)
  );
  if (!plan.ok) throw new Error(plan.errors[0]);
  return { schema: PROJECT_SCHEMA, name: title(standalone ? '导入户型' : raw.name), house, plan: plan.plan };
}

// Dimensions are clear inside dimensions. Adjacent rooms share a single partition.
export function makeProject(
  name: string,
  width: number,
  depth: number,
  height: number,
  rooms: { name: string; width: number; material: string }[]
): DesignProject {
  range(width, 2, 30, '总净宽');
  range(depth, 2, 30, '进深');
  range(height, 2.2, 6, '层高');
  const walls: WallData[] = [],
    openings: HouseData['openings'] = [];
  const left = -width / 2,
    top = -depth / 2,
    right = width / 2,
    bottom = depth / 2;
  const wall = (id: string, a: Point2D, b: Point2D, inside = false) =>
    walls.push({
      id,
      points: [a, b],
      thickness: inside ? 0.12 : 0.2,
      height,
      kind: inside ? 'interior' : 'exterior',
    });
  wall('north', [left - 0.2, top - 0.1], [right + 0.2, top - 0.1]);
  wall('south', [left - 0.2, bottom + 0.1], [right + 0.2, bottom + 0.1]);
  wall('west', [left - 0.1, top], [left - 0.1, bottom]);
  wall('east', [right + 0.1, top], [right + 0.1, bottom]);
  let x = left;
  const zones = rooms.map((room, i) => {
    const end = i === rooms.length - 1 ? right : x + room.width;
    check(end - x >= 1.5 && end <= right, '每个房间至少需要 1.5 米净宽，隔墙另占 12 厘米');
    const mid = (end + x) / 2;
    openings.push({
      id: 'win' + i,
      wall: 'north',
      type: 'window',
      center: [mid, top - 0.1],
      width: Math.min(2.4, (end - x) * 0.6),
      sill: 0.8,
      top: 2.1,
    });
    if (i === 0)
      openings.push({
        id: 'entry',
        wall: 'south',
        type: 'door',
        center: [mid, bottom + 0.1],
        width: 0.9,
        sill: 0,
        top: 2.1,
      });
    else {
      wall('partition' + i, [x - 0.06, top], [x - 0.06, bottom], true);
      openings.push({
        id: 'door' + i,
        wall: 'partition' + i,
        type: 'opening',
        center: [x - 0.06, bottom - 0.8],
        width: 0.9,
        sill: 0,
        top: 2.1,
      });
    }
    const zone = {
      id: 'room' + (i + 1),
      name: room.name,
      boundary: [
        [x, top],
        [end, top],
        [end, bottom],
        [x, bottom],
      ],
      floor: { material: room.material },
    };
    x = end + 0.12;
    return zone;
  });
  return readProject({
    schema: PROJECT_SCHEMA,
    name,
    house: { meta: { units: 'meters' }, walls, rooms: zones, openings },
    plan: { schema: PLAN_SCHEMA, name: '空白方案', items: [] },
  });
}
