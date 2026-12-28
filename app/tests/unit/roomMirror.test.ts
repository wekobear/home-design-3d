import test from 'node:test';
import assert from 'node:assert/strict';
import { PerspectiveCamera, Vector3 } from 'three';
import { mirrorProjection } from '../../src/scene/roomMirror';
import { urinalShell } from '../../src/scene/detailFinishes';
import house from '../../src/data/house.json';

test('镜面从斜视点投影，四边填满目标且近裁剪滤掉镜背，三面朝向都成立',()=>{
  for(const n of [new Vector3(0,0,1),new Vector3(-1,0,0),new Vector3(0,0,-1)]){
    const camera=new PerspectiveCamera(), center=new Vector3(-.92,1.44,-7.876);
    const right=n.clone().cross(camera.up);
    const eye=center.clone().addScaledVector(n,1.2).addScaledVector(right,1.31).addScaledVector(camera.up,.27);
    assert(mirrorProjection(camera,eye,center,n,.74,.8));
    camera.updateMatrixWorld();
    for(const x of [-1,1])for(const y of [-1,1]){
      const edge=center.clone().addScaledVector(right,x*.37).addScaledVector(camera.up,y*.4).project(camera);
      assert(edge.distanceTo(new Vector3(x,y,-1))<1e-5);
    }
    assert(center.clone().addScaledVector(n,-.01).project(camera).z< -1);
    assert(center.clone().addScaledVector(n,.01).project(camera).z> -1);
    assert(!mirrorProjection(camera,center.clone().sub(n),center,n,.74,.8));
  }
});

test('壁挂小便器保留原包围盒，不穿过主卫西隔墙，出口与背部连续',()=>{
  const wall=house.walls.find(w=>w.id==='w_bath_wing_east')!;
  const geometry=urinalShell();
  geometry.computeBoundingBox();
  const box=geometry.boundingBox!;
  assert(box.min.x>wall.points[0][0]+wall.thickness/2);
  assert(box.min.distanceTo(new Vector3(-1.08,.349,-6.581))<.0001);
  assert(box.max.distanceTo(new Vector3(-.754,.976,-6.295))<.0001);
  const adj=new Map<number,number[]>();
  const index=geometry.getIndex()!;
  for(let i=0;i<index.count;i+=3){
    const tri=[index.getX(i),index.getX(i+1),index.getX(i+2)];
    for(const v of tri)adj.set(v,[...adj.get(v)??[],...tri]);
  }
  const reached=new Set([0]);
  for(const v of reached)for(const other of adj.get(v)!)reached.add(other);
  assert.equal(reached.size,geometry.attributes.position.count);
  geometry.dispose();
});
