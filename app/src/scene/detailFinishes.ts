import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// build-interior.py batches many unrelated surfaces into the same primitive.
// Separate only complete triangles, sharing the source attributes and UVs.
function separate(mesh:THREE.Mesh, select:(x:number,y:number,z:number)=>boolean, expected?:number) {
  const {index,attributes}=mesh.geometry;
  if(!index)return;
  const kept:number[]=[], part:number[]=[];
  const p=attributes.position;
  for(let i=0;i<index.count;i+=3){
    const a=index.getX(i), b=index.getX(i+1), c=index.getX(i+2);
    const inside=(j:number)=>select(p.getX(j),p.getY(j),p.getZ(j));
    (inside(a)&&inside(b)&&inside(c)?part:kept).push(a,b,c);
  }
  if(!kept.length || !part.length || (expected!==undefined && part.length!==expected))return;
  mesh.geometry.setIndex(kept);
  const g=new THREE.BufferGeometry();
  for(const [key,value] of Object.entries(attributes))g.setAttribute(key,value);
  g.setIndex(part);
  return g;
}

// Match the GLB's three-component untextured colour attribute. Otherwise
// the viewer compiles a separate lighting program per small attachment.
function tinted(g:THREE.BufferGeometry, tint:number){
  const c=new THREE.Color(tint),n=g.attributes.position.count;
  const rgb=new THREE.Float32BufferAttribute(new Float32Array(n*3),3);
  for(let i=0;i<n;i++)rgb.setXYZ(i,c.r,c.g,c.b);
  return g.setAttribute('color',rgb);
}

function solid(g:THREE.BufferGeometry, tint:number, finish:THREE.MeshStandardMaterial){
  return new THREE.Mesh(tinted(g,tint),finish);
}

