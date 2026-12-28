import * as THREE from 'three';
import type { RoomData } from '../types/house';

export type HomeLighting = 'tour' | 'smart' | 'staging' | 'blueprint' | null;

// Keep the pools of light fixed in the apartment as the user orbits.
// x/z are the sofa, dining table and bedside positions on the original plan.
const originalPools = [
  { room: 'living', x: 3.65, z: -2.7, radius: 2.15, power: 1.57 },
  { room: 'living', x: -.6, z: -2.7, radius: 1.72, power: .96 },
  { room: 'master_bedroom', x: 1.114, z: -7.56, radius: .96, power: .72 },
  { room: 'master_bedroom', x: 3.65, z: -7.56, radius: .96, power: .72 },
];

// Reading shelf, desk, worktops and washbasins in the same coordinates as fittings.ts.
const accents: Record<string, [x: number, z: number, radius: number]> = {
  bedroom_b: [-5.05, -5.57, 1.65],
  study: [4.03, .82, 1.62],
  kitchen: [-3.6, .04, 1.42],
  balcony_living: [-4.7, -1.9, 1.51],
  entry: [.44, .08, 1.16],
  bath_main: [-.73, -7.1, 1.15],
  bath_second_dry: [-2.02, -4.99, .8],
  bath_second_wet: [-2.24, -6.04, .85],
};

const lighting = `
  varying vec3 vHome;
  uniform vec4 pools[4];
  float warmth(vec3 p) {
    float sum = 0.0;
    for (int i = 0; i < 4; i++) {
      vec2 d = (p.xz - pools[i].xy) / pools[i].z;
      sum += pools[i].w * exp(-dot(d,d));
    }
    return sum;
  }
`;

// Derivatives keep the grid and wall edges legible at any zoom or pixel ratio.
// Both paper and floor read the same world coordinates (metres), even when panned.
const grid = `
  float rule(vec2 coord) {
    vec2 units = abs(fract(coord - .5) - .5) / max(fwidth(coord), vec2(.0001));
    return 1. - smoothstep(.0, 1.1, min(units.x, units.y));
  }
  float gridInk(vec2 p) {
    return .38 * rule(p*2.) + .62 * rule(p);
  }
`;

function createPlanPaper() {
  const paper = new THREE.Mesh(new THREE.PlaneGeometry(160, 160), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    vertexShader: `
      varying vec2 p;
      varying vec2 screen;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.);
        p = world.xz;
        gl_Position = projectionMatrix * viewMatrix * world;
        screen = gl_Position.xy / gl_Position.w;
      }`,
    fragmentShader: grid + `
      varying vec2 p;
      varying vec2 screen;
      void main() {
        float fade = 1. - smoothstep(.76, 1., max(abs(screen.x), abs(screen.y)));
        gl_FragColor = vec4(.23,.50,.86,gridInk(p)*.16*fade);
        #include <colorspace_fragment>
      }`,
  }));
  paper.name = 'PlanGrid';
  paper.rotation.x = -Math.PI / 2;
  paper.position.y = -.28;
  paper.visible = false;
  return paper;
}

function createPlanWall() {
  return new THREE.ShaderMaterial({
    vertexShader: `
      varying vec2 vEdge;
      void main() {
        vEdge = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec2 vEdge;
      void main() {
        vec2 inset = min(vEdge, 1.-vEdge) / max(fwidth(vEdge),vec2(.0001));
        float edge = 1. - smoothstep(.55,1.55,min(inset.x,inset.y));
        gl_FragColor = vec4(mix(vec3(.10,.22,.42),vec3(.54,.78,1.),edge),1.);
        #include <colorspace_fragment>
      }`,
  });
}

