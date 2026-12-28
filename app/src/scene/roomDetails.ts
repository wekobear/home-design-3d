import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { prepareLeaves, refineCourtyard } from './courtyard';
import { detailContacts } from './detailContacts';
import { refineFinishes } from './detailFinishes';
import drawingItems from '../data/drawing-layout.json';
import type { FurnitureItem } from '../types/furniture';

// Lighting may start parallel links while the base layer is still live.
export type DetailLayer=THREE.Group & {prepareDisplay?:(inside:boolean)=>Promise<void>};
export type Finishes = Record<'Kitchen worktop'|'Natural oak'|'Linen',number>;
export const originalFinishes:Finishes = {'Kitchen worktop':0xffffff,'Natural oak':0xffffff,Linen:0xffffff};

// Blender exports the furniture in world coordinates. Undo the original pose
// before applying the current dimensions and rotation, including after edits.
function place(obj:THREE.Object3D, base:FurnitureItem, item:FurnitureItem) {
  const rad=Math.PI/180;
  obj.matrixAutoUpdate=false;
  const rugHeight=drawingItems.includes(item) && ['f_lounge_1','f_sofa_1'].includes(item.id) ? .0151 : 0;
  obj.matrix.makeTranslation(item.x,rugHeight,item.z)
    .multiply(new THREE.Matrix4().makeRotationY(item.rotY*rad))
    .scale(new THREE.Vector3(item.w/base.w,item.h/base.h,item.d/base.d))
    .multiply(new THREE.Matrix4().makeRotationY(-base.rotY*rad))
    .multiply(new THREE.Matrix4().makeTranslation(-base.x,0,-base.z));
  obj.matrixWorldNeedsUpdate=true;
}

// Only the preview swaps meshes. The editor, sharing, picking and other
// workspaces continue to use the visitor's actual layout.
export function createRoomDetails(fittings:THREE.Object3D, furniture:THREE.Group,
  defaults:readonly FurnitureItem[], changed:()=>void, failed:()=>void, recovered:()=>void) {
  const root:DetailLayer=new THREE.Group();
  root.name='RoomDetails';
  root.visible=false;
  const presets=new Map([...drawingItems,...defaults].map(item=>[item.id,item]));
  const hidden:THREE.Object3D[]=[];
  const fixed:THREE.Object3D[]=[];
  let model:THREE.Group|undefined;
  let loading=false, indoors=false, full=false;
  let unavailable=false, notified=false, visit=0;
  let current:readonly FurnitureItem[]|undefined;
  let showFittings=fittings.visible;
  let finishes=originalFinishes;

  function restore(){
    for(const obj of hidden)obj.visible=true;
    hidden.length=0;
    fittings.visible=showFittings;
    root.visible=false;
  }
  function colorize(){
    model?.traverse(obj=>{
      if(!(obj instanceof THREE.Mesh))return;
      const mat=obj.material;
      if(mat instanceof THREE.MeshStandardMaterial && Object.hasOwn(finishes,mat.name))
        mat.color.setHex(finishes[mat.name as keyof Finishes]);
    });
  }
  function setFittings(){
    const outside=model?.getObjectByName('outlook');
    if(outside)outside.visible=indoors;
    for(const obj of fixed) {
      const high=obj.name.startsWith('builtins_high_') || obj.name==='builtins_coving' || obj.name==='builtins_window';
      const pendant=obj.name==='builtins_high_pendant';
      obj.visible=showFittings && (indoors || full || !high) && (!pendant || !!current?.some(item=>item.id==='f_dtable_1'));
    }
    fittings.visible=!root.visible || !fixed.length ? showFittings : false;
  }
  function display(){
    if(!model || !current)return;
    restore();
    const lookup=new Map(current.map(item=>[item.id,item]));
    const replacements=new Set<string>();
    for(const obj of model.children) {
      const preset=presets.get(obj.name);
      if(!preset)continue;
      const item=lookup.get(obj.name);
      obj.visible=!!item && item.assetId===preset.assetId;
      if(obj.visible && item) {
        place(obj,preset,item);
        replacements.add(obj.name);
      }
    }
    for(const obj of furniture.children){
      if(obj.visible && replacements.has(obj.userData.itemId)){
        obj.visible=false;hidden.push(obj);
      }
    }
    root.visible=true;
    setFittings();
    colorize();
    changed();
    // A response received outside the preview is only cached. Dismiss the
    // warning on the first actual display, including a later cached entry.
    if(notified){notified=false;recovered();}
  }
  let leaves:ReturnType<typeof prepareLeaves>|undefined;
  function load(){
    const attempt=visit;
    loading=true;
    const glb=new GLTFLoader().loadAsync('models/interior.glb');
    const atlas=leaves??=prepareLeaves();
    glb.then(async({scene})=>{
      // These two batches contain the vertical battens. The GLB's planar
      // projection runs across their width. Rotate UVs once, retaining metres.
      scene.traverse(obj=>{
        if(!(obj instanceof THREE.Mesh) || !/^builtins_high_(entry|living)_Natural_oak$/.test(obj.name))return;
        const uv=obj.geometry.getAttribute('uv');
        if(uv)for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getY(i),-uv.getX(i));
      });
      refineFinishes(scene);
      detailContacts(scene);
      const foliage=refineCourtyard(scene,atlas);
      root.add(scene);
      try {
        await Promise.all([foliage,root.prepareDisplay?.(indoors)]);
      } catch(error) {
        root.remove(scene);
        throw error;
      }
      leaves=undefined;
      model=scene;
      fixed.push(...scene.children.filter(obj=>obj.name.startsWith('builtins')));
      display();
    }).catch(()=>{
      if(!current || visit!==attempt)return;
      unavailable=notified=true;
      failed();
    }).finally(()=>{
      loading=false;
      // Share an in-flight success, but never charge a stale failure to a
      // new visit. Honour its explicit retry once the old request settles.
      if(current && !model && visit!==attempt)load();
    });
  }
  // An optional chair may finish fetching after the detailed scene was shown.
  furniture.addEventListener('childadded',()=>{if(root.visible)display();});
  return {
    root,
    enter(items:readonly FurnitureItem[],inside:boolean,whole:boolean,colors:Finishes){
      finishes=colors;
      if(current===items && indoors===inside && full===whole && root.visible){colorize();return;}
      // Lighting, material, and room changes all call enter. A new preview
      // or an explicit return indoors is the retry boundary after a failure.
      if(!current || (inside && !indoors)){visit++;unavailable=false;}
      if(!current)showFittings=fittings.visible;
      indoors=inside;full=whole;
      current=items;
      if(model){display();return;}
      if(loading || unavailable)return;
      load();
    },
    fittings(show:boolean){showFittings=show;setFittings();},
    exit(){
      if(!current)return;
      current=undefined;
      restore();
    }
  };
}
