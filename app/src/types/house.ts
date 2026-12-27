export type Point2D = [number, number];
export type Point3D = [number, number, number];
export interface HouseMeta { version: number; units: string; origin: string; north: string; bounds: { width: number; depth: number }; }
export interface WallData { id: string; points: [Point2D, Point2D]; thickness: number; height: number; kind: 'exterior' | 'interior'; }
export interface OpeningData { id: string; wall: string; type: 'door' | 'window' | 'opening'; center: Point2D; width: number; sill: number; top: number; }
export interface RoomData { id: string; name: string; boundary: Point2D[]; floor: { material: string }; cameraIso: { pos: Point3D; target: Point3D }; }
export interface HouseData { meta: HouseMeta; walls: WallData[]; openings: OpeningData[]; rooms: RoomData[]; items: unknown[]; }
