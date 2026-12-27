import type { RoomData } from '../types/house';
import { icon } from './icons';
import { el } from './dom';

export interface NavBar { setActive: (roomId: string | null) => void; setVisible: (visible: boolean) => void; }

export const DISPLAY_NAMES: Record<string, string> = {
  entry: '玄关', living: '客厅', kitchen: '厨房', master_bedroom: '主卧', bedroom_b: '次卧',
  study: '书房', bath_main: '主卫', bath_second_wet: '次卫·湿区', bath_second_dry: '次卫·干区', balcony_living: '阳台'
};
export function useProjectNames(rooms: RoomData[]) {
  for (const r of rooms) DISPLAY_NAMES[r.id] = r.name;
}
const NAV_ORDER = ['living', 'master_bedroom', 'bedroom_b', 'study', 'kitchen', 'balcony_living',
  'entry', 'bath_main', 'bath_second_dry', 'bath_second_wet'];

export function createNavBar(rooms: RoomData[], onSelect: (roomId: string | null) => void, original = true): NavBar {
  const bar = document.getElementById('room-nav');
  if (!bar) throw new Error('#room-nav container missing');
  const roomMap = new Map(rooms.map(r => [r.id, r]));
  const chips: HTMLButtonElement[] = [];

  // Keep the active chip fully visible by scrolling only the room bar itself
  // (adjusting bar.scrollLeft, never scrollIntoView, which would scroll the page).
  const ensureActiveVisible = () => {
    const chip = chips.find(c => c.classList.contains('active'));
    if (!chip) return;
    const chipRect = chip.getBoundingClientRect();
    const left = chipRect.left - bar.getBoundingClientRect().left;
    const right = left + chipRect.width;
    if (chip === chips[0]) { bar.scrollLeft = 0; return; }
    const inset = chips[0].offsetWidth + 10;
    if (left < inset) bar.scrollLeft += left - inset;
    else if (right > bar.clientWidth - 18) bar.scrollLeft += right - bar.clientWidth + 18;
  };
  const setActive = (roomId: string | null) => {
    const key = roomId ?? '__all__';
    for (const chip of chips) {
      const active = chip.dataset.room === key;
      chip.classList.toggle('active', active);
      chip.setAttribute('aria-pressed', String(active));
    }
    ensureActiveVisible();
  };
  const makeChip = (key: string, label: string) => {
    const chip = el('button', 'nav-chip', undefined, [icon(key), el('span', '', label)]);
    chip.dataset.room = key;
    chip.addEventListener('click', () => { setActive(key); onSelect(key === '__all__' ? null : key); });
    bar.appendChild(chip);
    chips.push(chip);
  };

  makeChip('__all__', '全屋');
  for (const id of original ? NAV_ORDER : roomMap.keys()) if (roomMap.has(id)) makeChip(id, DISPLAY_NAMES[id] ?? roomMap.get(id)!.name);
  const updateEdges = () => {
    bar.classList.toggle('more-left', bar.scrollLeft > 2);
    bar.classList.toggle('more-right', bar.scrollLeft + bar.clientWidth < bar.scrollWidth - 2);
  };
  bar.addEventListener('scroll', updateEdges, { passive: true });
  new ResizeObserver(() => { updateEdges(); ensureActiveVisible(); }).observe(bar);
  setActive(null);
  return { setActive, setVisible: v => { bar.style.display = v ? 'flex' : 'none'; } };
}