// The west-wall urinal in bathroom() had a flat slab intersecting a bowl
// and a blue disc. Loft a continuous return from the trap to the splashback,
// retaining its original .326 x .286 footprint, lip height and .976 top.
export function urinalShell(){
  const geometry=new THREE.BufferGeometry();
  const positions:number[]=[], indices:number[]=[], colors:number[]=[];
  const count=48;
  // front, rear, half width, front height, rear height, diffuse visibility
  const rings=[
    [-.918,-.920,.001,.349,.349,.62],
    [-.863,-1.046,.084,.349,.36,.76],
    [-.808,-1.08,.114,.388,.421,.83],
    [-.767,-1.08,.14,.464,.75,.96],
    [-.754,-1.08,.143,.510,.953,.98],
    [-.755,-1.072,.142,.524,.973,1],
    [-.765,-1.037,.137,.533,.976,1],
    [-.775,-1.013,.129,.532,.971,.99],
    [-.783,-1.006,.121,.522,.961,.93],
    [-.795,-1.019,.113,.493,.919,.79],
    [-.825,-1.035,.105,.463,.663,.73],
    [-.863,-1.022,.083,.433,.493,.66],
    [-.898,-.981,.042,.417,.418,.58],
    [-.915,-.965,.025,.415,.415,.51],
    [-.939,-.941,.001,.415,.415,.48],
  ];
  for(const [j,[front,rear,width,low,high,light]] of rings.entries()){
    for(let i=0;i<count;i++){
      const angle=i*2*Math.PI/count, u=Math.cos(angle);
      const rise=THREE.MathUtils.smoothstep(-u,-.24,.84);
      const h=low+(high-low)*rise;
      const back=j>=4 && j<=8 && u<0 ? Math.max(-1,u*1.17) : u;
      positions.push(rear+(front-rear)*(.5+.5*back),h,-6.438+width*Math.sin(angle));
      colors.push(light,light*.983,light*.94);
      if(j){
        const a=(j-1)*count+i,b=(j-1)*count+(i+1)%count;
        indices.push(a,a+count,b,b,a+count,b+count);
      }
    }
  }
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function plumbing(group:THREE.Group, porcelain:THREE.MeshStandardMaterial) {
  const shell=new THREE.Mesh(urinalShell(),porcelain);
  shell.name='Urinal';
  group.add(shell);
  const steel=(group.getObjectByName('builtins_bath_main_wc_Brushed') as THREE.Mesh).material as THREE.MeshStandardMaterial;
  const drain=new THREE.CylinderGeometry(.024,.025,.005,24).translate(-.94,.417,-6.438);
  const jet=new THREE.CylinderGeometry(.016,.018,.018,20).rotateZ(-Math.PI/2).translate(-1.012,.883,-6.438);
  group.add(solid(drain,0xa4adaf,steel),solid(jet,0xa4adaf,steel));
  // Seat the back on the partition at x = -1.090 without moving the bowl.
  const mount=new THREE.BoxGeometry(.033,.44,.119).translate(-1.073,.724,-6.438);
  group.add(solid(mount,0xc1c1ba,porcelain));
}

// Fit the loose throw to the duvet loft used by build-interior.py. The
// original strips had independent wave functions, leaving a 4-9 cm air gap.
function fitThrow(g:THREE.BufferGeometry){
  const {position:p,color}=g.attributes;
  for(let i=0;i<p.count;i++){
    const x=p.getX(i)-2.6,z=p.getZ(i)+6.85;
    if(z<.26 || z>.87 || p.getY(i)<.30 || Math.abs(x)>.761)continue;
    const u=.5+Math.asin(x/.761)/2.93;
    const drop=Math.max(0,(Math.abs(u-.5)-.423)*13)**1.7;
    const v=(z+.371-.021*Math.sin(13*u+.5)-.012*Math.sin(24*u+2))/1.35;
    if(color.getY(i)>color.getX(i)){
      const base=.548+.016*Math.sin(u*11+v*3)+.011*Math.sin(u*38+v*2)+.008*Math.sin(v*17-7*u);
      const hem=.019+.004*Math.sin(51*u+13*v);
      p.setXYZ(i,p.getX(i)+Math.sign(x)*.012*drop,base-.212*drop+hem,p.getZ(i));
    }else if(p.getY(i)>.47){
      const d=Math.abs(z-.568);
      const shade=.77+.23*THREE.MathUtils.smoothstep(d,.208,.30);
      color.setXYZ(i,color.getX(i)*shade,color.getY(i)*shade,color.getZ(i)*shade);
    }
  }
}

// In the reference batch the sink and drain were two solid plates on an
// unbroken worktop. Cut the three hidden caps, then roll the original rim
// down into the cabinet. The depth is illustrative, within its existing box.
function kitchenSink(scene:THREE.Group){
  const part=(name:string)=>scene.getObjectByName('builtins_kitchen_'+name);
  const top=part('Kitchen_worktop'),cabinet=part('Satin'),doors=part('Natural_oak'),metal=part('Brushed');
  if(!(top instanceof THREE.Mesh && cabinet instanceof THREE.Mesh &&
    doors instanceof THREE.Mesh && metal instanceof THREE.Mesh))return;
  const cap=(x:number,y:number,z:number)=>x< -4.86 && z<.37 && (z<.34||z>.36) &&
    (Math.abs(y-.813)<.0001||Math.abs(y-.86)<.0001);
  if(!separate(top,cap))return;
  separate(cabinet,(x,y,z)=>x< -4.86 && z<.36 && Math.abs(y-.817)<.0001);
  separate(doors,(x,y,z)=>x< -4.86 && z<.37 && Math.abs(y-.792)<.0001);
  separate(metal,(x,y,z)=>x>=-5.36 && x< -4.92 && z<.3 && y>.85 && y<.90);

  function rect(x:number,z:number,w:number,d:number){
    return new THREE.Shape([[-w,-d],[w,-d],[w,d],[-w,d]].map(([u,v])=>new THREE.Vector2(x+u,-z+v)));
  }
  const stone=rect(-5.18,.015,.313,.352);
  stone.holes.push(rect(-5.14,.01,.204,.264));
  const slab=new THREE.ShapeGeometry(stone).rotateX(-Math.PI/2).translate(0,.86,0);
  const {uv,position}=slab.attributes;
  const color=new THREE.Float32BufferAttribute(new Float32Array(4*uv.count),4);
  for(let i=0;i<uv.count;i++){
    uv.setXY(i,position.getX(i),1+position.getZ(i));
    color.setXYZW(i,.784,.745,.672,1);
  }
  slab.setAttribute('color',color);
  top.add(new THREE.Mesh(slab,top.material));

  const points:number[]=[],indexes:number[]=[],shades:number[]=[];
  const rings=[
    [.2175,.281,.008,.859,.49],[.2175,.281,.008,.869,.69],[.214,.278,.011,.872,.78],
    [.196,.250,.023,.872,.72],[.192,.246,.026,.868,.58],[.184,.238,.031,.757,.32],
    [.172,.226,.036,.743,.29],[.159,.213,.041,.739,.4],
  ];
  for(const [j,[w,d,r,y,shade]] of rings.entries()){
    for(let i=0;i<24;i++){
      const quadrant=Math.floor(i/6);
      const a=(quadrant+(i%6)/5)*Math.PI/2;
      const x=(quadrant===0||quadrant===3?1:-1)*(w-r)+r*Math.cos(a);
      const z=(quadrant<2?1:-1)*(d-r)+r*Math.sin(a);
      points.push(-5.14+x,y,.01+z);
      shades.push(shade*.92,shade*.97,shade);
      if(j){
        const u=(j-1)*24+i,v=(j-1)*24+(i+1)%24;
        indexes.push(u,u+24,v,v,u+24,v+24);
      }
    }
  }
  const bottom=points.length/3-24;
  for(let i=1;i<23;i++)indexes.push(bottom,bottom+i+1,bottom+i);
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
  g.setAttribute('color',new THREE.Float32BufferAttribute(shades,3));
  g.setIndex(indexes);
  g.computeVertexNormals();
  const sink=new THREE.Mesh(g,metal.material);
  sink.name='Inset sink';
  metal.add(sink);
  const drain=new THREE.CylinderGeometry(.038,.038,.005,24).translate(-5.145,.741,.012);
  metal.add(solid(drain,0x424444,metal.material));
}

// Keep the same centre and section dimensions as build-interior.py. A
// filtered colour map represents small jets without subpixel mesh edges.
function sprayFace(){
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=256;
  const c=canvas.getContext('2d');
  if(!c)return;
  c.translate(128,128);
  const disc=(x:number,y:number,r:number,color:string)=>{
    c.fillStyle=color;
    c.beginPath();
    c.arc(x,y,r,0,2*Math.PI);
    c.fill();
  };
  c.fillStyle='#818987';
  c.fillRect(-128,-128,256,256);
  disc(0,0,125,'#c9cfcd');
  disc(0,0,121,'#a5aeaf');
  disc(0,0,119,'#bbc1c0');
  for(let ring=0;ring<5;ring++){
    const count=ring ? 7*ring : 1;
    for(let i=0;i<count;i++){
      const a=(i+ring*.37)*2*Math.PI/count;
      const x=ring*26.5*Math.cos(a),y=ring*26.5*Math.sin(a);
      disc(x,y,5.7,'#858e8e');
      disc(x,y-.65,4.6,'#e4e9e6');
      disc(x,y,2.9,'#313939');
    }
  }
  const map=new THREE.CanvasTexture(canvas);
  map.colorSpace=THREE.SRGBColorSpace;
  const plate=new THREE.CircleGeometry(.097,64).rotateX(Math.PI/2).translate(-2.32,2.046,-6.13);
  // Match the already linked RGBA/map variant used by the counters.
  const rgba=new Float32Array(plate.attributes.position.count*4).fill(1);
  plate.setAttribute('color',new THREE.BufferAttribute(rgba,4));
  const face=new THREE.Mesh(plate,new THREE.MeshStandardMaterial({
    name:'Spray plate',side:THREE.DoubleSide,vertexColors:true,map,metalness:.29,roughness:.42,
  }));
  face.name='Spray plate';
  return face;
}

function shower(mesh:THREE.Mesh){
  if(!(mesh.material instanceof THREE.MeshStandardMaterial) || mesh.geometry.index?.count!==1140)return;
  const face=sprayFace();
  if(!face)return;
  const caps=separate(mesh,(_x,y)=>Math.abs(y-2.046)<.0001 || Math.abs(y-2.05)<.0001 || Math.abs(y-2.084)<.0001,504);
  if(!caps)return;
  const steel=mesh.material.clone();
  steel.name='Shower steel';
  steel.metalness=.68;
  steel.roughness=.32;
  const {color,position:p,normal}=mesh.geometry.attributes;
  for(let i=0;i<p.count;i++){
    const x=p.getX(i)+2.32,z=p.getZ(i)+6.361;
    if(Math.abs(Math.hypot(x,z)-.016)<.0001 && Math.abs(normal.getY(i))<.01)
      normal.setXYZ(i,x/.016,0,z/.016);
    color.setXYZ(i,.224,.248,.257);
  }
  // A rolled lip around the original inset. The outer diameter stays 224 mm.
  const rings=[[.097,2.046],[.099,2.046],[.1,2.047],[.1,2.05],[.108,2.05],
    [.111,2.051],[.112,2.054],[.112,2.080],[.111,2.083],[.108,2.084],[0,2.084]];
  const rim=new THREE.LatheGeometry(rings.map(([r,y])=>new THREE.Vector2(r,y)),64).translate(-2.32,0,-6.13);
  const parts=[mesh.geometry,tinted(rim,0x8c9599)];
  // The mixer and riser previously stopped 22 and 39 mm short of the tile.
  for(const [x,y] of [[-2.32,2.089],[-2.406,.929],[-2.234,.929]]){
    const flange=new THREE.CylinderGeometry(.029,.032,.009,20).rotateX(Math.PI/2).translate(x,y,-6.415);
    const neck=new THREE.CylinderGeometry(.016,.017,.046,16).rotateX(Math.PI/2).translate(x,y,-6.389);
    parts.push(tinted(flange,0x757f83),tinted(neck,0x818b8f));
  }
  mesh.geometry=mergeGeometries(parts);
  mesh.material=steel;
  mesh.add(face);
}

function balconyCeramics(mesh:THREE.Mesh,ceramic:THREE.MeshStandardMaterial){
  // Leave the stone slabs and planter intact. Cups, handles and the vase
  // shared the countertop grain, including its UV seams across the rim.
  // Verify all seven shells and the vase before exchanging any triangles.
  const vessels=separate(mesh,(x,y,z)=>
    (x> -3.74 && x< -3.26 && y>1.4 && z< -3.09) ||
    (x> -3.6 && x< -3.47 && y>.87 && z> -2.76 && z< -2.66) ||
    (x> -3.15 && x< -2.99 && y>.9005 && z> -1.21 && z< -1.05),6324);
  if(!vessels)return;
  // Same profiles as cup() and vase(), with continuous handle bends and
  // a rolled return at the mouth instead of a solid white cap over the stems.
  function vessel(profile:number[][],steps:number){
    const geo=tinted(new THREE.LatheGeometry(profile.map(([r,y])=>new THREE.Vector2(r,y)),steps),0xfaf6ec);
    const c=geo.attributes.color;
    for(let i=0;i<c.count;i++){
      const shade=profile[i%profile.length][2];
      c.setXYZ(i,c.getX(i)*shade,c.getY(i)*shade,c.getZ(i)*shade);
    }
    return geo;
  }
  const vase=vessel([[0,0,.46],[.05,0,.52],[.054,.002,.67],[.08,.069,.96],[.083,.085,1],
    [.076,.13,1],[.041,.175,.98],[.037,.184,1],[.035,.228,1],[.034,.23,1],
    [.029,.23,.94],[.028,.226,.51],[.028,.189,.16],[0,.185,.1]],32)
    .scale(.836,.836,.836).translate(-3.072,.901,-1.128);
  const cup=vessel([[0,0,.52],[.034,0,.58],[.04,.012,.89],[.043,.08,1],
    [.042,.083,1],[.038,.083,.98],[.037,.072,.69],[0,.071,.5]],20);
  const handle=tinted(new THREE.TorusGeometry(.026,.005,6,14,3.2),0xfaf6ec)
    .rotateZ(-1.6).translate(.043,.046,0);
  const mug=mergeGeometries([cup,handle]);
  const parts=[vase,mug.clone().translate(-3.55,.878,-2.71)];
  for(const y of [1.404,1.783])for(const x of [-3.68,-3.515,-3.35])
    parts.push(mug.clone().translate(x,y,-3.139));
  const g=mergeGeometries(parts);
  const ware=new THREE.Mesh(g,ceramic);
  ware.name='Glazed drinkware';
  mesh.add(ware);
}

function enamel(mesh:THREE.Mesh){
  if(!(mesh.material instanceof THREE.MeshStandardMaterial))return;
  // Only the painted appliance cases. Keep the brass, handles, washer
  // fittings and display on the original finishes.
  const selected=separate(mesh,(x,y,z)=>
    (x> -4.79 && x< -4.05 && (z< -2.604 || Math.abs(z+2.5635)<.0001)) ||
    (x> -3.72 && x< -3.38 && z> -3.1 && z< -2.62 && y>.849 && y<1.171 && (z< -2.82 || y<.9)),948);
  if(!selected)return;
  const finish=mesh.material.clone();
  finish.name='Appliance enamel';
  finish.roughness=.34;
  finish.metalness=.38;
  // Never modify the source batch's shared attributes. Round only the
  // sharp refrigerator door edges, within the original 43 mm thickness.
  const separateCases=new THREE.Mesh(selected,finish);
  const doors=separate(separateCases,(x,_y,z)=>x< -4 &&
    (Math.abs(z+2.6065)<.0001 || Math.abs(z+2.5635)<.0001),72);
  const parts=[selected.toNonIndexed()];
  if(doors)for(const [y,h] of [[.06,.66],[.75,1.14]]){
    const panel=new RoundedBoxGeometry(.711,h,.043,1,.007).translate(-4.42,y+h/2,-2.585);
    parts.push(tinted(panel,0xb9bebc));
  }
  // The two brass dials begin 15 mm in front of the case. Recess their
  // stems into the fascia without moving or repainting the original dials.
  for(const x of [-3.635,-3.492]){
    const stem=new THREE.CylinderGeometry(.017,.019,.018,16).rotateX(Math.PI/2).translate(x,1.117,-2.818);
    parts.push(tinted(stem.toNonIndexed(),0x4d5252));
  }
  const body=mergeGeometries(parts);
  const {position:p,color}=body.attributes;
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i);
    const door=x< -4 && z> -2.61;
    const height=door?(y>.73?(y-.75)/1.14:(y-.06)/.66):x< -4?y/1.9:(y-.85)/.32;
    const t=.76+.28*THREE.MathUtils.clamp(height,0,1);
    if(door)color.setXYZ(i,.477*t,.514*t,.527*t);
    else color.setXYZ(i,.079*t,.087*t,.094*t);
  }
  const cases=new THREE.Mesh(body,finish);
  cases.name='Painted appliances';
  mesh.add(cases);
}

