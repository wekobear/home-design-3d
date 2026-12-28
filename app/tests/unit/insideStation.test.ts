import test from 'node:test';
import assert from 'node:assert/strict';
import type { HouseData, RoomData } from '../../src/types/house';
import type { FurnitureItem } from '../../src/types/furniture';
import houseData from '../../src/data/house.json';
import layout from '../../src/data/default-layout.json';
import drawing from '../../src/data/drawing-layout.json';
import { buildWalls } from '../../src/scene/walls';
import { makeFittings } from '../../src/scene/fittings';
import { footprint, fitsRoom, overlap, roomAt, wallFootprints } from '../../src/scene/furnitureStaging';
import { insideStation } from '../../src/scene/inside';

const house = houseData as unknown as HouseData;
const walls = wallFootprints(buildWalls(house.walls,house.openings));
const fixed = [...walls];
makeFittings(fixed);
const wet = house.rooms.find(r => r.id === 'bath_second_wet')!;
const wardrobe = {id:'demo',assetId:'wardrobe',roomId:wet.id,x:-2.26,z:-5.91,w:1.25,d:.55,h:2.2,rotY:0};

function checkRoom(room:RoomData, items:FurnitureItem[]) {
  const obstacles = fixed.concat(items.filter(i=>i.roomId===room.id && i.h>.07).map(footprint));
  const clear = (x:number,z:number) => {
    const body = footprint({x,z,w:.32,d:.32,rotY:0});
    return !!roomAt([room],x,z) && !obstacles.some(o=>overlap(body,o));
  };
  return {clear,station:insideStation(room,true,clear,obstacles)};
}

test('两套示范方案的十个室内视点都能站立和迈步', () => {
  for (const items of [layout.items,drawing]) for (const room of house.rooms) {
    const {clear,station} = checkRoom(room,items);
    assert.ok(station,room.name);
    const {x,z} = station;
    assert.ok(clear(x,z) && [clear(x+.05,z),clear(x-.05,z),clear(x,z+.05),clear(x,z-.05)].some(Boolean),room.name);
  }
});

test('次卫湿区避开柜体和墙，在窄通道能连续走动，完全堵住时拒绝进入', () => {
  const {clear,station} = checkRoom(wet,[wardrobe]);
  assert.equal(clear(-2.982583333,-5.61875),false);
  assert.ok(station);
  const {x,z} = station;
  assert.ok(clear(x,z));
  assert.ok([1,-1].some(dir=>Array.from({length:10},(_,i)=>clear(x+dir*(i+1)*.04,z)).every(Boolean)));
  const blocked = {...wardrobe,z:-6,d:.8};
  assert.ok(fitsRoom(blocked,wet,walls));
  assert.ok(fixed.slice(walls.length).every(o=>!overlap(footprint(blocked),o)));
  assert.equal(checkRoom(wet,[blocked]).station,null);
});

test('按真实墙距找窄带，连续通行到恰好贴边，间隙不足时不能穿柜', () => {
  for (const mm of [618,620,630,643,643.9,644,644.1,645,646]) {
    const item={...wardrobe,z:-5.90,d:mm/1000};
    assert.ok(fitsRoom(item,wet,walls));
    const {station,clear}=checkRoom(wet,[item]);
    // Independent clearance: inner wall -6.542, cabinet back -5.90-depth/2.
    const low=-6.542+.16, high=-5.90-item.d/2-.16;
    if (mm>644) { assert.equal(station,null,String(mm)); continue; }
    assert.ok(station,String(mm));
    const {x,z}=station;
    assert.ok(z>=low-1e-8 && z<=high+1e-8 && clear(x,z),String(mm));
    assert.ok(clear(x+.06,z)||clear(x-.06,z));
    for (let i=0;i<=120;i++) assert.ok(clear(-2.88+i*.01,z),String(mm));
  }
});

test('补查按朝向和位置计算旋转柜轮廓，换轴后仍需有 60 mm 迈步空间', () => {
  for (const turn of [0,90]) {
    // A synthetic aisle, centred away from both sampling grids.
    const swap = (x:number,z:number):[number,number] => turn ? [z,x] : [x,z];
    const room = {...wet,id:'aisle',boundary:[swap(0,0),swap(2,0),swap(2,1),swap(0,1)]};
    const frame = [footprint({x:0,z:0,w:turn ? .32 : 5,d:turn ? 5 : .32,rotY:0})];
    for (const move of [0,-.002]) {
      const [cx,cz]=swap(1,.8205+move);
      const blocks=frame.concat([footprint({x:cx,z:cz,w:2.2,d:.68,rotY:turn})]);
      const clear=(a:number,b:number)=>!!roomAt([room],a,b)&&!blocks.some(o=>overlap(o,footprint({x:a,z:b,w:.32,d:.32,rotY:0})));
      const station=insideStation(room,false,clear,blocks);
      if (move) { assert.equal(station,null); continue; }
      assert.ok(station && clear(station.x,station.z));
      assert.ok([-.06,.06].some(step=>clear(station.x+(turn?0:step),station.z+(turn?step:0))));
    }
  }
});
