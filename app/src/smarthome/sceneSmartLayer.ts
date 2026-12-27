import * as T from 'three';
import type { RoomData } from '../types/house';
import defaults from '../data/smartHomeDefaults.json';
import { ROBOT_RADIUS } from './simulation';
import { el } from '../ui/dom';
import { cats, cameras, center, channels, climateModes, rooms,
  type HomeState, type Settings, type View, type CameraId, type Point, type Channel } from './types';

export interface Context {
  scene: T.Scene;
  rooms: RoomData[];
  camera: () => T.Camera;
  container: HTMLElement;
  requestRender: () => void;
}

// A deliberately perceptible warm–daylight range in the viewer's sRGB palette.
export function lightColor(kelvin: number) {
  const t = T.MathUtils.clamp((kelvin - 2700) / 3800, 0, 1);
  return t < .53 ? new T.Color(0xffa34c).lerp(new T.Color(0xfff1d7),t / .53) :
    new T.Color(0xfff1d7).lerp(new T.Color(0xa6daff),(t-.53)/.47);
}

function part(parent: T.Object3D, shape: T.BufferGeometry, color: number, x = 0, y = 0, z = 0) {
  const mesh = new T.Mesh(shape,new T.MeshLambertMaterial({ color }));
  mesh.position.set(x,y,z);
  parent.add(mesh);
  return mesh;
}

function disk(parent: T.Object3D, r: number, h: number, color: number, y: number, z = 0) {
  return part(parent,new T.CylinderGeometry(r,r,h,40),color,0,y,z);
}
function ball(parent: T.Object3D, radius: number, color: number, x: number, y: number, z: number) {
  return part(parent,new T.SphereGeometry(radius,16,12),color,x,y,z);
}
function ring(parent: T.Object3D, color: number, radius: number, width: number, opacity: number) {
  const mesh = new T.Mesh(new T.RingGeometry(radius-width,radius,56),
    new T.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: T.DoubleSide }));
  mesh.rotation.x = -Math.PI/2;
  mesh.position.y = .027;
  parent.add(mesh);
  return mesh;
}

function robotModel() {
  const group = new T.Group();
  group.name = 'SmartVacuum';
  disk(group,.217,.065,0x24354a,.049);
  disk(group,ROBOT_RADIUS,.064,0xe5edf1,.106);
  disk(group,.209,.014,0xffffff,.145);
  disk(group,.067,.046,0xb9cbd4,.17,-.057);
  disk(group,.059,.01,0xffffff,.199,-.057);
  disk(group,.018,.01,0x16beb2,.156,.097);
  const bumper = part(group,new T.BoxGeometry(.12,.035,.024),0x142536,0,.098,.212);
  bumper.rotation.x = -.08;
  const halo = ring(group,0x36e5c4,.315,.025,.86);
  halo.position.y = .036;
  return group;
}

function catModel(dark: boolean) {
  const g = new T.Group(), coat = dark ? 0x384051 : 0xe9903d;
  ball(g,.125,coat,0,.15,-.045).scale.z = 1.34;
  ball(g,.133,coat,0,.245,.115);
  ball(g,.076,0xfff0db,0,.209,.19);
  for (const sign of [-1,1]) {
    const ear = part(g,new T.ConeGeometry(.062,.136,5),coat,.083*sign,.366,.12);
    ear.rotation.z = -.23*sign;
    ball(g,.018, dark ? 0xe6cf93 : 0x523125,.061*sign,.266,.231);
    for (const z of [-.119,.084]) ball(g,.046,0xfff3df,.07*sign,.05,z).scale.y = 1.42;
  }
  const curve = new T.CatmullRomCurve3([[0,.15,-.12],[.11,.18,-.24],[.14,.32,-.27],[.09,.35,-.28]]
    .map(([x,y,z]) => new T.Vector3(x,y,z)));
  part(g,new T.TubeGeometry(curve,12,.024,7,false),coat);
  return g;
}