export function refineFinishes(scene:THREE.Group) {
  const source=scene.getObjectByName('builtins_bath_main_wc_Porcelain');
  if(!(source instanceof THREE.Mesh))return;
  const ceramic=source.material.clone() as THREE.MeshStandardMaterial;
  ceramic.name='Glazed ceramic';
  ceramic.map=null;
  kitchenSink(scene);
  const parts:THREE.Mesh[]=[];
  scene.traverse(o=>{if(o instanceof THREE.Mesh)parts.push(o);});
  for(const mesh of parts){
    const {name,material}=mesh;
    if(name==='builtins_high_shower')shower(mesh);
    if(name==='builtins_balcony_living_Brushed')enamel(mesh);
    if(name==='builtins_balcony_living_Porcelain')balconyCeramics(mesh,ceramic);
    if(name==='builtins_window_Linen'){
      // The folds nearest the glass overlapped the sill by up to 14 mm.
      // Ease only those peaks out past the 145 mm sill return.
      const p=mesh.geometry.attributes.position;
      for(let i=0;i<p.count;i++){
        const x=p.getX(i), wall=x<0 ? -6.522 : x<4.5 ? 4.348 : 5.166;
        const distance=Math.abs(x-wall);
        if(distance<.161)p.setX(i,wall-Math.sign(wall)*(.149+(distance-.131)*.4));
      }
    }
    if(name==='f_bed_1_Linen')fitThrow(mesh.geometry);
    if(name==='builtins_bath_main_wc_Brushed'){
      const pane=separate(mesh,(x,y)=>x< -2.5 && y>=.0249);
      if(pane)mesh.add(new THREE.Mesh(pane,new THREE.MeshBasicMaterial({
        name:'Shower glass',color:0xbedce1,side:THREE.DoubleSide,forceSinglePass:true,transparent:true,depthWrite:false,opacity:.12,
      })));
    }
    if(/^builtins_(bath_main|bath_second_dry|kitchen)_Brushed$/.test(name)){
      // Preserve brass pulls and the dark hob. The neutral mixer surfaces
      // in these batches had the reflectance of black paint.
      const {position,color,normal}=mesh.geometry.attributes;
      for(let i=0;i<position.count;i++){
        const x=position.getX(i),y=position.getY(i),z=position.getZ(i);
        if(y<.79 || color.getX(i)>.09 || color.getX(i)<.05)continue;
        color.setXYZ(i,.373,.405,.422);
        if(Math.abs(normal.getY(i))>.001)continue;
        for(const [cx,cz] of [[-.92,-7.825],[-1.518,-4.97],[-5.41,.01],[-5.22,.01]]){
          const r=Math.hypot(x-cx,z-cz);
          if(Math.abs(r-.017)<.0001)normal.setXYZ(i,(x-cx)/r,0,(z-cz)/r);
        }
      }
    }
    if(Array.isArray(material)||material.name!=='Porcelain')continue;
    if(name==='builtins_bath_main_wc_Porcelain'){
      if(separate(mesh,(x,_y,z)=>x<-.7 && z>-6.6))plumbing(scene.getObjectByName('builtins_bath_main_wc') as THREE.Group,ceramic);
      mesh.material=ceramic;
    }else if(/^builtins_bath_(main|second_dry)_Porcelain$/.test(name)||name==='f_coffee_1_Porcelain'){
      const top=name.startsWith('f_coffee') ? .4481 : .8001;
      const slab=separate(mesh,(_x,y)=>y<=top);
      if(slab){
        mesh.add(new THREE.Mesh(slab,material));
        mesh.material=ceramic;
      }
    }else if(/^(builtins_(hob|entry_tray|high_study|bath_second_wet|feeder)|f_(side_2|plant_1|dtable_1))_Porcelain$/.test(name)){
      mesh.material=ceramic;
    }else if(name==='builtins_high_kitchen_Porcelain'||name==='builtins_high_tile'){
      mesh.material=ceramic;
    }
    if(mesh.material===ceramic){
      const {color}=mesh.geometry.attributes;
      if(color.itemSize===4){
        const rgb=new THREE.Float32BufferAttribute(new Float32Array(color.count*3),3);
        for(let i=0;i<color.count;i++)rgb.setXYZ(i,color.getX(i),color.getY(i),color.getZ(i));
        mesh.geometry.setAttribute('color',rgb);
      }
    }
  }
}
