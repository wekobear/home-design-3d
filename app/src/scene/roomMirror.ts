import * as THREE from 'three';

// Front surfaces of the glass inserts in build-interior.py (plan metres).
const mirrors = new Map([
  ['bath_main',{batch:'builtins_bath_main',center:new THREE.Vector3(-.92,1.4445,-7.876),
    normal:new THREE.Vector3(0,0,1),width:.726,height:.805}],
  ['bath_second_dry',{batch:'builtins_high_mirror',center:new THREE.Vector3(-1.529,1.4265,-4.97),
    normal:new THREE.Vector3(-1,0,0),width:.524,height:.769}],
  ['entry',{batch:'builtins_high_entry',center:new THREE.Vector3(.754,1.637,.8975),
    normal:new THREE.Vector3(0,0,-1),width:.852,height:.852}],
]);

// Fit the virtual camera to the mirror, not the screen. The mirror itself is
// the near plane, clipping the wall and frame behind the glass. Turning the
// eye in place changes only the screen projection, never the stored image.
export function mirrorProjection(camera:THREE.PerspectiveCamera, eye:THREE.Vector3,
  center:THREE.Vector3, normal:THREE.Vector3, width:number, height:number, depth=180) {
  const offset=eye.clone().sub(center);
  const d=offset.dot(normal);
  if(d<.015)return false;
  camera.position.copy(eye).addScaledVector(normal,-2*d);
  camera.lookAt(camera.position.clone().add(normal));
  const right=normal.clone().cross(camera.up);
  const x=-offset.dot(right), y=-offset.y;
  camera.near=d;
  camera.far=d+depth;
  camera.projectionMatrix.makePerspective(x-width/2,x+width/2,y+height/2,y-height/2,d,camera.far);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  return true;
}

export function createRoomMirror(scene:THREE.Scene,details:THREE.Object3D,compact:boolean){
  const camera=new THREE.PerspectiveCamera();
  const size=compact ? 160 : 384;
  const target=new THREE.WebGLRenderTarget(size,size);
  const glass=new THREE.MeshBasicMaterial({map:target.texture,color:0xe9f2f4});
  const rectangle=new THREE.PlaneGeometry(),round=new THREE.CircleGeometry(.5,36);
  for(const geometry of [rectangle,round]){
    const uv=geometry.attributes.uv;
    for(let i=0;i<uv.count;i++)uv.setX(i,1-uv.getX(i));
  }
  const surface=new THREE.Mesh<THREE.BufferGeometry>(rectangle,glass);
  surface.name='RoomMirror';
  surface.visible=false;
  scene.add(surface);
  const frustum=new THREE.Frustum(), matrix=new THREE.Matrix4();
  const previous=new THREE.Vector3();
  let cached:string|undefined;
  let allocated=false, compiled=false;
  let idle:number|undefined;
  function release(){
    if(idle!==undefined){cancelIdleCallback(idle);idle=undefined;}
    surface.visible=false;
    cached=undefined;
    if(!allocated)return;
    target.dispose();
    rectangle.dispose();
    round.dispose();
    allocated=false;
  }
  function compile(renderer:THREE.WebGLRenderer,eye:THREE.PerspectiveCamera,room:string,
    link:(r:THREE.WebGLRenderer,c:THREE.Camera)=>void){
    const insert=mirrors.get(room);
    if(compiled || !insert || !details.getObjectByName(insert.batch)?.visible)return;
    linkReflection(renderer,eye,link);
  }
  function linkReflection(renderer:THREE.WebGLRenderer,eye:THREE.PerspectiveCamera,
    link:(r:THREE.WebGLRenderer,c:THREE.Camera)=>void){
    const prior=renderer.getRenderTarget();
    try {
      renderer.setRenderTarget(target);
      allocated=true;
      link(renderer,eye);
      compiled=true;
    }finally{renderer.setRenderTarget(prior);}
  }
  function prepare(renderer:THREE.WebGLRenderer,eye:THREE.PerspectiveCamera|undefined,room:string,
    compile:(r:THREE.WebGLRenderer,c:THREE.Camera)=>void){
    const insert=mirrors.get(room);
    if(!eye || !insert || !details.visible || !details.getObjectByName(insert.batch)?.visible){
      release();
      // Offscreen passes need a different output color space. Once the
      // detailed interior is visible, submit those links in idle time
      // instead of making the first room with glass wait for the driver.
      if(eye && !insert && details.visible && !compiled && typeof requestIdleCallback==='function' &&
        renderer.extensions.has('KHR_parallel_shader_compile')){
        idle=requestIdleCallback(()=>{
          idle=undefined;
          if(compiled || !details.visible || renderer.getContext().isContextLost())return;
          // Keep only the linked programs, never a dormant framebuffer.
          try{linkReflection(renderer,eye,compile);}
          finally{release();}
        });
      }
      return;
    }
    const {center,normal,width,height}=insert;
    surface.geometry=room==='entry'?round:rectangle;
    surface.position.copy(center);
    surface.scale.set(width,height,1);
    surface.lookAt(center.clone().add(normal));
    surface.updateMatrixWorld();
    eye.updateMatrixWorld();
    frustum.setFromProjectionMatrix(matrix.multiplyMatrices(eye.projectionMatrix,eye.matrixWorldInverse));
    // No nested render or feedback. The sole reflective surface is absent
    // from every reflection pass and the backing remains part of the model.
    surface.visible=false;
    if(!frustum.intersectsObject(surface))return;
    if(cached!==room || !previous.equals(eye.position)){
      // The original main bath opens to the right of the mirror. If the
      // eye is beyond its right edge, every reflected ray goes left into
      // the unbroken screen/partition (z <= -6.02), never the doorway.
      // Clip beyond those walls instead of submitting the apartment behind.
      const enclosed=room==='bath_main' && eye.position.x>=center.x+width/2;
      if(!mirrorProjection(camera,eye.position,center,normal,width,height,enclosed?2:180))return;
      const prior=renderer.getRenderTarget();
      try {
        renderer.setRenderTarget(target);
        allocated=true;
        if(!compiled){compile(renderer,camera);compiled=true;}
        renderer.render(scene,camera);
        previous.copy(eye.position);
        cached=room;
      } finally {
        renderer.setRenderTarget(prior);
      }
    }
    surface.visible=true;
  }
  return {compile,prepare,release,invalidate(){cached=undefined;},reset(){release();compiled=false;}};
}
