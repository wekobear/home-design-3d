import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { HouseData, RoomData } from '../types/house';
import type { FurnitureItem } from '../types/furniture';
import { boundsOf } from '../data/designProject';
import { footprint, overlap, roomAt } from './furnitureStaging';

// Eye positions face the defining furnishing, leaving the entry behind the viewer.
const stations: Record<string, [number, number, number, number]> = {
  living:[1.28,-3.65,4.28,-2.04], master_bedroom:[.43,-5.54,2.8,-6.88],
  bedroom_b:[-3.72,-3.86,-5.45,-6.14], study:[2.08,-.22,4.64,1.04],
  kitchen:[-2.18,-.27,-4.5,.35], balcony_living:[-2.06,-1.53,-5.7,-2.35],
  entry:[-1.4,-.39,.82,.66], bath_main:[.38,-6.46,-1.13,-7.6],
  bath_second_dry:[-2.86,-4.77,-1.5,-4.99], bath_second_wet:[-2.98,-5.63,-2.32,-6.30],
};

const radius = .16, stride = .06;
type Clear = (x:number,z:number)=>boolean;

// A gap narrower than the grid spacing can still admit a whole step. Slice
// the room in both walking directions at the obstacle edges and between them.
// Work in (along, across) coordinates so the same test covers both axes.
function passage(room:RoomData, obstacles:THREE.Vector2[][], valid:Clear, x:number, z:number) {
  for (const sideways of [true,false]) {
    const axes = (u:number,v:number) => sideways ? [u,v] : [v,u];
    const boundary = room.boundary.map(([a,b])=>axes(a,b));
    const levels = boundary.map(p=>p[1]);
    const low = Math.min(...levels), high = Math.max(...levels);
    const along = boundary.map(p=>p[0]);
    const min = Math.min(...along), max = Math.max(...along);
    const shapes = obstacles.map(shape=>shape.map(p=>axes(p.x,p.y)))
      .filter(shape=>shape.some(p=>p[1]+radius>=low) && shape.some(p=>p[1]-radius<=high)
        && shape.some(p=>p[0]+radius>=min) && shape.some(p=>p[0]-radius<=max));
    for (const shape of [boundary,...shapes]) for (const [,v] of shape) {
      for (const edge of [v-radius,v+radius]) if (edge>low && edge<high) levels.push(edge);
    }
    const edges = [...new Set(levels)].sort((a,b)=>a-b);
    const mids = edges.slice(1).map((v,i)=>(v+edges[i])/2);
    const [preferred,target] = axes(x,z);
    mids.sort((a,b)=>Math.abs(a-target)-Math.abs(b-target));
    // Include coincident edges: the collision test allows contact, not penetration.
    for (const v of [...mids,...edges]) {
      const cuts:number[] = [];
      for (const polygon of [boundary,...shapes]) {
        const half = polygon===boundary ? 0 : radius;
        const hits:number[] = [];
        // Clip the actual (possibly rotated) footprint to the body's strip.
        for (let i=0;i<polygon.length;i++) {
          const [a,b] = polygon[i], [c,d] = polygon[(i+1)%polygon.length];
          if (Math.abs(b-v)<=half) hits.push(a);
          for (const line of [v-half,v+half]) {
            if ((b>line)!==(d>line)) hits.push(a+(c-a)*(line-b)/(d-b));
          }
        }
        if (polygon===boundary) cuts.push(...hits);
        else if (hits.length) cuts.push(Math.min(...hits)-radius,Math.max(...hits)+radius);
      }
      cuts.sort((a,b)=>a-b);
      const clear = (u:number) => sideways ? valid(u,v) : valid(v,u);
      for (let i=1;i<cuts.length;i++) {
        const left=cuts[i-1], right=cuts[i];
        if (right-left<stride-1e-8) continue;
        const inset=Math.min(stride/2, Math.max(0,right-left-stride));
        const fromLeft = preferred < (left+right)/2;
        const start=fromLeft ? left+inset : right-inset;
        const end=start+(fromLeft ? stride : -stride);
        if (clear(start) && clear(end)) return sideways ? {x:start,z:v} : {x:v,z:start};
      }
    }
  }
  return null;
}

