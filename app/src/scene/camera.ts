import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { HouseMeta } from '../types/house';

export type ViewMode = 'iso' | 'top';
export interface CameraRig {
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  controls: OrbitControls;
  mode: ViewMode;
  updateAspect: (width: number, height: number) => void;
}

const ISO_VFOV_DEG = 42;

/** Fit the actual footprint and wall tops into the central 92% of the canvas. */
export function frameFootprint(points: THREE.Vector3[], position: THREE.Vector3, target: THREE.Vector3, aspect: number) {
  const back = position.clone().sub(target).normalize();
  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), back).normalize();
  const up = new THREE.Vector3().crossVectors(back, right);
  const tanY = Math.tan(THREE.MathUtils.degToRad(ISO_VFOV_DEG / 2)) * 0.92;
  // Each point needs |projected offset| <= (distance - depth) * tanHalfFov.
  // The two limiting edges determine both the fit distance and the centered target.
  function bounds(axis: THREE.Vector3, tangent: number) {
    let low = Infinity, high = -Infinity;
    for (const point of points) {
      const offset = point.dot(axis) - target.dot(axis);
      const depth = (point.dot(back) - target.dot(back)) * tangent;
      low = Math.min(low, offset - depth);
      high = Math.max(high, offset + depth);
    }
    return { center: (high + low) / 2, distance: (high - low) / (2 * tangent) };
  }
  const x = bounds(right, tanY * aspect), y = bounds(up, tanY);
  const center = target.clone().addScaledVector(right, x.center).addScaledVector(up, y.center);
  const distance = Math.max(x.distance, y.distance, 3);
  return { pos: center.clone().addScaledVector(back, distance), target: center };
}

function topFrustum(meta: HouseMeta, aspect: number) {
  const viewW = meta.bounds.width * 1.1, viewH = meta.bounds.depth * 1.1;
  const fw = aspect >= viewW / viewH ? viewH * aspect : viewW;
  const fh = aspect >= viewW / viewH ? viewH : viewW / aspect;
  return { left: -fw / 2, right: fw / 2, top: fh / 2, bottom: -fh / 2 };
}

export function createCameraRig(mode: ViewMode, domElement: HTMLElement, meta: HouseMeta): CameraRig {
  const aspect = domElement.clientWidth / domElement.clientHeight;
  const cx = 5.28 - meta.bounds.width / 2;
  const cz = 2.475 - meta.bounds.depth / 2;
  let camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  let controls: OrbitControls;

  if (mode === 'top') {
    const f = topFrustum(meta, aspect);
    camera = new THREE.OrthographicCamera(f.left, f.right, f.top, f.bottom, 0.1, 100);
    camera.position.set(cx, 25, cz);
    camera.up.set(0, 0, -1);
    camera.lookAt(cx, 0, cz);
    controls = new OrbitControls(camera, domElement);
    controls.enableRotate = false;
    controls.touches.ONE = THREE.TOUCH.PAN;
    controls.minZoom = 0.5;
    controls.maxZoom = 10;
  } else {
    camera = new THREE.PerspectiveCamera(ISO_VFOV_DEG, aspect, 0.1, 160);
    camera.position.set(cx + 11, 13, cz + 11);
    camera.lookAt(cx, 0, cz);
    controls = new OrbitControls(camera, domElement);
    Object.assign(controls, { enableDamping: true, dampingFactor: 0.05, maxPolarAngle: Math.PI / 2 - 0.05, minDistance: 3, maxDistance: 80 });
  }
  controls.target.set(cx, 0, cz);
  controls.update();

  return {
    camera, controls, mode,
    updateAspect: (w, h) => {
      const a = w / h;
      if (camera instanceof THREE.PerspectiveCamera) camera.aspect = a;
      else Object.assign(camera, topFrustum(meta, a));
      camera.updateProjectionMatrix();
    }
  };
}

// Interpolate framing and orientation, not projection matrices. Narrow the
// perspective frustum near the plan endpoint while preserving metres per pixel
// at the target plane. The real orthographic rig takes over at rest.
export function projectionFlight(from: CameraRig, to: CameraRig, start: number) {
  const camera = new THREE.PerspectiveCamera(42, to.camera instanceof THREE.PerspectiveCamera
    ? to.camera.aspect : (to.camera.right - to.camera.left) / (to.camera.top - to.camera.bottom), .1, 2000);
  const pose = (rig: CameraRig) => {
    const cam = rig.camera;
    const halfHeight = cam instanceof THREE.OrthographicCamera
      ? (cam.top - cam.bottom) / (2 * cam.zoom)
      : cam.position.distanceTo(rig.controls.target) * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    return { quaternion: cam.quaternion.clone(), target: rig.controls.target.clone(), halfHeight,
      fov: cam instanceof THREE.OrthographicCamera ? 1.5 : cam.fov };
  };
  const a = pose(from), b = pose(to);
  return (now: number) => {
    const t = THREE.MathUtils.smoothstep(now, start, start + 340);
    if (t >= 1) return null;
    camera.fov = THREE.MathUtils.lerp(a.fov, b.fov, t);
    const halfHeight = THREE.MathUtils.lerp(a.halfHeight, b.halfHeight, t);
    const distance = halfHeight / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    camera.quaternion.slerpQuaternions(a.quaternion, b.quaternion, t);
    camera.position.lerpVectors(a.target, b.target, t);
    camera.translateZ(distance);
    camera.updateProjectionMatrix();
    return camera;
  };
}
