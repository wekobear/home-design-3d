import type { HouseData, RoomData, Point2D } from '../types/house';
import type { FurnitureItem } from '../types/furniture';
import { DISPLAY_NAMES, roomPicker } from './navbar';
import { illustratedPlan } from './illustratedPlan';
import { button, el } from './dom';
import { viewportRevision } from './mobileViewport';
import { roomAt } from '../scene/furnitureStaging';
import { boundsOf } from '../data/designProject';

export type Sheet = { title: string; url: string; bounds: [number, number, number, number] };
export type PlanStyle = 'cad' | 'color';
const ns = 'http://www.w3.org/2000/svg';
const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(n, b));

// The three sheets share metre coordinates. Keep the viewing window even when the
// visitor steps inside a room and then comes back to compare the drawings.
export function createPlanBoard(container: HTMLElement, house: HouseData, original: boolean,
  sheets: Sheet[], enter: (room: RoomData) => void, onOriginal:()=>void) {
  const root = el('div', 'plan-board');
  root.hidden = true;
  const port = document.createElementNS(ns, 'svg');
  port.setAttribute('aria-label', '户型图，选择房间进入室内');
  const caption = el('div','sheet-caption');
  const tabs = el('div','sheet-tabs');
  const north = el('div','sheet-north','N');
  const title = el('strong');
  caption.append(title, el('span','','点房入室 · 双指缩放'));
  root.append(port, caption, north, tabs, roomPicker(house.rooms, enter));
  container.append(root);

  let style: PlanStyle = 'color', sheet = 0, selected: RoomData | undefined;
  let items: readonly FurnitureItem[] = [];
  const bounds = boundsOf(house.walls.flatMap(w => w.points).concat(house.rooms.flatMap(r => r.boundary)));
  const center = {x:bounds.cx, z:bounds.cz};
  let zoom = 1, minZoom = .7, unit = 1, cx = center.x, cz = center.z;
  let roomShapes: SVGGElement[] = [];
  let hovered: SVGGElement | undefined;
  let dimensions: SVGTextElement[] = [];
  let rows: number[] = [];
  let chains: SVGTextElement[][] = [];

  // At a 10px minimum label size the wet and dry halves need staggered
  // baselines. These alternate text anchors still lie inside their rooms.
  const compactUnit = 7; // CSS px per metre at full stagger
  const compactLabels: Record<string,Point2D> = {
    bath_main:[.16,-7.36], bath_second_wet:[-3.06,-6.49], bath_second_dry:[-1.94,-4.54],
    bedroom_b:[-5.28,-4.56], master_bedroom:[1.68,-5.2], study:[3.4,.29]
  };
  function layout() {
    hover(undefined);
    if (root.hidden || !port.clientWidth || !port.clientHeight) return;
    const pad = style === 'cad' ? (sheet ? 2.55 : 1.97) : .52;
    // On narrow sheets the rotated dimension text protrudes past its baseline.
    const usableWidth = style === 'cad' && !sheet ? Math.max(port.clientWidth - 14, 1) : port.clientWidth;
    let fitUnit = Math.min(usableWidth / (bounds.width + pad * 2), port.clientHeight / (bounds.depth + pad * 2));
    // At overview scale a short drawing needs two 12px text rows above
    // the second baseline plus breathing room below the last baseline.
    if (rows.length > 2 && port.clientHeight > 29) {
      const last = rows[rows.length - 1];
      const available = port.clientHeight - 5; // descenders and outline
      fitUnit = Math.min(fitUnit, (available - 12) / (last - rows[0]),
        (available - 24) / (last - rows[1]));
    }
    // Once the labels are fully staggered, shrinking the drawing further
    // would put adjacent names on top of one another. Always allow fit.
    minZoom = original && !(style==='cad' && sheet) ? clamp(compactUnit / fitUnit, .7, 1) : .7;
    zoom = Math.max(minZoom,zoom);
    unit = zoom * fitUnit;
    const w = port.clientWidth / unit, h = port.clientHeight / unit;
    // CAD dimension chains sit outside the walls. They must still be
    // reachable by panning when a magnified viewport is narrower than the margin.
    const margin = style === 'cad' ? pad : 0;
    cx = clamp(cx,center.x - bounds.width/2 - margin,center.x + bounds.width/2 + margin);
    cz = clamp(cz,center.z - bounds.depth/2 - margin,center.z + bounds.depth/2 + margin);
    // Leave room above the chained dimensions for the overall width.
    const rowGap = rows.length > 1 ? Math.max(0, 12 - (rows[1] - rows[0]) * unit) : 0;
    const extraTop = rowGap ? Math.max(0, 12 + rowGap - port.clientHeight / 2 - (rows[0] - center.z) * unit / zoom) : 0;
    port.setAttribute('viewBox', [cx - w / 2, cz - h / 2 - extraTop / unit, w, h].join(' '));
    // The CAD sheet uses metres. Compensate only the annotation text at
    // overview scale, without moving walls, dimension anchors or tap regions.
    const fontSize = Math.max(.24, clamp(10.5*Math.sqrt(zoom),10.5,18) / unit);
    for (const label of dimensions) label.setAttribute('font-size', String(fontSize));
    // The single overall width is not part of a multi-segment chain. Its
    // line height grows with zoom, also when panned back into view.
    for (const label of dimensions) {
      if (rows.length < 2 || Number(label.getAttribute('y')) !== rows[0]) continue;
      const gap = zoom>1 ? Math.max(0,label.getBBox().height - (rows[1] - rows[0])) : rowGap / unit;
      label.setAttribute('dy', String(-gap));
    }
    // At very small scales adjacent four-digit labels can merge. Average
    // the two packing directions to keep the numbers near their anchors.
    let rightEdge = center.x;
    for (const chain of chains) {
      const x = chain.map(t=>Number(t.getAttribute('x')));
      const half = chain.map(t=>(t.textContent?.length ?? 0)*fontSize*.3 + 1/unit);
      const left = x.slice(), right = x.slice();
      for (let i=1;i<x.length;i++) left[i]=Math.max(x[i],left[i-1]+half[i-1]+half[i]);
      for (let i=x.length-2;i>=0;i--) right[i]=Math.min(x[i],right[i+1]-half[i+1]-half[i]);
      chain.forEach((t,i)=>{
        const adjusted = (left[i]+right[i])/2;
        t.setAttribute('dx',String(adjusted-x[i]));
        rightEdge = Math.max(rightEdge,adjusted+half[i]);
      });
    }
    // The right-hand dimensions are turned -90° and extend to the left
    // of their baseline. Keep their ink outside the horizontal chains.
    for (const t of dimensions) {
      const x = Number(t.getAttribute('x'));
      if (t.hasAttribute('transform') && x>center.x)
        t.setAttribute('dy',String(Math.max(0,rightEdge+fontSize+1/unit-x)));
    }
    for (const g of roomShapes) {
      const tag = g.querySelector('text')!;
      const compact = original && compactLabels[g.dataset.space!];
      if (compact) {
        const amount = clamp((15 - unit) / (15 - compactUnit), 0, 1);
        tag.setAttribute('dx', String((compact[0] - Number(tag.getAttribute('x'))) * amount));
        tag.setAttribute('dy', String((compact[1] - Number(tag.getAttribute('y'))) * amount));
      }
      tag.setAttribute('font-size', String(clamp(unit*.255, 10, 16) / unit));
      tag.setAttribute('stroke-width', String(3.8/unit));
      tag.style.display = style==='cad' && sheet ? 'none' : '';
      g.classList.toggle('chosen', selected?.id===g.dataset.space);
    }
  }
  function fit(room?: RoomData) {
    const b = room ? boundsOf(room.boundary) : bounds;
    zoom = room ? clamp(Math.min(bounds.width/(b.width+.5),bounds.depth/(b.depth+.5)),1.3,5) : 1;
    cx = b.cx; cz = b.cz;
    layout();
  }
  // SVG focus can move to a clipped polygon without scrolling the viewBox.
  // Keep the visitor's framing when possible, including a same-room return.
  function revealRoom(g: SVGGElement) {
    const view = port.getBoundingClientRect(), box = g.getBoundingClientRect();
    if (!view.width || !view.height || !box.width || !box.height) return;
    const covered = [...root.children].some(node => {
      if (node === port) return false;
      const r = node.getBoundingClientRect();
      return r.width && r.height && r.right > box.left && r.left < box.right && r.bottom > box.top && r.top < box.bottom;
    });
    if (!covered && box.left >= view.left+2 && box.right <= view.right-2 &&
        box.top >= view.top+2 && box.bottom <= view.bottom-2) return;
    const room = house.rooms.find(r => r.id === g.dataset.space)!;
    const b = boundsOf(room.boundary);
    zoom *= Math.min(1, (view.width-12)/box.width, (view.height-12)/box.height);
    cx = b.cx; cz = b.cz;
    layout();
  }
  const switches = ['线稿', ...sheets.map(s => s.title)].map((name, i) => {
    const b = button(name,'',()=>{ sheet=i; draw(); });
    tabs.append(b);
    return b;
  });
  function draw() {
    const source = style === 'cad' && sheet ? sheets[sheet-1] : null;
    root.dataset.paper = style;
    root.classList.toggle('original-sheet', !!source);
    title.textContent = source?.title ?? (style === 'cad' ? 'CAD 线稿 · mm' : '2D 彩色平面');
    tabs.hidden = style !== 'cad' || !sheets.length;
    switches.forEach((b,i)=>b.setAttribute('aria-pressed',String(sheet===i)));
    port.replaceChildren();
    dimensions = [];
    rows = [];
    chains = [];
    if (source) {
      onOriginal();
      const image = document.createElementNS(ns,'image');
      ['x','y','width','height'].forEach((k,i) => image.setAttribute(k, String(source.bounds[i])));
      image.setAttribute('preserveAspectRatio','none');
      image.setAttribute('href',source.url);
      image.addEventListener('error',()=>{ if(image.isConnected) { sheet = 0; draw(); title.textContent='原图不可用 · CAD 线稿'; } });
      port.append(image);
    } else {
      const drawing = illustratedPlan(house, items, style, original);
      const content = document.createElementNS(ns,'g');
      content.append(...Array.from(drawing.childNodes));
      content.style.pointerEvents = 'none';
      if (style === 'cad') {
        dimensions = Array.from(content.querySelectorAll('text'));
        const horizontal = dimensions.filter(t=>!t.hasAttribute('transform'));
        rows = [...new Set(horizontal.map(t=>Number(t.getAttribute('y'))))].sort((a,b)=>a-b);
        chains = rows.map(y=>horizontal.filter(t=>Number(t.getAttribute('y'))===y)
          .sort((a,b)=>Number(a.getAttribute('x'))-Number(b.getAttribute('x')))).filter(row=>row.length>1);
      }
      port.append(content);
    }
    roomShapes = house.rooms.map(room => {
      const g = document.createElementNS(ns, 'g');
      g.dataset.space = room.id;
      g.setAttribute('role', 'button');
      g.setAttribute('tabindex', '0');
      const name = DISPLAY_NAMES[room.id] ?? room.name;
      g.setAttribute('aria-label','进入' + name + '室内');
      const shape = document.createElementNS(ns,'polygon');
      shape.setAttribute('points',room.boundary.map(p=>p.join(',')).join(' '));
      const t = document.createElementNS(ns,'text');
      const r = boundsOf(room.boundary);
      const pos: Point2D = original ? ({
        living:[1.72,-2.82],master_bedroom:[1.4,-5.6],bedroom_b:[-4.9,-4.7],study:[3.2,.74],
        bath_main:[-.66,-6.86],bath_second_dry:[-2.12,-5.02],bath_second_wet:[-2.27,-6],
        kitchen:[-3.68,-.17],entry:[.04,.1],balcony_living:[-4.48,-1.97]
      } as Record<string,Point2D>)[room.id] : roomAt([room], r.cx,r.cz) ? [r.cx,r.cz] : [room.cameraIso.target[0],room.cameraIso.target[2]];
      t.setAttribute('x', String(pos[0])); t.setAttribute('y', String(pos[1]));
      t.textContent = name.replace('次卫·','');
      g.append(shape,t);
      g.onfocus = () => revealRoom(g);
      g.onkeydown = e => { if(e.key==='Enter'||e.key===' '){ e.preventDefault();enter(room); } };
      g.addEventListener('click', e=>{ if(e.detail===0) enter(room); });
      port.append(g);
      return g;
    });
    layout();
  }

  function scale(factor:number, x=port.clientWidth/2,y=port.clientHeight/2) {
    const before = zoom;
    zoom = clamp(zoom*factor,minZoom,10);
    cx += (x-port.clientWidth/2)*(1-before/zoom)/unit;
    cz += (y-port.clientHeight/2)*(1-before/zoom)/unit;
    layout();
  }
  const fingers = new Map<number,Point2D>();
  let tap: Point2D | null = null;
  let tapViewport = 0;
  // At overview scale a staggered room name can straddle a wall. Resolve
  // the current painted text boxes in front-to-back order, without padding.
  // Pointer capture alone doesn't tell us if the release is over a control.
  function roomAtPointer(x: number, y: number) {
    if (!port.contains(document.elementFromPoint(x,y))) return;
    const contains = (node: Element) => {
      const r = node.getBoundingClientRect();
      return x >= r.left && x < r.right && y >= r.top && y < r.bottom &&
        node.checkVisibility?.({visibilityProperty:true,opacityProperty:true}) !== false;
    };
    // These annotations pass pointer events through for panning.
    if (contains(caption) || contains(north)) return;
    for (let i=roomShapes.length-1;i>=0;i--) {
      if (contains(roomShapes[i].querySelector('text')!)) return house.rooms[i];
    }
    const p = new DOMPoint(x,y).matrixTransform(port.getScreenCTM()!.inverse());
    return roomAt(house.rooms,p.x,p.y);
  }
  function hover(room: RoomData | undefined) {
    const next = room && roomShapes.find(g=>g.dataset.space===room.id);
    if (hovered === next) return;
    hovered?.classList.remove('pointed');
    hovered = next;
    hovered?.classList.add('pointed');
  }
  port.onpointerleave = () => hover(undefined);
  function pinch() {
    const [a,b] = Array.from(fingers.values());
    return b ? { x:(a[0]+b[0])/2, y:(a[1]+b[1])/2, span:Math.hypot(b[0]-a[0],b[1]-a[1]) }
      : { x:a[0], y:a[1], span:0 };
  }
  port.onpointerdown = e => {
    if (e.button!==0) return;
    e.preventDefault();
    port.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId,[e.clientX,e.clientY]);
    tap = fingers.size===1 ? [e.clientX,e.clientY] : null;
    tapViewport = viewportRevision();
  };
  port.onpointermove = e => {
    if (!fingers.size && e.pointerType==='mouse') hover(roomAtPointer(e.clientX,e.clientY));
    if (!fingers.has(e.pointerId)) return;
    if (tap && Math.hypot(e.clientX-tap[0],e.clientY-tap[1])<5) return;
    tap=null;
    const prev=pinch();
    fingers.set(e.pointerId,[e.clientX,e.clientY]);
    const next=pinch(), rect=port.getBoundingClientRect();
    cx -= (next.x-prev.x)/unit; cz -= (next.y-prev.y)/unit;
    scale(prev.span>1 ? next.span/prev.span : 1,next.x-rect.left,next.y-rect.top);
  };
  port.onpointerup = e => {
    if (!fingers.delete(e.pointerId) || !tap) return;
    tap=null;
    if (tapViewport!==viewportRevision()) return;
    const room=roomAtPointer(e.clientX,e.clientY);
    if (room) enter(room);
  };
  port.onlostpointercapture = port.onpointercancel = e=>{ fingers.delete(e.pointerId); tap=null; };
  // The SVG handles taps, pans and pinches via Pointer Events. A touch tap
  // can hide it on pointerup, before the browser hit-tests a compatibility
  // click. Cancel that default action on the original surface only.
  port.addEventListener('touchend', e=>{
    if (e.cancelable) e.preventDefault();
  }, {passive:false});
  port.addEventListener('wheel',e=>{
    e.preventDefault();
    const r=port.getBoundingClientRect();
    scale(Math.exp(-e.deltaY*.0016),e.clientX-r.left,e.clientY-r.top);
  },{passive:false});
  new ResizeObserver(() => {
    layout();
    const focused = roomShapes.find(g => g === document.activeElement);
    if (focused) revealRoom(focused);
  }).observe(port);
  return {
    get visible(){return !root.hidden;},
    show(next:PlanStyle|null, furniture:readonly FurnitureItem[],room?:RoomData) {
      const changed = root.hidden || next!==style || items!==furniture;
      root.hidden = !next;
      if (!next) { fingers.clear();tap=null;return; }
      style=next;items=furniture;selected=room;
      if(changed) draw(); else layout();
    },
    select(room?:RoomData){ selected=room;fit(room); },
    focusSelected() {
      roomShapes.find(g=>g.dataset.space===selected?.id)?.focus({preventScroll:true});
    },
    fit:()=>fit(selected), scale,
    north(degrees:number){ north.style.setProperty('--bearing',degrees+'deg'); },
  };
}