export function insideStation(room:RoomData, original:boolean, valid:Clear, obstacles:THREE.Vector2[][]=[]) {
  const b=boundsOf(room.boundary);
  const [x,z,tx,tz]=original ? stations[room.id] : [b.cx-b.width*.32,b.cz+b.depth*.29,b.cx,b.cz];
  // Match the axis-sliding walk controls. Avoid a collision-free point
  // wedged between obstacles where even a short step is impossible.
  const usable = (px:number,pz:number) => valid(px,pz) && (
    valid(px+stride,pz) || valid(px-stride,pz) || valid(px,pz+stride) || valid(px,pz-stride));
  if (usable(x,z)) return {x,z,tx,tz};
  // Keep the original sampling order for normal layouts. A narrow passage
  // may have only a few centimetres of clearance between two coarse rows.
  for (const n of [18,72]) {
    let best = Infinity, result;
    for (let j=0;j<n;j++) for(let i=0;i<n;i++) {
      const px = b.cx + ((i+.5)/n-.5)*b.width, pz = b.cz + ((j+.5)/n-.5)*b.depth;
      const d = Math.hypot(px-x,pz-z);
      if (d>=best || !usable(px,pz)) continue;
      result={x:px,z:pz,tx,tz};
      best=d;
    }
    if (result) return result;
  }
  const extra = passage(room,obstacles,valid,x,z);
  return extra && {...extra,tx,tz};
}