function cameraModel(id: CameraId) {
  const g = new T.Group();
  g.name = 'SmartCamera.' + id;
  const { point,aim } = defaults.cameras[id];
  const [x,z] = point;
  g.position.set(x,1.65,z);
  disk(g,.14,.055,0xe8f2f8,-.185);
  disk(g,.052,.13,0xb7c6d0,-.11);
  ball(g,.17,0xffffff,0,0,0);
  const face = ball(g,.13,0x1c2e41,0,0,.078);
  face.scale.z = .85;
  ball(g,.047,0x6bb4dd,0,.012,.17);
  const led = ball(g,.021,0x38f1a6,0,-.065,.158);
  g.lookAt(aim[0],1.65,aim[1]);
  const distance = Math.hypot(aim[0]-x,aim[1]-z);
  const axis = new T.Vector3(0,1.6,-distance);
  const cone = new T.Mesh(new T.ConeGeometry(distance*.43,axis.length(),40,1,true),
    new T.MeshBasicMaterial({ color: 0x46d9f6, transparent: true, opacity: .19, side: T.DoubleSide, depthWrite: false }));
  cone.position.copy(axis).multiplyScalar(-.5);
  cone.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),axis.normalize());
  cone.name = 'SmartFOV.' + id;
  g.add(cone);
  return { g, cone, led };
}

interface PinRect { left: number; top: number; width: number; height: number }

// Minimize the distance to the projected anchor. Edges of already placed pins
// and the viewport bound the available slots, even on a short phone screen.
export function placePin(pin: PinRect, used: PinRect[], width: number, height: number) {
  const gap = 7;
  const xs = [pin.left, gap, width - gap - pin.width];
  const ys = [pin.top, gap, height - gap - pin.height];
  for (const r of used) {
    xs.push(r.left - gap - pin.width, r.left + r.width + gap);
    ys.push(r.top - gap - pin.height, r.top + r.height + gap);
  }
  let best: PinRect | undefined, cost = Infinity;
  for (const left of xs) for (const top of ys) {
    const right = left + pin.width, bottom = top + pin.height;
    if (left < gap || top < gap || right > width-gap || bottom > height-gap) continue;
    if (used.some(r => left < r.left+r.width+gap && right+gap > r.left &&
      top < r.top+r.height+gap && bottom+gap > r.top)) continue;
    const score = (left - pin.left) ** 2 + (top - pin.top) ** 2;
    if (score < cost) { cost = score; best = { ...pin, left, top }; }
  }
  return best;
}

