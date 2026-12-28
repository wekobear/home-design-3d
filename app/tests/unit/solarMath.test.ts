import test from 'node:test';
import assert from 'node:assert/strict';
import { demoSun, localSun, solarMask, solarPosition, type SunSettings } from '../../src/scene/solarMath';
import { roomAt } from '../../src/scene/furnitureStaging';
import type { HouseData } from '../../src/types/house';
import rawHouse from '../../src/data/house.json';

const house = rawHouse as unknown as HouseData;
const settings: SunSettings = {hour:8,season:'spring',latitude:30,north:0,lamp:0,warmth:3200};
const near = (value: number, target: number) => assert.ok(Math.abs(value-target)<1e-6);

test('太阳时正午的太阳高度符合纬度和节气，夜间在地平线下', () => {
  const noon = {...settings,hour:12};
  near(solarPosition(noon).altitude,60);
  near(solarPosition(noon).azimuth,180);
  near(solarPosition({...noon,season:'summer'}).altitude,83.44);
  near(solarPosition({...noon,season:'winter'}).altitude,36.56);
  assert.ok(solarPosition({...settings,hour:23}).altitude < 0);
});

test('顺时针调整北向旋转图上光线，不改变地理方位和太阳高度', () => {
  const a = solarPosition(settings);
  const b = solarPosition({...settings,north:90});
  assert.ok(a.x > 0 && a.z > 0);
  near(a.azimuth,b.azimuth);
  near(a.altitude,b.altitude);
  near(b.x,-a.z);
  near(b.z,a.x);
  near(Math.hypot(b.x,b.y,b.z),1);
});

function at(h: HouseData, hour: number, x: number, z: number, s: SunSettings = settings) {
  let lit = false;
  solarMask(h)(solarPosition({...s,hour}), (boundary,shadow) => {
    if (roomAt([{...house.rooms[0],boundary}],x,z)) lit = !shadow;
  });
  return lit;
}

test('假设图上方为北，原户型早晨照到客厅、书房、主卧，午后转到次卧，入夜没有直射', () => {
  for (const [x,z] of [[2.5,-2.45],[3,0],[1.5,-7]]) {
    assert.ok(at(house,8,x,z), '未照到 '+[x,z]);
    assert.ok(!at(house,16,x,z));
    assert.ok(!at(house,21,x,z));
  }
  assert.ok(at(house,16,-4.3,-5.4));
  assert.ok(!at(house,8,-4.3,-5.4));
});

test('窗框、窗台和新增隔墙能截断日照，反向绘制外墙不改变投影', () => {
  const h = structuredClone(house);
  const east = h.walls.find(w => w.id==='w_east_living')!;
  east.points.reverse();
  assert.ok(at(h,8,2.5,-2.45));
  assert.ok(!at(h,8,5.1,-2.45));
  const win = h.openings.find(o => o.wall===east.id)!;
  const sun = solarPosition(settings);
  const bar = win.center[1] + (win.width-.042)/6 - (win.center[0]-2.5)*sun.z/sun.x;
  assert.ok(!at(h,8,2.5,bar));
  h.walls.push({id:'partition',kind:'interior',height:2.8,thickness:.12,points:[[3,-4],[3,-1]]});
  assert.ok(!at(h,8,2.5,-2.45));
});


test('本地节气时差只换算一次，冬至下午从客厅窗入射，夏至傍晚转向另一侧', () => {
  const demo:SunSettings = {...settings,north:demoSun.north,latitude:demoSun.latitude,season:demoSun.season,hour:demoSun.hour};
  const winter = localSun(demo,demoSun.longitude);
  near(winter.hour,15.53);
  near(demo.hour,15.5);
  const sun = solarPosition(winter);
  // 冬至 15:30（北京时）：太阳位于西南、高度约 16°，光线指向图面东侧（地理朝南）的客厅窗
  assert.ok(sun.altitude>15 && sun.altitude<18);
  assert.ok(sun.azimuth>228 && sun.azimuth<232);
  assert.ok(sun.x>.5 && sun.z>.6);
  assert.ok(at(house,15.5,4.5,-3.3,demo), '冬至下午未照进客厅');
  const summer = solarPosition(localSun({...demo,season:'summer',hour:18.5},demoSun.longitude));
  // 夏至 18:30：太阳仍在地平线上，但已转到西北（图面另一侧），客厅窗背光
  assert.ok(summer.altitude>0 && summer.altitude<10);
  assert.ok(summer.x<0 && summer.z>.8);
  assert.ok(!at(house,18.5,4.5,-3.3,{...demo,season:'summer'}), '夏至傍晚客厅仍被直射');
  const midnight = solarPosition(localSun({...demo,hour:0},demoSun.longitude));
  assert.ok(midnight.altitude<0);
  // 非中央经度按每度 4 分钟换算（虚拟整十经度样本，仅验证算法）
  near(localSun({...demo,hour:12},110).hour,11.3633333333333);
  near(localSun({...demo,hour:12},130).hour,12.6966666666667);
});