export function createInterior(scene:THREE.Scene, surface:HTMLCanvasElement, house:HouseData,
  original:boolean, solids:THREE.Vector2[][], requestRender:()=>void,
  onPose:(room:RoomData,x:number,z:number,bearing:number,spinning:boolean)=>void) {
  const camera=new THREE.PerspectiveCamera(69,1,.025,240);
  const shell=new THREE.Group();
  shell.visible=false;
  scene.add(shell);
  const sky = new THREE.ShaderMaterial({
    side:THREE.BackSide,depthWrite:false,uniforms:{day:{value:1},dusk:{value:0}},
    vertexShader:`varying vec3 vDir;
      void main() { vDir=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader:`varying vec3 vDir; uniform float day,dusk;
      float hash(float p){return fract(sin(p*41.13)*7271.535);}
      float noise2d(vec2 ij){
        vec3 q=fract(ij.xyx*vec3(.1031,.103,.0973));
        q+=dot(q,q.yzx+33.33);
        return fract((q.x+q.y)*q.z);
      }
      void main(){
        vec3 d=normalize(vDir);
        float h=d.y;
        vec3 col=mix(vec3(.013,.023,.068),mix(vec3(1.,.965,.87),vec3(.35,.664,1.),smoothstep(-.14,.57,h)),day);
        col+=vec3(.54,.19,.06)*dusk*exp(-6.*abs(h));
        float a=atan(d.z,d.x);
        for(int i=0;i<3;i++){
          float k=float(i), u=a*(16.-k*3.)+k*3.3;
          float top=hash(floor(u))*.17-k*.083;
          if(h<top){
            // Keep the same bearings and height envelope. Small side gaps
            // and recessed roof edges separate the distant apartment blocks.
            float block=floor(u), id=noise2d(vec2(block,k+1.));
            float across=fract(u), wings=noise2d(vec2(block+31.,k));
            float core=abs(across-(.24+.47*wings));
            float roof=top-(.005+.012*id)*step(.13,core);
            if(h>roof || (across<.025+.085*wings && h>-.10))continue;
            float edge=step(.69+.19*id,across);
            vec2 pane=vec2(across*(4.+floor(id*5.)),(roof-h)*(57.-6.*k+8.*id));
            vec2 cell=fract(pane);
            float unit=noise2d(vec2(floor(pane.x)+block*9.,floor(pane.y)+k*27.));
            float bay=noise2d(vec2(floor(pane.x),block));
            vec3 farAir=mix(vec3(.027,.044,.088),vec3(.70,.80,.90),day);
            vec3 face=mix(vec3(.007,.014,.036),mix(vec3(.43,.52,.61),vec3(.73,.665,.56),id),day);
            face*=.91-.23*edge+.12*bay-.14*step(.90,cell.y);
            float win=smoothstep(.0,.07,min(cell.x-.18,cell.y-.24))
              *(1.-smoothstep(.68+.17*bay,.84+.12*bay,cell.x))*(1.-smoothstep(.71,.82,cell.y));
            // A stairwell and paired glazing interrupt the regular grid.
            float stair=1.-step(.048,core);
            float rail=1.-smoothstep(.025,.08,abs(cell.x-.48));
            win*=(1.-.80*stair)*(1.-.52*rail*step(.38,bay));
            face*=1.-win*(.21+.39*unit)-.12*stair;
            if(unit>.71){
              vec3 lamp=mix(vec3(.36,.52,.70),vec3(1.,.49,.16),bay);
              face+=lamp*(1.-day)*win*(.19+.84*fract(unit*49.));
            }
            float haze=.61-.165*k+.07*id+.13*(1.-smoothstep(-.11,.14,h));
            col=mix(face,farAir,haze);
          }
        }
        gl_FragColor=vec4(col,1.);
        #include <colorspace_fragment>
      }`
  });
  const horizon=new THREE.Mesh(new THREE.SphereGeometry(115,48,24),sky);
  horizon.renderOrder=-2;
  shell.add(horizon);
  const ceilingFinish=new THREE.MeshLambertMaterial({color:0xfdf6ed,side:THREE.DoubleSide});
  const bulbs=new THREE.MeshBasicMaterial();
  const lights:THREE.BufferGeometry[]=[];
  const height=Math.max(...house.walls.map(w=>w.height));
  const bounds=boundsOf(house.walls.flatMap(w=>w.points));
  const ceiling=new THREE.Mesh(new THREE.PlaneGeometry(bounds.width+.4,bounds.depth+.4),ceilingFinish);
  ceiling.rotation.x=Math.PI/2;
  ceiling.position.set(bounds.cx,height,bounds.cz);
  shell.add(ceiling);
  if(!original)for(const r of house.rooms) {
    const [x,,z]=r.cameraIso.target;
    lights.push(new THREE.CylinderGeometry(.19,.19,.045,32).translate(x,height-.023,z));
  }
  if(lights.length) shell.add(new THREE.Mesh(mergeGeometries(lights),bulbs));
  for (const g of lights)g.dispose();
  for (const op of house.openings) {
    const wall=house.walls.find(w=>w.id===op.wall);
    if(!wall || wall.kind!=='exterior')continue;
    const [a,b]=wall.points;
    if(op.type==='door'){
      const door=new THREE.Mesh(new THREE.BoxGeometry(op.width,op.top-op.sill,.055),
        new THREE.MeshLambertMaterial({color:0xab8569}));
      door.position.set(op.center[0],(op.top+op.sill)/2,op.center[1]);
      door.rotation.y=-Math.atan2(b[1]-a[1],b[0]-a[0]);
      shell.add(door);
    }
  }

  let yaw=0, pitch=0, room:RoomData|undefined;
  let remaining=0;
  let valid:(x:number,z:number)=>boolean = () => false;
  function walkable(next:RoomData, items:readonly FurnitureItem[]) {
    const obstacles = solids.concat(items.filter(i=>i.roomId===next.id && i.h>.07).map(footprint));
    // Reject distant obstacles cheaply before testing rotated footprints.
    const bounds = obstacles.map(shape => ({shape, ...boundsOf(shape.map(p=>[p.x,p.y]))}));
    const check = (x:number,z:number) => {
      if (!roomAt([next],x,z)) return false;
      const body=footprint({x,z,w:2*radius,d:2*radius,rotY:0});
      return !bounds.some(b=>Math.abs(x-b.cx)<b.width/2+radius && Math.abs(z-b.cz)<b.depth/2+radius && overlap(body,b.shape));
    };
    return {check,obstacles};
  }
  function aim() {
    camera.rotation.set(pitch,yaw,0,'YXZ');
    if(room)onPose(room,camera.position.x,camera.position.z,-yaw*180/Math.PI,remaining>0);
    requestRender();
  }
  // One frame of sidestepping can exceed the entire spare width of an
  // aisle. Keep the valid part of the step instead of rejecting it all.
  function advance(axis:'x'|'z', target:number) {
    const p=camera.position;
    let start=p[axis];
    if (start===target) return;
    const clear = (value:number) => axis==='x' ? valid(value,p.z) : valid(p.x,value);
    if (clear(target)) { p[axis]=target; return; }
    while (Math.abs(start-target)>.0001) {
      const middle=(start+target)/2;
      if (clear(middle)) start=middle;
      else target=middle;
    }
    p[axis]=start;
  }
  function step(side:number,forward:number) {
    const p=camera.position;
    const x=p.x+side*Math.cos(yaw)-forward*Math.sin(yaw);
    const z=p.z-side*Math.sin(yaw)-forward*Math.cos(yaw);
    advance('x',x);
    advance('z',z);
    requestRender();
  }
  const keys=new Set<string>();
  let animation=0, last=0, padX=0,padY=0;
  function tick(t:number) {
    animation=0;
    if(!room||(!keys.size&&!padX&&!padY&&!remaining))return;
    const d=Math.min(.045,Math.max(0,(t-last)*.001))*1.45; last=t;
    if(remaining){
      const delta=Math.min(remaining,d*.26);
      yaw-=delta;remaining-=delta;
      aim();
      if(remaining)animation=requestAnimationFrame(tick);
      return;
    }
    const axis=(a:string,b:string)=>Number(keys.has(a))-Number(keys.has(b));
    yaw+=axis('arrowleft','arrowright')*d;
    pitch=THREE.MathUtils.clamp(pitch+axis('arrowup','arrowdown')*d,-1.3,1.3);
    step((axis('d','a')+padX)*d,(axis('w','s')+padY)*d);
    aim();
    animation=requestAnimationFrame(tick);
  }
  function wake(){if(!animation){last=performance.now();animation=requestAnimationFrame(tick);}}
  function stop(){keys.clear();padX=padY=remaining=0;cancelAnimationFrame(animation);animation=0;if(room)aim();}
  window.addEventListener('keydown',e=>{
    if(!room || e.metaKey||e.altKey||e.ctrlKey || (e.target instanceof HTMLElement && e.target.closest('input,select,textarea,dialog')))return;
    if(['a','w','s','d','arrowleft','arrowright','arrowup','arrowdown'].includes(e.key.toLowerCase())) {
      e.preventDefault();remaining=0;keys.add(e.key.toLowerCase());wake();
    }
  });
  window.addEventListener('keyup',e=>keys.delete(e.key.toLowerCase()));
  window.addEventListener('blur',stop);
  let drag:{id:number;x:number;y:number}|null=null;
  surface.addEventListener('pointerdown',e=>{
    if(!room || !e.isPrimary || e.button!==0)return;
    if(remaining)stop();
    surface.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,x:e.clientX,y:e.clientY};
  });
  surface.addEventListener('pointermove',e=>{
    if(!room || drag?.id!==e.pointerId)return;
    const speed=2.3/Math.max(400,surface.clientHeight);
    yaw+=(e.clientX-drag.x)*speed;
    pitch=THREE.MathUtils.clamp(pitch+(e.clientY-drag.y)*speed,-1.32,1.32);
    drag.x=e.clientX;drag.y=e.clientY;
    aim();
  });
  surface.addEventListener('lostpointercapture',()=>{drag=null;});
  return {
    camera,
    go(next:RoomData,items:readonly FurnitureItem[]){
      const {check,obstacles} = walkable(next,items);
      const station = insideStation(next,original,check,obstacles);
      if (!station) return false;
      stop();
      room=next;valid=check;
      const {x,z,tx,tz}=station;
      camera.position.set(x,Math.min(1.49,height*.63),z);
      yaw=Math.atan2(x-tx,z-tz);
      pitch=original && next.id==='bath_second_wet' ? .04 : -Math.atan2(.75,Math.max(1.2,Math.hypot(x-tx,z-tz)));
      shell.visible=true;aim();
      return true;
    },
    lighting(altitude:number,lamp:number,kelvin:number){
      sky.uniforms.day.value=THREE.MathUtils.smoothstep(altitude,-8,14);
      sky.uniforms.dusk.value=1-THREE.MathUtils.smoothstep(Math.abs(altitude-4),0,14);
      bulbs.color.setHex(0xffbc72).lerp(new THREE.Color(0xecf4ff),(kelvin-2700)/3800).multiplyScalar(.12+lamp*2);
      ceilingFinish.emissive.copy(bulbs.color).multiplyScalar(.12);
    },
    resize(){camera.aspect=surface.clientWidth/Math.max(1,surface.clientHeight);
      camera.fov=THREE.MathUtils.clamp(77/Math.sqrt(camera.aspect),original && room?.id==='bath_second_wet'?87:58,94);camera.updateProjectionMatrix();},
    spin(){
      if(remaining){stop();return;}
      remaining=Math.PI*2;
      aim();wake();
    },
    move(x:number,y:number){remaining=0;padX=x;padY=y;wake();},
    exit(){room=undefined;drag=null;stop();shell.visible=false;}
  };
}
