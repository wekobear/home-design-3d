import assert from 'node:assert/strict';
import { test } from 'node:test';
import fc from 'fast-check';
import * as THREE from 'three';
import house from '../../src/data/house.json';
import type { HouseData } from '../../src/types/house';
import { buildWalls } from '../../src/scene/walls';
import { buildOpenings } from '../../src/scene/openings';
import { createCutaway } from '../../src/scene/presentation';

test('旋转和切换剖视、平面后，完整墙体和每扇窗仍在原位', () => {
  const data = house as unknown as HouseData;
  const walls = buildWalls(data.walls, data.openings);
  const windows = buildOpenings(data.openings, data.walls);
  const parts = [...walls.children, ...windows.children];
  const original = parts.map(mesh => ({ position: mesh.position.clone(), scale: mesh.scale.clone() }));
  const cut = createCutaway(walls, windows);
  const camera = new THREE.PerspectiveCamera();
  const target = new THREE.Vector3();
  fc.assert(fc.property(fc.array(fc.tuple(fc.integer({ min: 0, max: 359 }), fc.boolean()), { minLength: 2, maxLength: 16 }), steps => {
    for (const [heading, top] of steps) {
      const angle = THREE.MathUtils.degToRad(heading);
      camera.position.set(Math.sin(angle), 2, Math.cos(angle));
      cut(camera, target, false, top);
      for (const mesh of parts) if (mesh.visible) {
        assert.ok(mesh.scale.y > 0 && mesh.scale.y <= 1);
      }
    }
    cut(camera, target, true, false);
    for (const [i, mesh] of parts.entries()) {
      assert.ok(mesh.visible);
      assert.ok(mesh.position.distanceTo(original[i].position) < 1e-8);
      assert.ok(mesh.scale.distanceTo(original[i].scale) < 1e-8);
    }
  }));
});
