import * as THREE from 'three';
import type { HouseData, RoomData } from '../types/house';
import { solarPosition, type SunSettings } from './solarMath';
import { generateParquetTextures, generateTileTextures } from './textures';
import type { DetailLayer } from './roomDetails';
import { createRoomMirror } from './roomMirror';
import { createSunShadow } from './sunShadow';
import { createIndirectLight, fixtureSegments } from './indirectLight';
import { daylightShader, lightingPass, type Receiver } from './daylightShader';
export { solarPosition, type SunSettings } from './solarMath';
export type FloorSample = 'original' | 'oak' | 'walnut' | 'tile';

const roughness:Readonly<Record<string,number>>={
  'Natural oak':.64,Linen:.94,Porcelain:.38,'Glazed ceramic':.19,'Kitchen worktop':.32,Brushed:.28,Satin:.71,
};

export function createDaylight(scene: THREE.Scene, house: HouseData, floors: THREE.Group,
  sun: THREE.DirectionalLight, sky: THREE.HemisphereLight, receivers: THREE.Object3D[] = []) {
  const walls = scene.getObjectByName('Walls');
  const original = {
    sun: sun.color.clone(), sunPower: sun.intensity, direction: sun.position.clone(),
    sky: sky.color.clone(), ground: sky.groundColor.clone(), fill: sky.intensity,
  };
  const tiled=new Set(house.rooms.filter(room=>room.floor.material==='tile_cream').map(room=>'Floor_'+room.id));
  const openings=scene.getObjectByName('Openings');
  const detailed=scene.getObjectByName('RoomDetails') as DetailLayer|undefined;
  const fixtures=Array.from({length:3},()=>new THREE.Vector4());
  const compact=window.matchMedia('(pointer: coarse)').matches ||
    ((navigator as Navigator & {deviceMemory?:number}).deviceMemory ?? 8)<=4;
  // The exterior door lives in the lazily created interior shell, not in
  // the GLB fittings or the window frames. Match the original opening only.
  const entrance=detailed && house.openings.find(op=>op.id==='d_entrance');
  let panel:THREE.Mesh|undefined;
  function bindEntrance(){
    if(!entrance)return;
    if(!panel)scene.traverseVisible(obj=>{
      if(!(obj instanceof THREE.Mesh && obj.geometry instanceof THREE.BoxGeometry &&
        obj.material instanceof THREE.MeshLambertMaterial))return;
      const {width,height}=obj.geometry.parameters;
      const [x,z]=entrance.center;
      if(obj.position.x===x && obj.position.z===z && width===entrance.width && height===entrance.top-entrance.sill)
        panel=obj;
    });
    if(!panel)return;
    if(!active.has(panel))bind(panel,'furnishing');
    // The model supplies the same grain used on the entrance cabinetry.
    const mat=panel.material;
    if(mat instanceof THREE.MeshLambertMaterial && !mat.map && detailed){
      const oak=detailed.getObjectByName('builtins_high_entry_Natural_oak');
      if(oak instanceof THREE.Mesh && oak.material.map){
        mat.map=oak.material.map;
        mat.needsUpdate=true;
      }
    }
  }
  let outside=false;
  function releaseOutside(){
    if(!outside)return;
    const leaves=detailed?.getObjectByName('Courtyard foliage');
    if(leaves instanceof THREE.Mesh)leaves.material.map?.dispose();
    outside=false;
  }
  let mirror:ReturnType<typeof createRoomMirror>|undefined;
  let shadow: ReturnType<typeof createSunShadow> | undefined;
  let field: ReturnType<typeof createIndirectLight> | undefined;
  let enabled=false;
  let focused:RoomData|undefined;
  const ambient = new THREE.Color(), direct = new THREE.Color(), tint = new THREE.Color();
  const ray = new THREE.Vector3();
  const windowsAtNight = new THREE.Color();
  type Finish = THREE.MeshBasicMaterial | THREE.MeshLambertMaterial | THREE.MeshStandardMaterial;
  const replacements = new WeakMap<Finish,Finish>();
  const active = new Map<THREE.Mesh,Finish>();
  function bind(mesh: THREE.Object3D, kind: Receiver) {
    if (!(mesh instanceof THREE.Mesh)) return;
    if(mesh.material.name==='Shower glass')kind='glass';
    if(mesh.material.name==='Leaves' || mesh.material.name==='Courtyard' ||
      mesh.material.name==='Distant windows')kind='outlook';
    if (kind === 'furnishing'||kind==='outlook' ? !(mesh.material instanceof THREE.MeshLambertMaterial || mesh.material instanceof THREE.MeshStandardMaterial)
      : !(mesh.material instanceof THREE.MeshBasicMaterial)) return;
    const base: Finish = mesh.material;
    const cached = replacements.get(base);
    const finish = cached ?? base.clone();
    if (!cached) {
      const door=mesh===panel;
      // The original floor textures arrive asynchronously. Custom cabinets
      // may be discarded and rebuilt with a new material between sessions.
      if (kind === 'floor') finish.onBeforeRender = () => {
        finish.map = base.map;
        finish.color.copy(base.color);
      };
      base.addEventListener('dispose', () => finish.dispose());
      finish.customProgramCacheKey = () => 'day-'+(door?'entry':kind)+(compact?'-small':'');
      if(finish instanceof THREE.MeshStandardMaterial && finish.name.startsWith('Panel light')) {
        finish.emissive=tint;
        finish.emissiveIntensity=2.8;
      }
      if(finish instanceof THREE.MeshStandardMaterial && finish.name==='Distant windows')
        finish.emissive=windowsAtNight;
      const glaze=kind==='floor' && tiled.has(mesh.name) || finish.name==='Shower glass';
      const standard=finish instanceof THREE.MeshStandardMaterial;
      if(standard){
        if(Object.hasOwn(roughness,finish.name))finish.roughness=roughness[finish.name];
        if(finish.name==='Brushed')finish.metalness=.79;
      }
      finish.onBeforeCompile = shader => {
        const weave=finish.name==='Linen';
        const oak=finish.name==='Natural oak';
        const stone=finish.name==='Kitchen worktop'||finish.name==='Porcelain';
        Object.assign(shader.uniforms, shadow!.uniforms, {
          finishScale:{value:door ? new THREE.Vector2(1.2,1.8) : weave ? new THREE.Vector2(1.95,1.95) : oak ? new THREE.Vector2(.72,1.24)
            : stone ? new THREE.Vector2(.43,.59) : new THREE.Vector2(1,1)},
          stone:{value:stone?1:0},fabric:{value:weave ? 1 : 0},glaze:{value:glaze?1:0},
          dayAmbient:{value:ambient},dayBeam:{value:direct},lampTint:{value:tint},
          sunRay:{value:ray},fixtures:{value:fixtures},skyBounds:{value:field!.map},skyMap:{value:field!.texture},
        });
        shader.vertexShader = 'uniform vec2 finishScale; varying vec3 daylightWorld, surfaceNormal;\n' + shader.vertexShader
          .replace('#include <begin_vertex>',`
            #include <begin_vertex>
            #ifdef USE_MAP
              vMapUv *= finishScale;
              ${door?'vMapUv=vMapUv.yx;':''}
            #endif
            daylightWorld = (modelMatrix*vec4(position,1.)).xyz;
            surfaceNormal = inverseTransformDirection(normalMatrix*normal,viewMatrix);
          `);
        if(standard)shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`
          #include <map_fragment>
          #ifdef USE_MAP
            if(stone>.5){
              // Retain the supplied image but break the repeating vein with
              // a second, rotated sample in the same metric UV space.
              vec3 crossGrain=texture2D(map,vec2(vMapUv.y,-vMapUv.x)*1.67+.23).rgb;
              diffuseColor.rgb=diffuse*mix(sampledDiffuseColor.rgb,crossGrain,.27);
              diffuseColor.rgb=mix(diffuseColor.rgb,diffuse,.39);
            }
          #endif
        `).replace('#include <roughnessmap_fragment>',`
          #include <roughnessmap_fragment>
          #ifdef USE_MAP
            roughnessFactor=clamp(roughnessFactor+(.86-sampledDiffuseColor.g)*.21,.2,1.);
          #endif
        `);
        shader.fragmentShader = (detailed && kind==='wall'?'#define ORIGINAL_WALLS\n':'') + (compact?'#define SMALL_SUN_MAP\n':'') + daylightShader + shader.fragmentShader.replace('#include <opaque_fragment>',
          lightingPass(kind,standard)+'\n#include <opaque_fragment>');
      };
      replacements.set(base,finish);
    }
    active.set(mesh,base);
    mesh.material = finish;
  }

  // Non-default models can finish loading after entering the sunlight view.
  for (const root of receivers) {
    root.addEventListener('childadded', ({child}) => {
      if (enabled) child.traverse(mesh => bind(mesh,'furnishing'));
    });
    root.addEventListener('childremoved', ({child}) => {
      if (!enabled) return;
      child.traverse(mesh => {
        if (!(mesh instanceof THREE.Mesh)) return;
        const base = active.get(mesh);
        if (base) mesh.material = base;
        active.delete(mesh);
      });
    });
  }

  // Samples use the same light map and projection shader as the installed surface.
  // The original materials are shared by rooms and must never be recoloured in place.
  const samples = new Map<FloorSample,THREE.MeshBasicMaterial>();
  let sampled: THREE.Mesh | undefined;
  function sampleRoom(room:RoomData|undefined, sample: FloorSample) {
    if(sampled) {
      sampled.material=replacements.get(active.get(sampled)!)!;
      sampled=undefined;
    }
    if(!room || sample==='original')return;
    const mesh=floors.getObjectByName('Floor_'+room.id);
    if(!(mesh instanceof THREE.Mesh) || !active.has(mesh))return;
    let preview=samples.get(sample);
    if(!preview) {
      const original=mesh.material as THREE.MeshBasicMaterial;
      preview=original.clone();
      preview.onBeforeCompile=(shader,renderer)=>{
        original.onBeforeCompile(shader,renderer);
        shader.uniforms.glaze.value=sample==='tile'?1:0;
      };
      preview.customProgramCacheKey=original.customProgramCacheKey;
      preview.map=sample==='tile'?generateTileTextures():generateParquetTextures();
      preview.map.anisotropy=4;
      preview.color.setHex(sample==='walnut'?0x966446:sample==='oak'?0xfff4e6:0xffffff);
      samples.set(sample,preview);
    }
    sampled=mesh;
    mesh.material=preview;
  }

  function update(settings: SunSettings|null, room?: RoomData, sample:FloorSample='original') {
    if (!settings) {
      if (!enabled) return;
      sampleRoom(undefined,'original');
      enabled = false;
      releaseOutside();
      view=undefined;
      mirror?.release();
      shadow?.release();
      field?.texture.dispose();
      for (const [mesh,base] of active) {
        if (mesh.material === replacements.get(base)) mesh.material = base;
      }
      active.clear();
      sun.color.copy(original.sun);
      sun.position.copy(original.direction);
      sun.intensity = original.sunPower;
      sky.color.copy(original.sky);
      sky.groundColor.copy(original.ground);
      sky.intensity = original.fill;
      return;
    }
    if (!enabled) {
      shadow ??= createSunShadow(house,receivers,compact);
      field ??= createIndirectLight(house,!!detailed);
      openings?.traverse(obj=>{
        if(obj instanceof THREE.Mesh)bind(obj,obj.material.transparent?'glass':'furnishing');
      });
      for (const floor of floors.children) bind(floor,'floor');
      for (const wall of walls?.children ?? []) bind(wall,'wall');
      for (const root of receivers) root.traverse(mesh => bind(mesh,'furnishing'));
      enabled = true;
    }
    // An unrelated tour camera update can reapply the original wall material.
    for (const [mesh,base] of active) {
      if (mesh.material === base) mesh.material = replacements.get(base)!;
    }
    sampleRoom(room,sample);
    const pos = solarPosition(settings);
    ray.set(pos.x,pos.y,pos.z);
    focused=room;
    mirror?.invalidate();
    const day = THREE.MathUtils.smoothstep(pos.altitude,-6,16);
    const noon = THREE.MathUtils.smoothstep(pos.altitude,0,55);
    const beam = THREE.MathUtils.smoothstep(pos.altitude,0,12);
    const level = THREE.MathUtils.clamp(settings.lamp,0,1);
    const warmth = THREE.MathUtils.clamp((settings.warmth-2700)/3800,0,1);
    const bulb = new THREE.Color(0xffbf80).lerp(new THREE.Color(0xf1f6ff),warmth);
    tint.copy(bulb).multiplyScalar(level);
    windowsAtNight.setHex(0xffc180).multiplyScalar(.84*(1-day));
    sun.position.copy(ray).multiplyScalar(20).add(sun.target.position);
    sun.color.setHex(0xffb777).lerp(new THREE.Color(0xfffaf2),noon);
    direct.copy(sun.color).multiplyScalar(2.16*beam);
    sun.intensity = Math.PI*2.16*beam;
    sky.color.setHex(0x7793ce).lerp(new THREE.Color(0xfffaff),day);
    sky.groundColor.setHex(0x3e5075).lerp(new THREE.Color(0xbdb7ac),day);
    sky.intensity = .20 + 2.35*day + level*.38;
    ambient.setRGB(.042,.074,.155).lerp(new THREE.Color(.49,.565,.67),day);
    ambient.multiplyScalar(.88+.18*noon);
  }

  let baseReady=false, modelReady=false;
  let view:{renderer:THREE.WebGLRenderer,eye:THREE.PerspectiveCamera}|undefined;
  // Submit related shader links together. Issuing them one at a time on
  // first draw makes every material wait for the previous program.
  function compileRoom(renderer:THREE.WebGLRenderer, camera:THREE.Camera, pending?:THREE.Group){
    const group=new THREE.Group();
    const seen=new Set<THREE.Material>();
    function collect(obj:THREE.Object3D){
      if(!(obj instanceof THREE.Mesh) || seen.has(obj.material))return;
      seen.add(obj.material);
      group.add(new THREE.Mesh(obj.geometry,obj.material));
    }
    scene.traverseVisible(collect);
    if(pending)for(const child of pending.children)child.traverseVisible(collect);
    renderer.compile(group,camera,scene);
  }

  function compileView(renderer:THREE.WebGLRenderer,eye:THREE.PerspectiveCamera,pending?:THREE.Group){
    bindEntrance();
    const withModel=!!pending || !!detailed?.visible;
    if(withModel)mirror?.compile(renderer,eye,focused?.id??'',(r,c)=>compileRoom(r,c,pending));
    compileRoom(renderer,eye,pending);
    baseReady=true;
    modelReady=withModel;
  }

  if(detailed)detailed.prepareDisplay=async inside=>{
    // A local response can beat the first scheduled frame. Let the base
    // frame establish the actual camera before linking the hidden layer.
    if(inside && enabled && !view)await new Promise(requestAnimationFrame);
    if(!enabled || !view)return;
    const current=view;
    const {renderer,eye}=current;
    const gl=renderer.getContext();
    if(gl.isContextLost())return;
    const programs=renderer.info.programs;
    const start=programs?.length;
    compileView(renderer,eye,detailed);
    // Parallel links for both the screen and reflection have been submitted.
    // Keep the base interactive while they finish. Avoid waiting on a new
    // context, a disposed material, or a broken driver.
    const ext=gl.getExtension('KHR_parallel_shader_compile');
    if(!ext || !programs)return;
    const pending=programs.slice(start);
    // The next draw can be the very frame awaiting these links. Submit this
    // batch before polling so an idle context need not wait for another draw.
    if(pending.length)gl.flush();
    const deadline=performance.now()+1200;
    while(enabled && view===current && !gl.isContextLost() && programs===renderer.info.programs &&
      performance.now()<deadline && pending.some(p=>p.program && !gl.getProgramParameter(p.program,ext.COMPLETION_STATUS_KHR))){
      await new Promise(resolve=>setTimeout(resolve,8));
    }
  };

  function prepare(renderer:THREE.WebGLRenderer, eye?:THREE.PerspectiveCamera) {
    if(!enabled)return;
    const dressed=detailed?.visible && detailed.getObjectByName('builtins_coving')?.visible;
    fixtureSegments(dressed ? focused : undefined,fixtures);
    if(eye)outside=true;
    else releaseOutside();
    if(!eye)view=undefined;
    else if(!view){
      view={renderer,eye};
      if(baseReady)bindEntrance();
    }
    if(eye && (!baseReady || (detailed?.visible && !modelReady)))compileView(renderer,eye);
    if(shadow!.prepare(renderer,ray))mirror?.invalidate();
    if(eye && detailed)mirror ??= createRoomMirror(scene,detailed,compact);
    mirror?.prepare(renderer,eye,focused?.id??'',compileRoom);
  }
  function releaseGpu(){
    baseReady=modelReady=false;
    mirror?.reset();
    view=undefined;
    shadow?.release();
    field?.texture.dispose();
    for(const material of samples.values())material.map?.dispose();
    for(const base of active.values())base.map?.dispose();
  }
  return {update,prepare,releaseGpu};
}
