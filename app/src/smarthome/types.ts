import defaults from '../data/smartHomeDefaults.json';
import { DISPLAY_NAMES } from '../ui/navbar';
import type { Point2D } from '../types/house';

export type Point = Point2D;
export type Room = keyof typeof defaults.rooms;
export type Place = Room | 'tower';
export type CatId = keyof typeof defaults.cats;
export type CameraId = keyof typeof defaults.cameras;
export const rooms = Object.keys(defaults.rooms) as Room[];
export const cameras = Object.keys(defaults.cameras) as CameraId[];
export const cats = Object.keys(defaults.cats) as CatId[];
export const roomName = (place: Place) => place === 'tower' ? '猫爬架' : DISPLAY_NAMES[place];
export const center = (place: Place) => (place === 'tower' ? defaults.tower : defaults.rooms[place].center) as Point;
export const channels = { main: '主灯', strip: '灯带', mood: '氛围灯' };
export type Channel = keyof typeof channels;
export type LightId = `light.${Room}.${Channel}`;
export const lightIds = rooms.flatMap(room => Object.keys(channels).map(key => `light.${room}.${key}` as LightId));
export interface Light { on: boolean; brightness?: number; kelvin?: number }
export const climateModes = { cool: '制冷', heat: '制热', dry: '除湿' };
export const fridgeModes = { normal: '标准', fast: '速冷', eco: '节能' };
export interface Climate { on: boolean; mode: keyof typeof climateModes; target: number; current: number; humidity: number }
export interface Fridge { fresh: number; frozen: number; mode: keyof typeof fridgeModes; door: boolean }
export const vacuumStates = {
  docked: '充电座', cleaning: '清扫中', paused: '已暂停', returning: '回充中', idle: '待机', error: '异常'
};
export interface Vacuum {
  status?: keyof typeof vacuumStates;
  battery?: number;
  area?: number;
  point?: Point;
  trail: Point[];
}
export interface Cat {
  room?: Place;
  point?: Point;
  lastSeen?: number;
  dwell: Partial<Record<Place, number>>;
}
export type Source = 'demo' | 'ha' | 'json' | 'webhook';
export interface Settings {
  source: Source;
  haUrl: string;
  token: string;
  jsonUrl: string;
  entities: Record<string, string>;
  names: Record<CatId, string>;
  streams: Partial<Record<CameraId, string>>;
}
export interface HomeState {
  source: Source;
  lastReadAt?: number;
  status: 'demo' | 'pending' | 'live' | 'error';
  detail: string;
  error: string;
  lights: Partial<Record<LightId, Light>>;
  climate: Partial<Climate>;
  fridge: Partial<Fridge>;
  vacuum: Vacuum;
  cameras: Partial<Record<CameraId, boolean>>;
  presence: Partial<Record<Room, boolean>>;
  cats: Record<CatId, Cat>;
  walking: boolean;
}
export const scenes = ['回家', '观影', '晚安', '全关'] as const;
export type Scene = typeof scenes[number];
export type Command =
  | { type: 'light'; id: LightId; patch: Partial<Light> }
  | { type: 'scene'; scene: Scene }
  | { type: 'climate'; patch: Partial<Pick<Climate, 'on' | 'mode' | 'target'>> }
  | { type: 'fridge'; patch: Partial<Fridge> }
  | { type: 'vacuum'; action: 'start' | 'pause' | 'return_to_base'; room?: Room }
  | { type: 'walk' };
export interface HAEntity {
  entity_id: string;
  state: string;
  attributes?: Record<string, unknown>;
  last_changed?: string;
}
export type Snapshot = Partial<Record<LightId, Light> &
  Record<`presence.${Room}` | `camera.${CameraId}`, boolean> &
  Record<`cat.${CatId}`, { room: Place; lastSeen?: number }> & {
    climate: Partial<Climate>; fridge: Partial<Fridge>; vacuum: Partial<Omit<Vacuum, 'trail'>>;
  }>;
export interface SettingsCommit {
  signal: AbortSignal;
  save: () => boolean;
}
export interface SmartHomeAdapter {
  readonly state: HomeState;
  readonly settings: Settings;
  connect(settings: Settings, commit?: SettingsCommit): Promise<void>;
  command(cmd: Command): Promise<void>;
  inject(data: unknown): boolean;
  tick(now: number): void;
  dispose(): void;
}
export type Tab = 'lights' | 'appliances' | 'robot' | 'security' | 'cats';
export interface View {
  tab: Tab;
  room: Room;
  channel: Channel;
  fov: Set<CameraId>;
}
