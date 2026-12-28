import type { RoomData } from '../types/house';
import { icon } from './icons';
import { el, select } from './dom';

export interface NavBar { setActive: (roomId: string | null) => void; setVisible: (visible: boolean) => void; }

export const DISPLAY_NAMES: Record<string, string> = {
  entry: '玄关', living: '客厅', kitchen: '厨房', master_bedroom: '主卧', bedroom_b: '次卧',
  study: '书房', bath_main: '主卫', bath_second_wet: '次卫·湿区', bath_second_dry: '次卫·干区', balcony_living: '阳台'
};
export function useProjectNames(rooms: RoomData[]) {
  for (const r of rooms) DISPLAY_NAMES[r.id] = r.name;
}
// The diagram retains its true scale. Offer every room at full target size
// even when its polygon is only a few pixels wide in the overview.
export function roomPicker(rooms: RoomData[], visit: (room: RoomData) => void, inside = false) {
  const choices = rooms.map((room): [string,string] => [room.id, DISPLAY_NAMES[room.id] ?? room.name]);
  if (!inside) choices.unshift(['', '选房']);
  const picker = select('room-picker', choices);
  picker.setAttribute('aria-label', inside ? '切换室内房间' : '选择房间进入室内');
  picker.addEventListener('change', () => {
    const room = rooms.find(r => r.id === picker.value);
    if (!inside) picker.value = '';
    if (room) visit(room);
  });
  return picker;
}

const NAV_ORDER = ['living', 'master_bedroom', 'bedroom_b', 'study', 'kitchen', 'balcony_living',
  'entry', 'bath_main', 'bath_second_dry', 'bath_second_wet'];

export function createNavBar(rooms: RoomData[], onSelect: (roomId: string | null) => void, original = true): NavBar {
  const bar = document.getElementById('room-nav');
  if (!bar) throw new Error('#room-nav container missing');
  const roomMap = new Map(rooms.map(r => [r.id, r]));
  const chips: HTMLButtonElement[] = [];
  const strip = el('div', 'room-strip');

  // The fixed overview button lives outside the clipped room list. Scroll
  // only the list, never the page or the canvas behind it.
  const ensureVisible = (chip = chips.find(c => c.classList.contains('active'))) => {
    if (!chip) return;
    if (chip === chips[0]) { strip.scrollLeft = 0; return; }
    const chipRect = chip.getBoundingClientRect();
    const left = chipRect.left - strip.getBoundingClientRect().left;
    const right = left + chipRect.width;
    if (left < -1 || right > strip.clientWidth + 1) strip.scrollLeft += left;
  };
  const setActive = (roomId: string | null) => {
    const key = roomId ?? '__all__';
    for (const chip of chips) {
      const active = chip.dataset.room === key;
      chip.classList.toggle('active', active);
      chip.setAttribute('aria-pressed', String(active));
    }
    ensureVisible();
  };
  const makeChip = (key: string, label: string) => {
    const chip = el('button', 'nav-chip', undefined, [icon(key), el('span', '', label)]);
    chip.dataset.room = key;
    chip.addEventListener('focus', () => {
      if (chip.matches(':focus-visible')) ensureVisible(chip);
    });
    chip.addEventListener('click', () => { setActive(key); onSelect(key === '__all__' ? null : key); });
    (key === '__all__' ? bar : strip).appendChild(chip);
    chips.push(chip);
  };

  makeChip('__all__', '全屋');
  bar.appendChild(strip);
  for (const id of original ? NAV_ORDER : roomMap.keys()) if (roomMap.has(id)) makeChip(id, DISPLAY_NAMES[id] ?? roomMap.get(id)!.name);
  const updateEdges = () => bar.classList.toggle('more-right', strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 2);
  strip.addEventListener('scroll', updateEdges, { passive: true });
  new ResizeObserver(() => {
    // Leave just enough trailing space to snap the last group to a whole
    // button even when the room names have different widths.
    const last = strip.lastElementChild as HTMLElement | null;
    // Compare in the same fractional CSS pixels. Rounding the strip down
    // via clientWidth can add a trailing gap on one frame and remove it
    // on the next when the whole row fits exactly.
    const width = strip.getBoundingClientRect().width;
    if (!last || !width) return;
    const end = last.getBoundingClientRect().right;
    const first = chips.slice(1).find(c => end - c.getBoundingClientRect().left <= width);
    last.style.marginRight = first && first !== chips[1]
      ? (width - end + first.getBoundingClientRect().left) + 'px' : '';
    ensureVisible();
    updateEdges();
  }).observe(strip);
  setActive(null);
  return { setActive, setVisible: v => { bar.style.display = v ? 'flex' : 'none'; } };
}
