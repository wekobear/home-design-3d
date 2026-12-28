import test from 'node:test';
import assert from 'node:assert/strict';
import type { HouseData } from '../../src/types/house';
import rawHouse from '../../src/data/house.json';
import { createIndirectLight } from '../../src/scene/indirectLight';
import { solarMask, solarPosition } from '../../src/scene/solarMath';
import { roomAt } from '../../src/scene/furnitureStaging';

const house=rawHouse as unknown as HouseData;

test('客厅近窗采光强于深处，无窗卫生间不从隔壁取光，反画外墙不变',()=>{
  const sample=(h:HouseData)=>{
    const {texture,map}=createIndirectLight(h,true);
    const {width,data}=texture.image;
    const at=(x:number,z:number)=>{
      const u=Math.floor((x-map.x)*width/map.z), v=Math.floor((z-map.y)*width/map.z);
      return data[(v*width+u)*4];
    };
    const readings=[at(4.6,-2.4),at(.2,-2.4),at(-.55,-7.16)];
    texture.dispose();
    return readings;
  };
  const [near,far,bath]=sample(house);
  assert.ok(near>far && far>0);
  assert.equal(bath,0);
  const reversed=structuredClone(house);
  for(const wall of reversed.walls)wall.points.reverse();
  assert.deepEqual(sample(reversed),[near,far,bath]);
});

test('相同光线穿过敞开的室内门洞，但被室内视图中的实心外门遮挡',()=>{
  const h=structuredClone(house);
  const sun=solarPosition({season:'spring',hour:8,latitude:30,north:0,lamp:0,warmth:3200});
  function lit(){
    let hit=false;
    solarMask(h)(sun,(boundary,blocked)=>{
      if(roomAt([{...h.rooms[0],boundary}],2.5,-2.45))hit=!blocked;
    });
    return hit;
  }
  h.walls.push({id:'screen',kind:'interior',points:[[3,-4],[3,-1]],height:2.8,thickness:.12});
  h.openings.push({id:'door',wall:'screen',type:'door',sill:0,top:2.1,width:1.2,center:[3,-2.45]});
  assert.equal(lit(),true);
  h.walls.at(-1)!.kind='exterior';
  assert.equal(lit(),false);
});
