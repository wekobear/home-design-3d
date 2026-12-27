import * as THREE from 'three';
import type { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export interface FlyDestination { pos: THREE.Vector3; target: THREE.Vector3; }
export interface FlyHandle { cancel: () => void; }

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** 相机抛物线缓动飞行，飞行期间锁定控制器并驱动按需渲染 */
export function flyTo(
  camera: THREE.Camera,
  controls: OrbitControls,
  dest: FlyDestination,
  opts: { durationMs?: number; bumpHeight?: number; onFrame: () => void; onDone?: () => void }
): FlyHandle {
  const duration = opts.durationMs ?? 1400;
  const bump = opts.bumpHeight ?? 2.2;
  const startPos = camera.position.clone();
  const startTarget = controls.target.clone();
  const startAt = performance.now();
  let cancelled = false;
  let rafId = 0;
  controls.enabled = false;

  const step = (now: number) => {
    if (cancelled) return;
    const k = Math.min(1, (now - startAt) / duration);
    const e = ease(k);
    camera.position.lerpVectors(startPos, dest.pos, e);
    controls.target.lerpVectors(startTarget, dest.target, e);
    camera.position.y += Math.sin(Math.PI * k) * bump;
    camera.lookAt(controls.target);
    controls.update();
    opts.onFrame();
    if (k < 1) rafId = requestAnimationFrame(step);
    else { controls.enabled = true; controls.update(); opts.onDone?.(); }
  };
  rafId = requestAnimationFrame(step);

  return { cancel: () => { cancelled = true; cancelAnimationFrame(rafId); controls.enabled = true; controls.update(); } };
}
