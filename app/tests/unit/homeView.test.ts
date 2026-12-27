import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createHomeView } from '../../src/scene/homeView';
import { createTransparency } from '../../src/scene/mepXrayLayer';

function apartment() {
  const scene = new THREE.Scene();
  const daylight = new THREE.DirectionalLight(0xfff2df, 2.05);
  const walls = new THREE.Group(), windows = new THREE.Group(), floors = new THREE.Group();
  const surface = () => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  const wall = surface(), floor = surface(), frame = surface();
  const pane = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial({
    transparent: true, opacity: .3, depthWrite: false, side: THREE.DoubleSide,
  }));
  walls.add(wall);
  windows.add(new THREE.Group().add(frame, pane));
  floors.add(floor);
  scene.add(daylight, walls, floors, windows);
  const setLighting = createHomeView(scene, walls, floors, windows);
  const fade = createTransparency([[walls, .26], [windows, .28], [floors, .38]]);
  return { setLighting, fade, scene, daylight, wall, floor, frame, pane };
}

test('米家夜景切换完整墙体时复用四盏定点灯，退出后原样恢复日光和窗框玻璃', () => {
  const { setLighting, scene, daylight, wall, frame, pane } = apartment();
  const original = { wall: wall.material, frame: frame.material, pane: pane.material };
  const lights = () => {
    const visible: THREE.PointLight[] = [];
    scene.traverseVisible(obj => { if (obj instanceof THREE.PointLight) visible.push(obj); });
    return visible;
  };
  assert.equal(lights().length, 0);
  setLighting('tour', false);
  const lamps = lights();
  assert.equal(lamps.length, 4);
  assert.ok(lamps.every(lamp => lamp.intensity > 0));
  assert.equal(daylight.visible, false);
  assert.equal(frame.material, original.frame);
  assert.ok(pane.material instanceof THREE.ShaderMaterial);
  assert.equal(pane.material.side, THREE.DoubleSide);
  assert.equal(pane.material.forceSinglePass, true);
  assert.equal(wall.material.transparent, true);
  setLighting('tour', true);
  assert.deepEqual(lights(), lamps);
  assert.equal(wall.material.transparent, false);
  assert.equal(wall.material.depthWrite, true);
  setLighting(null, true);
  assert.equal(lights().length, 0);
  assert.equal(daylight.visible, true);
  assert.equal(daylight.intensity, 2.05);
  assert.equal(wall.material, original.wall);
  assert.equal(pane.material, original.pane);
});

test('智能模式保留夜景玻璃和真实窗框，关闭漫游的固定光池且不干涉设备灯', () => {
  const { setLighting, scene, daylight, wall, pane, frame } = apartment();
  const device = new THREE.PointLight(0xffeecc, 4);
  scene.add(new THREE.Group().add(device));
  const trim = frame.material;
  setLighting('tour', false);
  const glass = wall.material, curtain = pane.material;
  assert.ok(glass instanceof THREE.ShaderMaterial);
  assert.equal(glass.uniforms.tourLighting.value, true);
  setLighting('smart', false);
  assert.equal(wall.material, glass);
  assert.equal(pane.material, curtain);
  assert.equal(frame.material, trim);
  assert.equal(glass.uniforms.tourLighting.value, false);
  assert.equal(daylight.visible, true);
  const lamps: THREE.PointLight[] = [];
  scene.traverseVisible(obj => { if (obj instanceof THREE.PointLight) lamps.push(obj); });
  assert.deepEqual(lamps, [device]);
  assert.equal(device.intensity, 4);
  setLighting('tour', false);
  assert.equal(glass.uniforms.tourLighting.value, true);
});

test('夜景与 X 光交替时释放墙面透明度，地面保留原贴图与着色开关', () => {
  const { setLighting, fade, wall, pane, floor } = apartment();
  const map = new THREE.Texture();
  floor.material.map = map;
  const shader = { ...THREE.ShaderLib.basic, uniforms: { ...THREE.ShaderLib.basic.uniforms } };
  floor.material.onBeforeCompile(shader as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
  for (const progress of [.5, 1]) {
    setLighting('tour', false);
    assert.equal(shader.uniforms.homeView.value, true);
    setLighting('smart', false);
    assert.equal(shader.uniforms.homeView.value, false);
    setLighting(null, false);
    assert.equal(shader.uniforms.homeView.value, false);
    fade(progress);
    assert.ok(wall.material.opacity < 1 && floor.material.opacity < 1 && pane.material.opacity < .3);
    fade(0);
    assert.equal(wall.material.transparent, false);
    assert.equal(wall.material.depthWrite, true);
    assert.equal(floor.material.opacity, 1);
    assert.equal(floor.material.map, map);
    assert.equal(pane.material.opacity, .3);
  }
});

test('软装保留暖光与窗帘，切换到蓝图时释放夜景材质，退出后漫游亮度不变', () => {
  const { setLighting, scene, daylight, wall, pane, floor } = apartment();
  const originalWall = wall.material, originalPane = pane.material;
  const lamps: THREE.PointLight[] = [];
  scene.traverse(o => { if (o instanceof THREE.PointLight) lamps.push(o); });
  const power = () => lamps.map(l => l.intensity);
  const normal = power();
  const shader = { ...THREE.ShaderLib.basic, uniforms: { ...THREE.ShaderLib.basic.uniforms } };
  floor.material.onBeforeCompile(shader as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
  const grid = scene.getObjectByName('PlanGrid')!;
  setLighting('tour', false);
  const glass = wall.material, curtain = pane.material;
  setLighting('staging', false);
  assert.equal(daylight.visible, false);
  assert.equal(wall.material, glass);
  assert.equal(pane.material, curtain);
  assert.equal(shader.uniforms.staging.value, true);
  assert.ok(power().every((value, i) => value > 0 && value < normal[i]));
  assert.equal(grid.visible, false);
  setLighting('blueprint', false);
  assert.ok(grid.visible && shader.uniforms.blueprint.value);
  assert.equal(shader.uniforms.homeView.value, false);
  assert.equal(pane.material, originalPane);
  assert.notEqual(wall.material, glass);
  assert.notEqual(wall.material, originalWall);
  setLighting('tour', false);
  assert.deepEqual(power(), normal);
  assert.equal(grid.visible, false);
  assert.equal(shader.uniforms.blueprint.value, false);
  assert.equal(shader.uniforms.staging.value, false);
  setLighting(null, false);
  assert.equal(wall.material, originalWall);
  assert.equal(pane.material, originalPane);
});
