import assert from 'node:assert/strict';
import { test } from 'node:test';
import fc from 'fast-check';
import * as THREE from 'three';
import house from '../../src/data/house.json';
import { buildFloors } from '../../src/scene/floors';
import type { RoomData } from '../../src/types/house';

test('走廊的地板覆盖设计位置，整屋各地板在旋转后的世界坐标中仍落在外墙范围内', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const rooms = house.rooms as unknown as RoomData[];
  const group = buildFloors(rooms);
  const corridor = group.getObjectByName('Floor_corridor');
  assert.ok(corridor);
  group.updateMatrixWorld(true);
  for (const mesh of group.children) {
    const bounds = new THREE.Box3().setFromObject(mesh);
    assert.ok(bounds.min.x >= -6.69 && bounds.max.x <= 5.29, mesh.name);
    assert.ok(bounds.min.z >= -8.21 && bounds.max.z <= 2.49, mesh.name);
  }
  fc.assert(fc.property(fc.integer({ min: -1000, max: 1080 }), fc.integer({ min: -6270, max: -4110 }), (x, z) => {
    const ray = new THREE.Raycaster(new THREE.Vector3(x / 1000, 1, z / 1000), new THREE.Vector3(0, -1, 0));
    assert.ok(ray.intersectObject(corridor).length > 0);
  }));
});
