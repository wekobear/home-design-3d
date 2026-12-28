import * as THREE from 'three';
import type { HouseData, RoomData } from '../types/house';
import { roomAt } from './furnitureStaging';
import { solarGeometry } from './solarMath';

// Low-frequency irradiance in plan space. Each window contributes only to
// the room on its inside. This is a sky approximation, not a lux measurement.
export function createIndirectLight(house:HouseData, original:boolean) {
  const bounds=new THREE.Box2();
  for(const wall of house.walls)for(const [x,z] of wall.points)bounds.expandByPoint(new THREE.Vector2(x,z));
  const extent=bounds.getSize(new THREE.Vector2());
  const span=Math.max(1,extent.x,extent.y)+.4;
  const map=new THREE.Vector3(bounds.min.x-.2,bounds.min.y-.2,span);
  const {panes,solids}=solarGeometry(house);
  // Store corner visibility in the length of the existing sky vector. Only
  // low wall returns count, so an open doorway does not stain the floor.
  const size=128, step=span/size;
  const coords=(origin:number)=>Array.from({length:size},(_,i)=>origin+span*(i+.5)/size);
  const xs=coords(map.x),zs=coords(map.y);
  const nearX=new Float64Array(size*size).fill(.38);
  const nearZ=new Float64Array(size*size).fill(.38);
  // A small return affects only the texels within 38 cm of it. Visit that
  // rectangle instead of testing every wall against every sample.
  for(const {bottom,corners} of solids){
    if(bottom!==0)continue;
    const [a,b,,d]=corners;
    const u=b[0]-a[0],v=b[1]-a[1],length=Math.hypot(u,v);
    const nx=u/length,nz=v/length,depth=Math.hypot(d[0]-a[0],d[1]-a[1]);
    const distances=Math.abs(nx)>.707?nearZ:nearX;
    const pad=depth+.42;
    const left=Math.max(0,Math.floor((Math.min(a[0],b[0])-pad-map.x)/step));
    const top=Math.max(0,Math.floor((Math.min(a[1],b[1])-pad-map.y)/step));
    for(let row=top;row<size && zs[row]<=Math.max(a[1],b[1])+pad;row++){
      const z=zs[row]-a[1];
      for(let col=left;col<size && xs[col]<=Math.max(a[0],b[0])+pad;col++){
        const x=xs[col]-a[0],along=x*nx+z*nz;
        if(along<-.03 || along>length+.03)continue;
        const across=x*nz-z*nx,i=row*size+col;
        distances[i]=Math.min(distances[i],Math.max(0,-across,across-depth));
      }
    }
  }

  // The same odd-even test as roomAt, with the crossings shared by a row.
  // Paint in reverse order so the first matching room still wins overlaps.
  const owner=new Array<RoomData|undefined>(size*size);
  for(const room of [...house.rooms].reverse()){
    const points=room.boundary;
    for(let row=0;row<size;row++){
      const z=zs[row],crossings:number[]=[];
      for(let i=0,j=points.length-1;i<points.length;j=i++){
        const [x1,z1]=points[i],[x2,z2]=points[j];
        if((z1>z)!==(z2>z))crossings.push((x2-x1)*(z-z1)/(z2-z1)+x1);
      }
      crossings.sort((a,b)=>a-b);
      for(let i=0;i+1<crossings.length;i+=2){
        const start=Math.max(0,Math.floor((crossings[i]-map.x)/step));
        for(let col=start;col<size && xs[col]<crossings[i+1];col++){
          if(xs[col]>=crossings[i])owner[row*size+col]=room;
        }
      }
    }
  }
  const entries=panes.map(({corners:[a,b],top,bottom,normal})=>{
    const [nx,nz]=normal;
    const x=(a[0]+b[0])/2,z=(a[1]+b[1])/2;
    const room=roomAt(house.rooms,x-nx*.22,z-nz*.22);
    const area=Math.hypot(a[0]-b[0],a[1]-b[1])*(top-bottom);
    return {room,x,z,nx,nz,area};
  });
  const data=new Uint8Array(size*size*4);
  for(let row=0,i=0;row<size;row++)for(let col=0;col<size;col++) {
    const x=xs[col],z=zs[row],index=row*size+col;
    const room=owner[index];
    let sky=0,dx=0,dz=0,pool=0;
    if(room){
      for(const e of entries)if(e.room===room){
        const u=e.x-x,v=e.z-z,d2=u*u+v*v;
        const weight=e.area/(e.area+d2+.4)*(.45+.55*Math.max(0,(u*e.nx+v*e.nz)/Math.sqrt(d2+.01)));
        sky+=weight;
        dx+=u*weight;dz+=v*weight;
      }
      // Match the ceiling discs in build-interior.py, including the offset
      // living room light. Custom plans use the fixtures created in inside.ts.
      const [cx,,cz]=room.cameraIso.target;
      const living=original && room.id==='living';
      const d2=(x-(living?3.76:cx))**2+(z-cz)**2;
      pool=.88/(1+.43*d2);
      if(living)pool+=.72/(1+.74*((x+.55)**2+(z+2.7)**2));
    }
    const corner=(1-nearX[index]/.38)*(1-nearZ[index]/.38);
    const weight=(1-.42*corner);
    const d=Math.hypot(dx,dz);
    data[i++]=255*Math.min(1,sky);
    data[i++]=255*Math.min(1,pool);
    data[i++]=128+127*weight*(d?dx/d:1);
    data[i++]=128+127*weight*(d?dz/d:0);
  }
  const texture=new THREE.DataTexture(data,size,size);
  texture.magFilter=texture.minFilter=THREE.LinearFilter;
  texture.needsUpdate=true;
  return {texture,map};
}

// Representative line emitters from the corresponding GLB fixtures, in m.
// No survey data for fixture power or diffusion is available.
export function fixtureSegments(room:RoomData|undefined, emitters:THREE.Vector4[]) {
  for(const e of emitters)e.set(0,0,0,-1);
  switch(room?.id){
    case 'living':
      emitters[0].set(2.99,2.39,-1.05,0);
      emitters[1].set(4.57,2.39,-1.05,0);
      emitters[2].set(3.03,2.65,-.99,1.96);
      break;
    case 'master_bedroom':
      emitters[0].set(1.114,1.16,-7.69,0);
      emitters[1].set(3.65,1.16,-7.69,0);
      emitters[2].set(2.52,1.14,-7.86,1.64);
      break;
    case 'bedroom_b':
      emitters[0].set(-5.2,1.09,-6.39,.88);
      emitters[1].set(-5.2,1.58,-6.39,.88);
      break;
    case 'bath_main':
      emitters[0].set(-.92,1.96,-7.84,.326);
      break;
    case 'bath_second_dry':
      emitters[0].set(-1.55,1.94,-4.97,0);
      break;
    case 'kitchen':
      emitters[0].set(-3.29,1.51,.59,1.25);
      break;
  }
}
