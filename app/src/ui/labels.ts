import * as THREE from 'three';
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import type { RoomData } from '../types/house';
import { DISPLAY_NAMES } from './navbar';
import { el } from './dom';
import { polygonCentroid } from '../scene/floors';

export interface LabelLayer {
  labelGroup: THREE.Group;
  render: (scene: THREE.Scene, camera: THREE.Camera) => void;
  setActive: (roomId: string | null) => void;
  setVisible: (visible: boolean) => void;
  resize: (w: number, h: number) => void;
}

type Bounds = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;

export function visibleRoomLabels(
  candidates: { id: string; bounds: Bounds }[], viewport: Bounds, activeRoom: string | null, reserved: Bounds[] = []
): Set<string> {
  // Preserve stable priority while orbiting. The selected room gets first choice.
  const ordered = candidates.slice().sort((a, b) => Number(b.id === activeRoom) - Number(a.id === activeRoom));
  const accepted = reserved.slice();
  const visible = new Set<string>();
  for (const { id, bounds: r } of ordered) {
    if (r.left < viewport.left || r.right > viewport.right || r.top < viewport.top || r.bottom > viewport.bottom) continue;
    if (accepted.some(b => r.left < b.right + 3 && r.right > b.left - 3 && r.top < b.bottom + 3 && r.bottom > b.top - 3)) continue;
    accepted.push(r);
    visible.add(id);
  }
  return visible;
}

export function createRoomLabels(rooms: RoomData[], container: HTMLElement, original = true): LabelLayer {
  const renderer = new CSS2DRenderer();
  renderer.setSize(container.clientWidth, container.clientHeight);
  Object.assign(renderer.domElement.style, { position: 'absolute', inset: '0', pointerEvents: 'none', zIndex: '5' });
  container.appendChild(renderer.domElement);

  const labels = new Map<string, HTMLElement>();
  let activeRoom: string | null = null;
  const labelGroup = new THREE.Group();
  labelGroup.name = 'RoomLabels';
  for (const room of rooms) {
    if (!room.boundary || room.boundary.length < 3) continue;
    const [cx, cz] = original && room.id === 'master_bedroom' ? [2.55, -6.15] : polygonCentroid(room.boundary);
    const element = el('div', 'room-label', DISPLAY_NAMES[room.id] ?? room.name);
    element.dataset.targetRoom = room.id;
    const label = new CSS2DObject(element);
    label.position.set(cx, 0.45, cz);
    label.name = `Label_${room.id}`;
    labels.set(room.id, element);
    labelGroup.add(label);
  }
  function render(scene: THREE.Scene, camera: THREE.Camera) {
    if (!labelGroup.visible) return;
    renderer.render(scene, camera);
    // Read all projected bounds before writing styles; the CSS2D renderer owns display and transform.
    const candidates = Array.from(labels, ([id, element]) => ({ id, element }))
      .filter(({ element }) => element.style.display !== 'none')
      .map(({ id, element }) => ({ id, bounds: element.getBoundingClientRect() }));
    const pins = [...container.querySelectorAll<HTMLElement>('.sh-overlay:not([hidden]) .sh-pin:not([hidden]), .plan-annotation:not([hidden]) .plan-dimension')];
    const visible = visibleRoomLabels(candidates, renderer.domElement.getBoundingClientRect(), activeRoom,
      pins.map(pin => pin.getBoundingClientRect()));
    for (const [id, label] of labels) {
      const visibility = visible.has(id) ? '' : 'hidden';
      if (label.style.visibility !== visibility) label.style.visibility = visibility;
    }
  }
  return {
    labelGroup,
    render,
    setActive: roomId => {
      activeRoom = roomId;
      for (const [id, label] of labels) label.classList.toggle('active', id === activeRoom);
    },
    setVisible: visible => {
      labelGroup.visible = visible;
      renderer.domElement.hidden = !visible;
    },
    resize: (w, h) => renderer.setSize(w, h)
  };
}
