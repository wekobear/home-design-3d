import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { baseAsset, finishOf } from '../data/furnitureCatalog';
import { CABINET_PLINTH, cabinetColumns, drawerRows } from '../data/cabinetConfig';
import type { AssetCatalogEntry } from '../types/furniture';

// One vertex-coloured mesh per prototype. Positions are in metres, measured
// from the floor. Normalise the finished silhouette to its catalogue dimensions.
// Columned cabinets (custom_cabinet) additionally take the custom spec string.
export function stagedModel(asset: AssetCatalogEntry, custom?: string, height = asset.baseSize.h, openScale?: THREE.Vector3) {
  const id = baseAsset(asset.id);
  const finish = finishOf(asset.id);
  const oak = 0xc29c73, linen = 0xf0e5d2, bronze = 0x79624d, chalk = 0xfff8e9;
  const tint = (fallback: number) => finish.suffix ? finish.color : fallback;
  const { w, d, h } = asset.baseSize;
  const parts: THREE.BufferGeometry[] = [];
  function add(g: THREE.BufferGeometry, color: THREE.ColorRepresentation, x: number, y: number, z: number) {
    const geo = g.index ? g.toNonIndexed() : g;
    const c = new THREE.Color(color);
    const rgb = new Float32Array(geo.attributes.position.count * 3);
    for (let i = 0; i < rgb.length; i += 3) c.toArray(rgb, i);
    geo.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
    parts.push(geo.translate(x, y, z));
  }
  function box(x: number, y: number, z: number, width: number, height: number, depth: number,
    color: THREE.ColorRepresentation, radius = .015, tilt = 0) {
    const g = radius ? new RoundedBoxGeometry(width, height, depth, 1, radius) : new THREE.BoxGeometry(width, height, depth);
    add(g.rotateX(tilt), color, x, y, z);
  }
  function cylinder(x: number, y: number, z: number, r: number, height: number,
    color: THREE.ColorRepresentation, bottom = r, depth = r) {
    add(new THREE.CylinderGeometry(r, bottom, height, 24).scale(1, 1, depth / r), color, x, y, z);
  }
  function legs(width: number, depth: number, height: number, z = 0, size = .05) {
    for (const dx of [-width, width]) for (const dz of [-depth, depth])
      box(dx / 2, height / 2, z + dz / 2, size, height, size, bronze, 0);
  }
  function chair(z: number) {
    legs(.36, .36, .43, z, .032);
    box(0, .44, z, .46, .07, .44, tint(linen), .032);
    for (const x of [-.18, .18]) box(x, .59, z - .205, .032, .4, .032, oak, 0, -.08);
    box(0, .76, z - .225, .45, .16, .055, tint(oak), .026, -.08);
  }
  switch (id) {
    case 'sofa_long':
      legs(w - .28, d - .22, .13);
      box(0, .21, 0, w, .24, d, tint(0xdecdb6), .08);
      for (const x of [-.45, .45]) {
        box(x, .38, .08, .89, .18, d - .18, tint(linen), .078);
        box(x, .58, -.31, .89, .5, .23, tint(linen), .085, -.15);
      }
      for (const sign of [-1, 1]) {
        box(sign * .965, .42, 0, .17, .39, d, tint(0xe6d5bf), .08);
        box(sign * .72, .62, -.08, .31, .31, .15, sign > 0 ? 0xa5b2a0 : 0xdfaf81, .074, -.32);
      }
      break;
    case 'coffee_table':
      for (const x of [-.32, .32]) cylinder(x, .18, 0, .105, .36, oak, .11, .2);
      box(0, .38, 0, w, .046, d, tint(0xe3ddd4), .023);
      break;
    case 'dining_table':
      legs(w - .18, d - .18, h - .05, 0, .075);
      box(0, h - .027, 0, w, .054, d, tint(oak), .027);
      break;
    case 'dining_table_oval':
      cylinder(0, .03, 0, .32, .06, bronze);
      cylinder(0, .36, 0, .17, .67, oak, .21);
      cylinder(0, .72, 0, w / 2, .06, tint(0xd2b28d), w / 2, d / 2);
      break;
    case 'chair':
      chair(0);
      break;
    case 'desk_set':
      legs(w - .13, .49, .71, .23);
      box(0, .734, .23, w, .048, .6, tint(oak), .02);
      box(.41, .63, .23, .33, .16, .54, linen);
      chair(-.29);
      break;
    case 'wardrobe':
    case 'tv_cabinet': {
      const tall = id === 'wardrobe';
      if (tall) box(0, .05, 0, w - .1, .1, d - .08, bronze, 0);
      else legs(w - .18, d - .1, .12);
      box(0, h / 2 + .055, -.02, w, h - .11, d - .04, oak);
      for (let i = 0; i < 4; i++) {
        const x = (i - 1.5) * w / 4;
        box(x, h / 2 + .055, d / 2 - .02, w / 4 - .009, h - .145, .04, tint(tall ? linen : 0xd5b796), .005);
        if (tall) box(x + (i % 2 ? -.16 : .16), 1.12, d / 2, .014, .34, .03, bronze, 0);
      }
      break;
    }
    case 'custom_cabinet': {
      // Columned cabinet: shell panels + per-column doors / drawer fronts / open shelves.
      const plinth = CABINET_PLINTH, t = .018, gap = .006;
      const bodyH = Math.max(h - plinth, .02), bodyY = plinth + bodyH / 2, inner = d - .02;
      box(0, plinth / 2, -.01, w - .07, plinth, d - .06, bronze, 0);
      for (const sign of [-1, 1]) box(sign * (w / 2 - t / 2), bodyY, 0, t, bodyH, inner, oak, 0);
      for (const y of [plinth + t / 2, plinth + bodyH - t / 2]) box(0, y, 0, w - 2 * t, t, inner, oak, 0);
      box(0, bodyY, -d / 2 + .012, w - 2 * t, bodyH - 2 * t, .024, 0x6d543e, 0);
      const columns = cabinetColumns(custom, w);
      const count = columns.length, cw = (w - 2 * t) / count;
      for (let k = 1; k < count; k++) box(-w / 2 + t + k * cw - t / 2, bodyY, 0, t, bodyH - 2 * t, inner, oak, 0);
      columns.forEach((type, i) => {
        const cx = -w / 2 + t + cw * (i + .5);
        if (type === 'open') {
          const rows = drawerRows(height - plinth);
          for (let r = 1; r < rows; r++)
            box(cx, plinth + t + (r * (bodyH - 2 * t)) / rows, 0, cw - t - .004, .016, d - .07, tint(0xd9c6a5), 0);
          return;
        }
        const start = parts.length;
        const rows = type === 'drawer' ? drawerRows(height - plinth) : 1;
        const rowH = (bodyH - 2 * t) / rows;
        for (let r = 0; r < rows; r++) {
          const y = plinth + t + rowH * (r + .5);
          box(cx, y, d / 2 - .012, cw - gap, rowH - gap, .024, tint(linen), .005);
          const bar = type === 'drawer';
          box(cx + (bar ? 0 : (i % 2 ? -1 : 1) * (cw / 2 - .045)), y, d / 2 + .004,
            bar ? Math.min(.22, cw * .55) : .015, bar ? .014 : Math.min(.34, bodyH * .3), .014, bronze, 0);
        }
        if (openScale && type === 'door') {
          // Rotate at the hinge in physical metres, even on a resized cabinet.
          const side = i % 2 ? 1 : -1;
          const pivot = cx + side * (cw - gap) / 2;
          const { x, z } = openScale;
          for (const part of parts.slice(start)) {
            part.translate(-pivot,0,-d/2).scale(x,1,z).rotateY(side*1.29)
              .scale(1/x,1,1/z).translate(pivot,0,d/2);
          }
        }
      });
      break;
    }
    case 'bed_double':
      box(0, .2, 0, w, .35, d, oak, .045);
      box(0, .45, -.965, w, .9, .12, tint(0xc7ac93), .05);
      box(0, .43, .06, w - .04, .23, d - .14, chalk, .085);
      box(0, .52, .4, w, .21, 1.27, tint(0xd4cab8), .095);
      box(0, .61, .72, w, .07, .36, 0xaab6a4, .034);
      for (const x of [-.42, .42]) box(x, .61, -.63, .73, .21, .45, chalk, .102, .21);
      break;
    case 'floor_lamp':
      cylinder(0, .024, 0, .17, .048, bronze);
      cylinder(0, .69, 0, .014, 1.36, bronze);
      cylinder(0, 1.45, 0, .14, .3, tint(0xffe1a9), .2);
      cylinder(0, 1.608, 0, .04, .018, bronze);
      break;
    case 'cat_tree':
      box(0, .037, 0, w, .074, d, tint(oak), .028);
      for (const [x, y, z] of [[-.15, .45, .09], [.15, .92, -.09], [-.13, 1.39, -.1]]) {
        cylinder(x, y / 2, z, .057, y, 0xcab08c);
        cylinder(x, y, z, .205, .055, tint(oak));
        cylinder(x, y + .045, z, .19, .04, linen);
      }
      cylinder(-.13, 1.48, -.1, .205, .055, tint(oak));
      cylinder(-.13, 1.514, -.1, .18, .015, linen);
      break;
    case 'plant':
      cylinder(0, .17, 0, .19, .34, tint(0xe3dcca), .14);
      cylinder(0, .34, 0, .17, .018, bronze);
      for (let i = 0; i < 9; i++) {
        const a = i * 2.4, y = .6 + i * .06;
        const leaf = new THREE.SphereGeometry(1, 12, 8).scale(.105, .023, .205);
        leaf.rotateX(-.22 - .07 * i).rotateY(a);
        add(leaf, [0x668a69, 0x829e71, 0x4d7a62][i % 3], .15 * Math.sin(a), y, .15 * Math.cos(a));
        cylinder(0, (y + .3) / 2, 0, .009, y - .3, 0x617956);
      }
      break;
    default: throw new Error('未知家具模型 ' + id);
  }
  const geometry = mergeGeometries(parts);
  geometry.computeBoundingBox();
  const size = geometry.boundingBox!.getSize(new THREE.Vector3());
  if (!openScale) geometry.center().scale(w / size.x, h / size.y, d / size.z).translate(0, h / 2, 0);
  return new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ vertexColors: true }));
}
