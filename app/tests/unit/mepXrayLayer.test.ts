import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import house from '../../src/data/house.json';
import { createTransparency, heightLabel, lineColor, pickRecord, pipelines } from '../../src/scene/mepXrayLayer';

test('示例覆盖五个图层与全屋房间，每个管段及点位的规格、走向、颜色、坐标均有效', () => {
  const { records, layers } = pipelines;
  assert.match(pipelines.notice, /示例/);
  assert.equal(new Set(records.map(r => r.id)).size, records.length);
  assert.equal(layers.length, 5);
  assert.deepEqual(new Set(records.map(r => r.layer)), new Set(layers.map(l => l.id)));
  assert.deepEqual(new Set(records.map(r => r.roomId)), new Set(house.rooms.map(r => r.id)));
  for (const record of records) {
    assert.match(lineColor(record), /^#[a-f0-9]{6}$/i);
    assert.ok(record.spec && record.name && record.note && record.path.length);
    for (const p of record.path) assert.ok(p.length === 3 && p.every(Number.isFinite));
  }
  const pipe = records.find(r => r.id === 'p01')!;
  assert.equal(heightLabel(pipe), '-6 至 150 cm');
  assert.equal(heightLabel(records.find(r => r.id === 'p05')!), '30 cm');
});

test('顶视图点击管段、端点和空白能区分，隐藏线路不可拾取', () => {
  const camera = new THREE.OrthographicCamera(-8, 8, 6, -6, .1, 80);
  camera.position.set(0, 20, -3);
  camera.up.set(0, 0, -1);
  camera.lookAt(0, 0, -3);
  camera.updateMatrixWorld();
  const pick = (x: number, z: number, hide = '') =>
    pickRecord(pipelines.records.filter(r => r.layer !== hide), camera, (x + 8) * 100, (z + 9) * 100, 1600, 1200, 9);
  assert.equal(pick(4.87, -2.15)?.id, 'p01');
  assert.equal(pick(4.87, -2.15, 'power'), undefined);
  assert.equal(pick(3.13, -4.43)?.id, 'p05');
  assert.equal(pick(7, -8), undefined);
});

test('透视相机下按投影拾取每类管线，镜头缩放后仍命中', () => {
  for (const zoom of [1, 1.25]) {
    const camera = new THREE.PerspectiveCamera(42, 1.6, .1, 100);
    camera.zoom = zoom;
    camera.updateProjectionMatrix();
    camera.position.set(5, 18, 12);
    camera.lookAt(0, 0, -3);
    camera.updateMatrixWorld();
    for (const record of pipelines.records) {
      const p = new THREE.Vector3(...record.path[0]);
      if (record.path.length > 1) p.lerp(new THREE.Vector3(...record.path[1]), .5);
      p.project(camera);
      assert.equal(pickRecord([record], camera, (p.x + 1) * 800, (1 - p.y) * 500, 1600, 1000, 10), record);
    }
  }
});

test('X 光切换中途反向，墙地面共享材料与玻璃透明度、深度写入完整还原', () => {
  const opaque = new THREE.MeshBasicMaterial();
  const glass = new THREE.MeshBasicMaterial({ opacity: .3, transparent: true, depthWrite: false });
  const g = new THREE.Group();
  g.add(new THREE.Mesh(undefined, opaque), new THREE.Mesh(undefined, [opaque, glass]));
  const fade = createTransparency([[g, .2]]);
  fade(.5);
  assert.equal(opaque.opacity, .6);
  assert.equal(opaque.transparent, true);
  assert.equal(opaque.depthWrite, false);
  fade(1);
  assert.ok(Math.abs(opaque.opacity - .2) < 1e-6);
  fade(.6); fade(.8); fade(0);
  assert.deepEqual([opaque.opacity, opaque.transparent, opaque.depthWrite], [1, false, true]);
  assert.deepEqual([glass.opacity, glass.transparent, glass.depthWrite], [.3, true, false]);
});
