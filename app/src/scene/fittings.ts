import * as THREE from 'three';
import { footprint } from './furnitureStaging';

// Indicative built-ins from the layout, in metres. A separate layer keeps saved plans
// and editable GLBs intact. Bake all the static parts into one vertex-coloured mesh.
export function makeFittings(obstacles?: THREE.Vector2[][]) {
  const positions: number[] = [], normals: number[] = [], colors: number[] = [], indices: number[] = [];
  const box = new THREE.BoxGeometry();
  const disc = new THREE.CylinderGeometry(.5, .5, 1, 24);
  const color = new THREE.Color();
  function part(x: number, z: number, bottom: number, width: number, depth: number, h: number, tint: number, shape: THREE.BufferGeometry = box) {
    // Keep the solid bodies for the walk camera before the meshes are merged.
    if(obstacles && bottom<1.65 && bottom+h>.38 && width>.23 && depth>.18)
      obstacles.push(footprint({x,z,w:width,d:depth,rotY:0}));
    const { position, normal } = shape.attributes;
    const offset = positions.length / 3;
    color.setHex(tint);
    for (let i = 0; i < position.count; i++) {
      positions.push(x + position.getX(i) * width, bottom + (position.getY(i) + .5) * h, z + position.getZ(i) * depth);
      normals.push(normal.getX(i), normal.getY(i), normal.getZ(i));
      const shade = position.getY(i) < 0 ? .74 : 1;
      colors.push(color.r * shade, color.g * shade, color.b * shade);
    }
    for (const idx of shape.index!.array) indices.push(idx + offset);
  }
  const oak = 0xc9a480, white = 0xf5f0e6, stone = 0xe7ded2, slate = 0x394758, sage = 0x849c97;
  function cabinet(x: number, z: number, width: number, depth: number, n: number, height = .86, finish = sage) {
    part(x, z, 0, width - .06, depth - .06, .11, slate);
    part(x, z, .1, width - .04, depth - .04, height - .17, 0x655951);
    const w = (width - .04) / n;
    for (let i = 0; i < n; i++) part(x + w * (i + .5 - n / 2), z, .11, w - .014, depth - .02, height - .2, finish);
    part(x, z, height - .06, width, depth, .06, stone);
  }
  // Kitchen worktop, sink and hob. Leave the corner structural pier clear.
  cabinet(-3.29, .62, 2.6, .55, 5);
  cabinet(-5.18, .62, .62, .55, 1);
  cabinet(-5.18, .015, .64, .71, 1);
  part(-5.14, .01, .86, .43, .57, .01, slate);
  part(-5.14, .01, .87, .37, .51, .008, 0x9eafbb);
  part(-5.415, .01, .86, .037, .037, .24, slate);
  part(-5.34, .01, 1.08, .185, .037, .024, slate);
  part(-3.06, .665, .86, .71, .42, .022, slate);
  for (const x of [-3.22, -2.9]) {
    part(x, .665, .882, .225, .225, .01, 0xa7b0be, disc);
    part(x, .665, .892, .19, .19, .01, 0x1f2734, disc);
  }
  // Utility cabinets, refrigerator, preparation counter and peninsula.
  cabinet(-5.56, -2.89, 1.46, .53, 3, 1.94, oak);
  part(-4.42, -2.89, .02, .72, .57, 1.88, 0xa4afb6);
  part(-4.42, -2.597, .06, .715, .025, .66, stone);
  part(-4.42, -2.597, .75, .715, .025, 1.14, stone);
  cabinet(-2.93, -2.96, 2.22, .395, 4, .85, oak);
  cabinet(-5.21, -1.07, 2.22, .59, 4, .88, white);
  cabinet(-3.31, -.985, 1.51, .39, 3, .84, oak);
  part(-3.31, -1.1, .84, 1.51, .62, .06, stone);

  // Vanity units and bathroom fittings.
  function basin(x: number, z: number, width: number, depth: number) {
    cabinet(x, z, width, depth, 2, .8, oak);
    part(x, z, .8, .44, .35, .095, white, disc);
    part(x, z, .895, .37, .28, .006, 0xc0ced4, disc);
    part(x, z - .195, .8, .032, .035, .235, slate);
  }
  basin(-.92, -7.63, 1.04, .51);
  basin(-1.71, -4.97, .52, .75);
  part(-1.038, -6.438, .38, .084, .286, .596, white);
  part(-.91, -6.438, .349, .312, .284, .17, white, disc);
  for (let i=0;i<9;i++) part(.58,-7.015,.802+i*.092,.024,.685,.024,slate);
  part(.534,-6.913,.862,.052,.281,.514,sage);
  part(.04, -7.54, 0, .38, .61, .44, white, disc);
  part(.04, -7.81, 0, .42, .16, .74, white);
  part(-1.81, -5.935, .006, .55, .39, .04, white);
  part(-1.81, -5.935, .046, .34, .16, .006, 0xa0afbd, disc);

  // Entry, bedroom storage and the two-place study desk.
  cabinet(.76, .79, 1.21, .31, 3, .91, oak);
  cabinet(2.39, -4.96, 3.18, .54, 6, .84, stone);
  cabinet(3.22, 2.06, 1.8, .32, 4, .85, oak);
  part(4.711, .633, .71, .648, 2.403, .075, oak);
  for (const z of [-.46, .85, 1.766]) part(4.71, z, 0, .55, .12, .71, white);
  // Window bench and a recessed reading shelf in the second bedroom.
  const linen = 0xeee4d1, brass = 0xb69a68;
  const books = [sage, linen, 0xb58366, white, 0x687983, 0xe1cda4];
  function shelf(x: number, z: number, bottom: number) {
    for (let i = 0; i < books.length; i++)
      part(x + i * .049, z, bottom, .042, .155, .17 + (i % 3) * .028, books[i]);
  }
  function planter(x: number, z: number, y: number) {
    part(x, z, y, .15, .15, .15, white, disc);
    for (let i = 0; i < 5; i++) {
      const a = i * Math.PI * .4;
      part(x + .052 * Math.cos(a), z + .052 * Math.sin(a), y + .14, .072, .074, .11 + .035 * (i % 3),
        i % 2 ? 0x628166 : 0x90a77c, disc);
    }
  }
  cabinet(-5.21, -6.31, 2.19, .42, 4, .53, oak);
  part(-5.21, -6.31, .53, 2.15, .4, .1, sage);
  for (const y of [1.1, 1.59]) {
    part(-5.2, -6.407, y, 1.86, .22, .035, oak);
    shelf(y > 1.5 ? -5.91 : -5.08, -6.39, y + .035);
  }
  planter(-4.47, -6.39, 1.625);
  part(-3.85, -6.24, 0, .56, .53, 1.88, oak);
  for (const x of [-3.985, -3.715]) part(x, -5.965, .085, .26, .03, 1.78, white);

  // Wall-mounted screen, a pair of reading sconces and a small entry tray.
  part(3.86,-4.20,.008,.541,.397,.019,sage);
  part(3.86,-4.299,.027,.297,.207,.327,white);
  for (const x of [3.727,3.993]) part(x,-4.096,.028,.17,.17,.056,white,disc);
  part(1.45, -4.407, .69, 1.3, .055, .744, slate);
  part(1.45, -4.374, .715, 1.25, .016, .694, 0x637480);
  for (const x of [1.114, 3.65]) {
    part(x, -7.91, 1.18, .08, .075, .13, brass);
    part(x, -7.83, 1.22, .045, .18, .04, brass);
    part(x, -7.74, 1.028, .18, .18, .2, 0xffe3ac, disc);
  }
  part(.48, .79, .91, .28, .16, .028, brass, disc);
  planter(1.19, .79, .91);
  // Desk accessories, cable grommets, notebook and pen holder.
  for (const z of [.13, 1.5]) {
    part(4.945, z, .785, .06, .06, .006, slate, disc);
    part(4.78, z, .785, .16, .29, .024, slate);
    part(4.78, z, .809, .038, .06, .24, slate);
    part(4.78, z, .946, .035, .59, .343, slate);
    part(4.756, z, .958, .014, .566, .321, 0x809497);
    part(4.535, z, .785, .14, .38, .016, white);
  }
  part(4.64, .827, .786, .26, .19, .032, sage);
  planter(4.78, 2, .785);
  shelf(2.52, 2.05, .85);

  // Bath mirrors, rail, mixer, wall-mounted shower and floor drain.
  part(-.92, -7.928, 1.02, .77, .045, .84, brass);
  part(-.92, -7.898, 1.045, .72, .02, .79, 0xb4c7cc);
  part(-1.423, -4.97, 1.02, .036, .57, .76, 0xb4c7cc);
  part(-2.32, -6.37, .91, .03, .03, 1.2, slate);
  part(-2.32, -6.37, .9, .28, .06, .05, slate);
  part(-2.32, -6.25, 2.08, .028, .26, .032, slate);
  part(-2.32, -6.13, 2.05, .222, .222, .035, slate, disc);
  part(-1.665, -5.81, .004, .12, .12, .008, slate);
  part(-2.57, -7.33, .004, .022, 1.07, .021, slate);
  part(-2.57, -7.33, .021, .019, 1.07, .44, 0xbad0d0);
  // Coffee niche, kitchen prep board, storage jars and a bench herb pot.
  part(-3.55, -2.96, .85, .33, .27, .32, slate);
  part(-3.55, -2.816, .895, .29, .033, .182, 0x596263);
  part(-3.55, -2.715, .85, .32, .17, .028, slate);
  part(-3.55, -2.71, .878, .1, .1, .09, white, disc);
  planter(-2.05, -2.96, .85);
  part(-2.41, .63, .86, .39, .28, .028, oak);
  for (const x of [-4.38, -4.22, -4.06]) {
    part(x, .79, .86, .119, .119, .174, white, disc);
    part(x, .79, 1.034, .12, .12, .023, oak, disc);
  }
  planter(-5.96, -1.1, .88);
  const geometry = new THREE.BufferGeometry();
  for (const [key, values] of Object.entries({ position: positions, normal: normals, color: colors }))
    geometry.setAttribute(key, new THREE.Float32BufferAttribute(values, 3));
  geometry.setIndex(indices);
  const fittings = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ vertexColors: true }));
  fittings.name = 'Fittings';
  return fittings;
}