export function sceneSmartLayer(ctx: Context, preview: (id: CameraId) => void) {
  const root = new T.Group();
  root.name = 'SmartHome';
  const overlay = el('div','sh-overlay');
  const env = ctx.scene.children.filter((c): c is T.Light => c instanceof T.DirectionalLight || c instanceof T.HemisphereLight)
    .map(light => ({ light, intensity: light.intensity }));
  const floorLights = rooms.filter(id => ctx.rooms.some(room => room.id === id)).map(room => {
    const [x,z] = center(room);
    const small = room.startsWith('bath');
    const lamp = new T.PointLight(0xffffff,0,room === 'living' ? 4.4 : small ? 1.9 : 3.15,2);
    lamp.position.set(x,small ? 1.1 : 1.72,z);
    lamp.name = 'SmartLight.' + room;
    const floor = ctx.scene.getObjectByName('Floor_' + room) as T.Mesh<T.BufferGeometry,T.MeshBasicMaterial | T.MeshLambertMaterial>;
    const original = floor?.material;
    // The viewer shares unlit materials. A private lit copy preserves the original
    // light map and UVs, and restores the exact material on leaving the drawer.
    const lit = new T.MeshLambertMaterial({ map: original?.map, lightMap: original?.lightMap, lightMapIntensity: 1.12 });
    const radar = new T.Group();
    radar.position.set(x,0,z);
    radar.name = 'SmartPresence.' + room;
    const r = small ? .37 : room === 'living' ? 1.53 : .74;
    const disk = ring(radar,0x55ccf0,r,r,.09);
    const pulse = ring(radar,0x69ede6,r,.032,.6);
    const edge = ring(radar,0x55ccf0,r,.012,.52);
    root.add(lamp,radar);
    return { lamp, floor, room, original, lit, radar, disk, pulse, edge };
  });

  const project = new T.Vector3();
  const pins: { node: HTMLElement; x: number; y: number; offset: number }[] = [];
  function positionPins() {
    if (!pins.length) return;
    // Read all natural sizes before writing positions to avoid layout thrash.
    const w = overlay.clientWidth, h = overlay.clientHeight;
    const measured = pins.map(({ node, x, y, offset }) => {
      const width = node.offsetWidth, height = node.offsetHeight;
      return { node, ideal: { width, height, left: Math.round((1+x)*w/2 - width/2),
        top: Math.round((1-y)*h/2 + offset - height) } };
    });
    const used: PinRect[] = [];
    for (const { node, ideal } of measured) {
      const rect = placePin(ideal, used, w, h);
      node.hidden = !rect;
      if (!rect) continue;
      used.push(rect);
      node.style.left = rect.left + 'px';
      node.style.top = rect.top + 'px';
    }
    pins.length = 0;
  }
  function label(kind: string, onClick?: () => void) {
    const node = el(onClick ? 'button' : 'span','sh-pin sh-' + kind);
    if (onClick) node.addEventListener('click',onClick);
    overlay.append(node);
    return (text: string, point?: Point | number[], y = 1.4, offset = 0) => {
      if (!point || !text) { node.hidden = true; return; }
      project.set(point[0],y,point[1]).project(ctx.camera());
      node.hidden = Math.abs(project.x) > .90 || Math.abs(project.y) > .89 || Math.abs(project.z) > 1;
      if (node.hidden) return;
      if (node.textContent !== text) node.textContent = text;
      const pin = { node, x: project.x, y: project.y, offset };
      if (kind === 'alert') pins.unshift(pin);
      else pins.push(pin);
    };
  }
  const ac = label('device'), fridge = label('device'), alarm = label('alert');
  const bot = robotModel(), botLabel = label('robot');
  const path = new T.BufferGeometry();
  const positions = new T.BufferAttribute(new Float32Array(514*3),3).setUsage(T.DynamicDrawUsage);
  path.setAttribute('position',positions);
  const trail = new T.Line(path,new T.LineBasicMaterial({ color: 0x15bfa4, transparent: true, opacity: .86, depthWrite: false }));
  path.setDrawRange(0,0);
  trail.name = 'SmartTrail';
  trail.frustumCulled = false;
  root.add(bot,trail);
  const kittens = cats.map(id => {
    const model = catModel(id === 'black');
    model.name = 'SmartCat.' + id;
    root.add(model);
    return { id, model, bubble: label('cat sh-' + id) };
  });
  const security = cameras.map(id => {
    const cam = cameraModel(id);
    root.add(cam.g);
    return { id, ...cam, pin: label('cam', () => preview(id)) };
  });

  function illuminate(s: HomeState) {
    const online = s.status === 'live' || s.status === 'demo';
    const hasLights = online && Object.keys(s.lights).length > 0;
    for (const { light,intensity } of env) light.intensity = intensity * (hasLights ? .46 : 1);
    for (const { room,lamp,lit,original,floor } of floorLights) {
      if (!original) continue;
      let weight = 0;
      let known = false;
      const mix = new T.Color(0,0,0);
      for (const key of Object.keys(channels) as Channel[]) {
        const l = s.lights[`light.${room}.${key}`];
        if (l) known = true;
        if (!l?.on) continue;
        const level = (l.brightness ?? 100) / 100 * (key === 'main' ? 1 : key === 'strip' ? .7 : .52);
        mix.add(lightColor(l.kelvin ?? 4000).multiplyScalar(level));
        weight += level;
      }
      floor.material = online && known ? lit : original;
      if (weight) lamp.color.copy(mix.multiplyScalar(1/weight));
      lamp.intensity = (room === 'living' ? 15 : room.startsWith('bath') ? 4.5 : 9.6) * Math.min(weight,1.5);
      lit.map = original.map;
      lit.color.copy(original.color).multiplyScalar(.63 + Math.min(weight,1)*.33);
      if (weight) lit.color.lerp(lamp.color,.19 * Math.min(1,weight));
    }
  }

  function frame(s: HomeState, view: View, config: Settings, time: number) {
    const available = s.status === 'live' || s.status === 'demo';
    if (root.visible !== available) {
      root.visible = available;
      overlay.hidden = !available;
    }
    if (!available) return;
    const section = view.tab;
    const secure = section === 'security';
    for (const { room,radar,disk,pulse,edge } of floorLights) {
      const occupied = s.presence[room];
      radar.visible = secure && occupied !== undefined;
      if (!radar.visible) continue;
      const t = (time / 2800 + rooms.indexOf(room)*.19) % 1;
      pulse.scale.setScalar(.18 + .82*t);
      pulse.material.opacity = (1-t) * (occupied ? .85 : .26);
      disk.material.opacity = occupied ? .19 : .048;
      edge.material.opacity = occupied ? .68 : .29;
      disk.material.color.setHex(occupied ? 0x19c8ae : 0x63b8f2);
    }
    for (const { id,g,cone,led,pin } of security) {
      g.visible = secure && s.cameras[id] !== undefined;
      cone.visible = g.visible && view.fov.has(id);
      led.material.color.setHex(s.cameras[id] ? 0x38f1a6 : 0xe6855a);
      pin(g.visible ? defaults.cameras[id].name + ' ›' : '',defaults.cameras[id].point,g.position.y,-12);
    }
    const c = s.climate, f = s.fridge;
    const show = section === 'appliances';
    ac(show && c.on !== undefined ? c.on ? [c.mode ? climateModes[c.mode] : '空调', c.target != null ? c.target+'°' : ''].join(' ') : '空调已关' : '',[4.43,-3.77],1.48);
    fridge(show && !f.door && f.fresh != null ? `冷藏 ${f.fresh}°` : '',[-4.42,-2.89],2.08);
    alarm(f.door ? '冰箱门未关' : '',[-4.42,-2.89],2.08);

    const v = s.vacuum;
    bot.visible = !!v.point;
    if (v.point) {
      const [x,z] = v.point;
      if (Math.hypot(x-bot.position.x,z-bot.position.z) > .001) bot.rotation.y = Math.atan2(x-bot.position.x,z-bot.position.z);
      bot.position.set(x,.008,z);
    }
    botLabel(section === 'robot' && v.battery != null ? `${Math.round(v.battery)}%` : '',v.point,.62);
    trail.visible = !!v.trail.length && (section === 'robot' || v.status === 'cleaning');
    if (trail.visible) {
      let n = 0;
      for (const [x,z] of v.trail) positions.setXYZ(n++,x,.026,z);
      if (v.status === 'cleaning' && v.point) positions.setXYZ(n++,v.point[0],.026,v.point[1]);
      positions.needsUpdate = true;
      path.setDrawRange(0,n);
    }
    for (const { id,model,bubble } of kittens) {
      const cat = s.cats[id];
      model.visible = !!cat.point;
      const offset = id === 'black' && s.cats.orange.room === cat.room;
      if (cat.point) {
        const x = cat.point[0] + (offset ? .25 : 0), z = cat.point[1];
        const dx = x-model.position.x, dz = z-model.position.z;
        const walking = Math.hypot(dx,dz) > .001;
        if (walking) model.rotation.y = Math.atan2(dx,dz);
        model.position.set(x,.008 + (walking ? .018*Math.abs(Math.sin(time/90)) : 0),z);
      }
      bubble(section === 'cats' ? config.names[id] : '',cat.point,.83,offset ? -34 : 0);
    }
    positionPins();
  }
  return {
    open() {
      root.visible = false;
      overlay.hidden = true;
      ctx.scene.add(root);
      ctx.container.append(overlay);
    },
    close() {
      root.removeFromParent();
      overlay.remove();
      for (const { light,intensity } of env) light.intensity = intensity;
      for (const { floor,original } of floorLights) if (floor) floor.material = original;
      ctx.requestRender();
    },
    illuminate, frame
  };
}
