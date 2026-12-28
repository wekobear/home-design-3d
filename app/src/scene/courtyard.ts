import * as THREE from 'three';
import LeafWorker from './leafWorker?worker&inline';
import { leafClusters } from './leafClusters';

// Run only on the first detail request, alongside GLB download and decode.
// Retain the CPU pixels for context restoration, never the worker.
export function prepareLeaves():Promise<ImageData|null> {
  return new Promise(resolve=>{
    if(typeof OffscreenCanvas==='undefined' || typeof Worker==='undefined')return resolve(null);
    let worker:Worker;
    try{worker=new LeafWorker();}
    catch{return resolve(null);}
    const finish=(pixels:ImageData|null)=>{
      clearTimeout(deadline);
      worker.onmessage=worker.onerror=null;
      worker.removeEventListener('messageerror',unreadable);
      worker.terminate();
      resolve(pixels);
    };
    const deadline=setTimeout(()=>finish(null),1200);
    worker.onmessage=e=>finish(e.data);
    // Some browsers dispatch messageerror without an onmessageerror property.
    const unreadable=()=>finish(null);
    worker.addEventListener('messageerror',unreadable);
    worker.onerror=e=>{e.preventDefault();finish(null);};
  });
}

async function fallbackAtlas(){
  // Keep canvas initialisation out of the GLB and shader-linking task.
  // Then yield between small batches of the same 32,500 ellipses.
  await new Promise(requestAnimationFrame);
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=512;
  const c=canvas.getContext('2d',{willReadFrequently:true});
  if(!c)return;
  const batches=leafClusters(c);
  while(!batches.next().done)await new Promise(requestAnimationFrame);
  return canvas;
}

// Original courtyard in build-interior.py. Each crown is a seven-sided loft
// with five rings and two caps. Read positions, extents and colours from the
// shipped GLB. If this topology changes, retain the imported scene intact.
export async function refineCourtyard(scene:THREE.Group,atlas:ReturnType<typeof prepareLeaves>){
  const mesh=scene.getObjectByName('outlook_Satin');
  if(!(mesh instanceof THREE.Mesh))return;
  mesh.material=mesh.material.clone();
  mesh.material.name='Courtyard';
  const {index,attributes}=mesh.geometry;
  if(!index)return;
  const p=attributes.position,c=attributes.color;
  const kept:number[]=[], positions:number[]=[],colors:number[]=[],uv:number[]=[],indices:number[]=[];
  const count=(7*4*2+2*5)*3;
  const point=new THREE.Vector3(),center=new THREE.Vector3(),box=new THREE.Box3();
  for(let i=0;i<index.count;){
    const a=index.getX(i);
    if(p.getX(a)<7 || p.getX(a)>32 || c.getY(a)<=c.getX(a) || c.getY(a)<c.getZ(a)+.07){
      kept.push(a,index.getX(i+1),index.getX(i+2));
      i+=3;
      continue;
    }
    if(i+count>index.count)return;
    box.makeEmpty();
    for(let j=0;j<count;j++)box.expandByPoint(point.fromBufferAttribute(p,index.getX(i+j)));
    box.getCenter(center);
    const radius=(box.max.y-box.min.y)*.5;
    if(radius<1 || radius>2.5 || box.max.x-box.min.x>2.1*radius)return;
    const facing=Math.atan2(center.z+3,center.x);
    const base=positions.length/3, tile=base/4%4;
    for(const corner of [0,1,2,3]){
      const u=corner===0||corner===3?0:1,v=corner<2?0:1;
      const w=(u*2-1)*radius*1.11,h=(v*2-1)*radius*1.13;
      positions.push(center.x-w*Math.sin(facing),center.y+h,center.z+w*Math.cos(facing));
      const t=.56+.61*v;
      colors.push(c.getX(a)*t,c.getY(a)*t,c.getZ(a)*t);
      uv.push((tile%2+u)*.5,(Math.floor(tile/2)+v)*.5);
    }
    indices.push(base,base+1,base+2,base+2,base+3,base);
    i+=count;
  }
  if(!positions.length)return;
  // Link the mapped material while pixels are still in flight. The room
  // layer stays hidden until both preparation tasks have completed.
  const map=new THREE.Texture();
  map.colorSpace=THREE.SRGBColorSpace;
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  g.setIndex(indices);
  g.computeVertexNormals();
  const trees=new THREE.Mesh(g,new THREE.MeshStandardMaterial({
    map,vertexColors:true,side:THREE.DoubleSide,alphaTest:.48,name:'Leaves',
  }));
  trees.name='Courtyard foliage';
  mesh.add(trees);
  const image=await atlas ?? await fallbackAtlas();
  if(!image){mesh.remove(trees);return;}
  map.image=image;
  map.needsUpdate=true;
  mesh.geometry.setIndex(kept);
}
