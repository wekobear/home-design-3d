import * as THREE from 'three';
import type { HouseData } from '../types/house';
import { solarGeometry } from './solarMath';

// A separate, uncut shell. White records an entrance through a sun-facing
// pane. Depth records the nearest opaque surface along that same ray.
function shell(house: HouseData) {
  const {panes, solids} = solarGeometry(house);
  const vertices: number[] = [];
  function mesh(material: THREE.Material) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices,3));
    vertices.length = 0;
    return new THREE.Mesh(geometry, material);
  }
  for (const {corners:[a,b],bottom,top,normal} of panes) {
    const forward = (a[1]-b[1])*normal[0] + (b[0]-a[0])*normal[1] > 0;
    const [x,z] = forward ? a : b, [u,v] = forward ? b : a;
    vertices.push(x,bottom,z,u,bottom,v,u,top,v, x,bottom,z,u,top,v,x,top,z);
  }
  const windows = mesh(new THREE.MeshBasicMaterial({depthWrite:false,depthTest:false}));
  for (const {corners,bottom,top} of solids) {
    for (const y of [bottom,top]) for (const i of [0,1,2,2,3,0])
      vertices.push(corners[i][0],y,corners[i][1]);
    for (let i=0;i<4;i++) {
      const [x,z]=corners[i], [u,v]=corners[(i+1)%4];
      vertices.push(x,bottom,z,u,bottom,v,u,top,v, x,bottom,z,u,top,v,x,top,z);
    }
  }
  const walls = mesh(new THREE.MeshBasicMaterial({side:THREE.DoubleSide,colorWrite:false}));
  return {windows,walls};
}

export function createSunShadow(house:HouseData, roots:THREE.Object3D[], compact:boolean) {
  const {windows,walls}=shell(house);
  const scene=new THREE.Scene();
  scene.add(windows,walls);
  const bounds=new THREE.Box3().setFromObject(walls);
  const center=bounds.getCenter(new THREE.Vector3());
  const span=bounds.getSize(new THREE.Vector3()).length()+.4;
  const camera=new THREE.OrthographicCamera(-span/2,span/2,span/2,-span/2,.01,span*2);
  const size=compact ? 768 : 1536;
  const depth=new THREE.DepthTexture(size,size);
  depth.compareFunction=THREE.LessEqualCompare;
  depth.minFilter=depth.magFilter=THREE.LinearFilter;
  const target=new THREE.WebGLRenderTarget(size,size,{format:THREE.RedFormat,depthTexture:depth});
  // A second, smaller top view approximates ambient occlusion from nearby
  // silhouettes. It is independent of the clock and of the viewer.
  const overhead=new THREE.OrthographicCamera(-span/2,span/2,span/2,-span/2,.01,span*2);
  overhead.position.set(center.x,span,center.z);
  overhead.up.set(0,0,-1);
  overhead.lookAt(center);
  const resolution=compact ? 384 : 768;
  const contact=new THREE.WebGLRenderTarget(resolution,resolution,{
    format:THREE.RedFormat,generateMipmaps:true,minFilter:THREE.LinearMipmapLinearFilter,
  });
  const height=new THREE.ShaderMaterial({
    side:THREE.DoubleSide,
    vertexShader:`varying float h;
      void main(){
        h=(modelMatrix*vec4(position,1.)).y;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`varying float h;
      void main(){
        // Exclude overhead cupboards and pendants from contact shadows.
        if(h>1.34)discard;
        gl_FragColor=vec4(h/3.,0.,0.,1.);
      }`,
  });
  const matrix=new THREE.Matrix4();
  const previous=new THREE.Vector3();
  const instances=new Map<THREE.Mesh,THREE.Mesh>();
  const live=new Set<THREE.Mesh>();
  let dirty=true, linked=false;
  // Reuse every caster's geometry. Copy only the live transforms, after GLB
  // substitution, editing, and toggles. Never include the illustrative skyline.
  function sync(obj:THREE.Object3D) {
    if(!obj.visible || obj.name==='outlook')return;
    if(obj instanceof THREE.Mesh && !obj.material.transparent && !obj.material.isMeshBasicMaterial){
      live.add(obj);
      let proxy=instances.get(obj);
      if(!proxy){
        proxy=new THREE.Mesh(obj.geometry,walls.material);
        proxy.matrixAutoUpdate=false;
        scene.add(proxy);
        instances.set(obj,proxy);
        dirty=true;
      }
      if(proxy.geometry!==obj.geometry || !proxy.matrix.equals(obj.matrixWorld)){
        proxy.geometry=obj.geometry;
        proxy.matrix.copy(obj.matrixWorld);
        proxy.matrixWorldNeedsUpdate=true;
        dirty=true;
      }
    }
    for(const child of obj.children)sync(child);
  }
  function prepare(renderer:THREE.WebGLRenderer,ray:THREE.Vector3) {
    live.clear();
    for(const root of roots) {
      root.updateWorldMatrix(true,true);
      sync(root);
    }
    for(const [obj,proxy] of instances) if(!live.has(obj)){
      scene.remove(proxy);
      instances.delete(obj);
      dirty=true;
    }
    if(!dirty && previous.equals(ray))return false;
    // A sampler2DShadow must have a valid depth attachment even if the
    // first visit is after sunset. No need to redraw as the night progresses.
    if(ray.y<=.005 && !dirty) return false;
    camera.position.copy(center).addScaledVector(ray,span);
    camera.lookAt(center);
    camera.updateMatrixWorld();
    matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    const prior=renderer.getRenderTarget();
    try {
      if(dirty) {
        windows.visible=false;
        scene.overrideMaterial=height;
        renderer.setRenderTarget(contact);
        if(!linked){
          // Submit both linear shadow passes together before querying
          // uniforms on the very first height draw.
          const passes=new THREE.Mesh(walls.geometry,[height,walls.material,windows.material]);
          renderer.compile(passes,overhead,scene);
          linked=true;
        }
        renderer.render(scene,overhead);
        scene.overrideMaterial=null;
        windows.visible=true;
      }
      renderer.setRenderTarget(target);
      renderer.render(scene,camera);
      dirty=false;
      previous.copy(ray);
      return true;
    } finally {
      scene.overrideMaterial=null;
      windows.visible=true;
      renderer.setRenderTarget(prior);
    }
  }
  function release() {
    linked=false;
    windows.geometry.dispose();
    walls.geometry.dispose();
    target.dispose();
    contact.dispose();
    for(const proxy of instances.values())scene.remove(proxy);
    live.clear();
    instances.clear();
    dirty=true;
  }
  return {prepare,release,uniforms:{
    heightMap:{value:contact.texture},heightBounds:{value:new THREE.Vector4(center.x,center.z,span,resolution/span)},
    solarMatrix:{value:matrix},solarDepth:{value:depth},solarGate:{value:target.texture},
    solarTexel:{value:new THREE.Vector2(1/size,span/size)},
  }};
}
