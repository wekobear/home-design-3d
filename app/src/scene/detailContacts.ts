import * as THREE from 'three';

// Sub-texel contacts around taps, shelf edges and the recessed plinths are
// lost in the whole-house height map. A single local batch follows each
// GLB group's visibility/transform. Values describe the existing supports
// in build-interior.py. Never draw on a second plane through a doorway.
export function detailContacts(scene:THREE.Group) {
  const shade=new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,side:THREE.DoubleSide,forceSinglePass:true,
    vertexShader:`
      attribute vec4 falloff;
      varying vec2 offset;
      varying vec4 shape;
      void main(){
        shape=falloff; offset=uv;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      varying vec2 offset;
      varying vec4 shape;
      void main(){
        vec2 d=max(abs(offset)-shape.xy,0.);
        float contact=1.-smoothstep(0.,shape.z,length(d));
        gl_FragColor=vec4(0.,0.,0.,contact*shape.w);
      }`,
  });
  const positions:number[]=[],offsets:number[]=[],shape:number[]=[];
  function patch(x:number,y:number,z:number,w:number,h:number,spread:number,strength:number,
    plane:'floor'|'back'|'side'='floor'){
    for(const k of [0,1,2,2,3,0]){
      const u=(k===0||k===3?-1:1)*(w+spread), v=(k<2?-1:1)*(h+spread);
      positions.push(x+(plane==='side'?0:u),y+(plane==='floor'?0:v),z+(plane==='side'?u:plane==='floor'?v:0));
      offsets.push(u,v);
      shape.push(w,h,spread,strength);
    }
  }
  function batch(name:string){
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    geometry.setAttribute('uv',new THREE.Float32BufferAttribute(offsets,2));
    geometry.setAttribute('falloff',new THREE.Float32BufferAttribute(shape,4));
    const contacts=new THREE.Mesh(geometry,shade);
    contacts.name='Local occlusion';
    scene.getObjectByName(name)?.add(contacts);
    positions.length=offsets.length=shape.length=0;
  }
  const floor=.002;
  for(const [x,z,w,d] of [[-.92,-7.63,1.04,.51],[-1.71,-4.97,.52,.75]]){
    patch(x,floor,z,w/2-.038,d/2-.038,.095,.29);
  }
  for(const [x,z] of [[-.92,-7.63],[-1.71,-4.97]]){
    patch(x,.801,z,.045,.021,.17,.44);
    const main=x===-.92;
    for(let i=0;i<2;i++)patch(main?x-.412+i*.106:x,.801,main?z:z+.235+i*.078,0,0,.066,.41);
    patch(main?x:x+.192,.801,main?z-.195:z,0,0,.043,.47);
  }
  patch(-.92,1.425,-7.954,.369,.414,.091,.16,'back');
  for(let i=0;i<3;i++)patch(-1.773,.962+i*.321,-7.954,.25,.009,.078,.21,'back');
  patch(-1.089,.647,-6.438,.080,.231,.113,.19,'side');
  patch(.04,floor,-7.54,.018,.079,.175,.55);
  patch(.04,.346,-7.954,.187,.344,.081,.16,'back');
  batch('builtins_bath_main');
  // The recessed kick boards are 30 mm in from each face. A short dark
  // contact at their feet and a wider penumbra underneath the overhang
  // fall off separately. Keep each batch with its own cabinet.
  function plinth(x:number,z:number,w:number,d:number){
    patch(x,floor,z,w/2-.032,d/2-.032,.072,.53);
    patch(x,floor,z,w/2-.044,d/2-.044,.175,.21);
  }
  // Tile face at z = -6.419. Let the mounting feet touch the wall while
  // the pipe casts a much softer shadow across its stand-off.
  for(const [x,y] of [[-2.32,2.089],[-2.406,.929],[-2.234,.929]]){
    patch(x,y,-6.418,0,0,.058,.45,'back');
  }
  patch(-2.32,1.51,-6.418,0,.564,.057,.14,'back');
  patch(-2.32,.925,-6.418,.122,.011,.043,.21,'back');
  batch('builtins_high_shower');
  // Keep each contact on its own supporting surface, clear of the wall
  // and the overhanging part of the coffee tray.
  patch(-3.072,.9006,-1.128,0,0,.08,.51);
  for(const x of [-3.635,-3.492])patch(x,1.117,-2.824,0,0,.037,.42,'back');
  patch(-3.55,.879,-2.71,0,0,.059,.56);
  patch(-3.55,.851,-2.96,.139,.109,.064,.54);
  patch(-3.55,.851,-2.816,.139,.025,.035,.45);
  for(const y of [1.405,1.784]){
    for(const x of [-3.68,-3.515,-3.35])patch(x,y,-3.139,0,0,.058,.53);
    patch(-2.59,y,-3.138,.124,.044,.032,.34);
  }
  plinth(-5.56,-2.89,1.46,.53);
  plinth(-2.93,-2.96,2.22,.395);
  plinth(-5.21,-1.07,2.22,.59);
  plinth(-3.31,-.985,1.51,.39);
  patch(-4.42,floor,-2.89,.339,.281,.098,.56);
  batch('builtins_balcony_living');
  plinth(-3.29,.62,2.6,.55);
  plinth(-5.18,.62,.62,.55);
  plinth(-5.18,.015,.64,.71);
  for(const x of [-4.38,-4.22,-4.06])patch(x,.861,.79,.003,.003,.105,.38);
  patch(-3.06,.861,.665,.34,.199,.045,.39);
  patch(-5.41,.861,.01,0,0,.045,.56);
  batch('builtins_kitchen');
  plinth(2.39,-4.96,3.18,.54);
  patch(3.63,.841,-4.982,.011,.011,.105,.39);
  patch(2.971,.841,-4.947,.062,.042,.073,.28);
  patch(2.355,1.7,-7.954,.58,.31,.078,.18,'back');
  batch('builtins_master_bedroom');
  // Under movable furniture, local contacts follow place(), including edits.
  for(const i of [-1,1])for(const j of [-1,1])patch(4.05+i*.73,floor,-1.75+j*.34,0,0,.112,.56);
  batch('f_sofa_1');
  patch(2.6,floor,-6.85,.661,.933,.12,.43);
  patch(2.6,floor,-6.81,.635,.885,.276,.23);
  batch('f_bed_1');
  patch(3.95,.0156,-2.9,.041,.02,.21,.5);
  patch(4.157,.449,-2.945,0,0,.153,.48);
  batch('f_coffee_1');
}