export function createHomeView(scene: THREE.Scene, walls: THREE.Group, floors: THREE.Group, windows: THREE.Group,
  project?: { rooms: RoomData[]; centerX: number; centerZ: number; height: number }) {
  function roomLight(room: RoomData) {
    const [x,,z] = room.cameraIso.target;
    return { room: room.id, x,z, radius: 1.85, power: .94 };
  }
  const pools = project ? originalPools.map((_,i) => project.rooms[i] ? roomLight(project.rooms[i])
    : { room:'',x:0,z:0,radius:1,power:0 }) : originalPools;
  const day = scene.children.filter(child => child instanceof THREE.Light);
  const night = new THREE.Group();
  const key = new THREE.DirectionalLight(0x9aaeff, .66);
  key.position.set(-5, 8, -4);
  const fill = new THREE.HemisphereLight(0x748ad8, 0x6d77a2, .86);
  night.add(fill, key);
  const lamps = pools.map(({ power }) => {
    const lamp = new THREE.PointLight(0xffe5d1, power * 15);
    night.add(lamp);
    return lamp;
  });
  night.visible = false;
  scene.add(night);
  const lights = { value: pools.map(p => new THREE.Vector4(p.x, p.z, p.radius, p.power)) };
  const wallCenter = { value: new THREE.Vector2(-.7, -2.86) };
  const enabled = { value: false };
  const editing = { value: false }, plan = { value: false };
  const paper = createPlanPaper(), blueprintWall = createPlanWall();
  scene.add(paper);

  // Use the existing asynchronously loaded parquet, tile and contact-shadow maps.
  const materials = new Set<THREE.MeshBasicMaterial>();
  for (const mesh of floors.children) {
    if (mesh instanceof THREE.Mesh && mesh.material instanceof THREE.MeshBasicMaterial) materials.add(mesh.material);
  }
  for (const material of materials) {
    material.onBeforeCompile = shader => {
      shader.uniforms.homeView = enabled;
      shader.uniforms.staging = editing;
      shader.uniforms.blueprint = plan;
      shader.uniforms.pools = lights;
      shader.vertexShader = 'varying vec3 vHome;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        vHome = (modelMatrix * vec4(position,1.0)).xyz;
      `);
      shader.fragmentShader = lighting + grid + 'uniform bool homeView, staging, blueprint;\n' + shader.fragmentShader.replace('#include <opaque_fragment>', `
        if (blueprint) {
          float level = dot(outgoingLight, vec3(.3,.55,.15));
          vec3 ink = vec3(.010,.028,.074) + vec3(.024,.068,.123) * level;
          outgoingLight = ink + gridInk(vHome.xz) * vec3(.036,.083,.14);
        } else if (homeView) {
          float lit = warmth(vHome);
          float value = dot(outgoingLight, vec3(.3,.55,.15));
          vec3 parquet = mix(outgoingLight, vec3(value), staging ? .67 : .86);
          outgoingLight = staging
            ? parquet * (vec3(.13,.18,.34) + lit * vec3(1.66,1.16,.83))
            : parquet * (vec3(.066,.082,.187) + lit * vec3(2.5,1.84,1.44));
        }
        #include <opaque_fragment>
      `);
    };
  }

  // The near walls behave like smoked glass, with a fine lit edge on the cut.
  const glass = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { pools: lights, wallCenter, wallHeight: { value:project?.height ?? 2.8 }, solidWall: { value: false }, tourLighting: enabled, staging: editing },
    vertexShader: `
      varying vec3 vHome;
      varying vec3 vNormalWorld;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vHome = world.xyz;
        vNormalWorld = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: lighting + `
      varying vec3 vNormalWorld;
      uniform bool solidWall;
      uniform bool tourLighting;
      uniform bool staging;
      uniform vec2 wallCenter;
      uniform float wallHeight;
      void main() {
        vec3 n = vNormalWorld;
        vec2 offset = vHome.xz - wallCenter;
        float back = smoothstep(.7, 4.0, -dot(offset,n.xz));
        float y = clamp(vHome.y / wallHeight, 0.0, 1.0);
        float rim = (1.0 - abs(n.y)) * smoothstep(.975, .999, y);
        vec3 color = mix(vec3(.047,.055,.138),vec3(.145,.18,.37), y);
        color *= (.65 + .35 * abs(n.z)) * (1.0 - .51 * back);
        if (tourLighting) color += vec3(1.,.68,.51) * warmth(vHome) * (.82 - .74*y);
        color += vec3(.33,.39,.58) * rim + .065 * max(n.y,0.0);
        gl_FragColor = vec4(color, solidWall ? 1.0 : mix(staging ? .21 : .33, .96, max(back,rim)));
        #include <colorspace_fragment>
      }
    `
  });
  // Tint only the existing window panes. UV space keeps the
  // gathered fabric attached to each window at every orbit angle.
  const pane = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      void main() {
        float x = abs(vUv.x - .5);
        float y = vUv.y;
        float curtain = smoothstep(.345,.357,x);
        float pixel = fwidth(x);
        float pleat = .52 + .27 * sin(126.0*x) * (1.0 - smoothstep(.012,.033,pixel));
        vec3 sky = mix(vec3(.051,.073,.175), vec3(.009,.013,.049), y);
        vec3 fabric = vec3(.52,.62,.92) * pleat * (.74 + .26*y);
        gl_FragColor = vec4(mix(sky, fabric, curtain), .64 + .28 * curtain);
        #include <colorspace_fragment>
      }
    `
  });
  pane.forceSinglePass = true;
  const surfaces = new Map<THREE.Mesh, { original: THREE.Material; night: THREE.Material; plan: THREE.Material }>();
  for (const mesh of walls.children) {
    if (mesh instanceof THREE.Mesh) surfaces.set(mesh, { original: mesh.material, night: glass, plan: blueprintWall });
  }
  windows.traverse(mesh => {
    if (mesh instanceof THREE.Mesh && mesh.material.transparent) {
      surfaces.set(mesh, { original: mesh.material, night: pane, plan: mesh.material });
    }
  });
  return (mode: HomeLighting, solid: boolean, room?: RoomData) => {
    // Smart mode shares the glass shell but owns all room illumination.
    plan.value = paper.visible = mode === 'blueprint';
    editing.value = mode === 'staging';
    enabled.value = night.visible = mode === 'tour' || editing.value;
    // A neutral fill keeps furniture finishes distinct outside the warm pools.
    fill.color.setHex(editing.value ? 0xc6d4ff : 0x748ad8);
    fill.groundColor.setHex(editing.value ? 0x9c97a6 : 0x6d77a2);
    fill.intensity = editing.value ? 1.48 : .86;
    const focus = mode === 'tour' ? room : undefined;
    const [cx, , cz] = room?.cameraIso.target ?? [project?.centerX ?? -.7, 0, project?.centerZ ?? -2.86];
    wallCenter.value.set(cx, cz);
    // Reuse a bedside lamp in rooms outside the overview pools. Walls, floors
    // and furniture must agree on the position and strength of each light.
    const accent = focus && (project ? (!pools.some(p => p.room === focus.id) && [cx,cz,1.85]) : accents[focus.id]);
    const accentPower = focus?.floor.material === 'tile_cream' ? .56 : .88;
    const intensity = editing.value ? 8 : focus ? 10 : 15;
    lamps.forEach((lamp, i) => {
      const source = pools[i];
      const pool = lights.value[i];
      if (accent && i === lamps.length - 1) {
        const [x, z, radius] = accent;
        pool.set(x, z, radius, accentPower);
        lamp.position.set(x, 2.05, z);
        lamp.distance = Math.max(2.6, radius * 2.4);
      } else {
        const gain = !focus ? 1 : source.room === focus.id ? .85 : .18;
        pool.set(source.x, source.z, source.radius, source.power * gain);
        lamp.position.set(source.x, source.radius > 1.5 ? 2.15 : 1.65, source.z);
        lamp.distance = source.radius * 2.5;
      }
      lamp.intensity = pool.w * intensity;
    });
    for (const light of day) light.visible = !night.visible;
    glass.transparent = !solid;
    glass.depthWrite = solid;
    glass.uniforms.solidWall.value = solid;
    for (const [mesh, finish] of surfaces)
      mesh.material = plan.value ? finish.plan : mode ? finish.night : finish.original;
  };
}
