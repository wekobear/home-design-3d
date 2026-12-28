import { originalFinishes, type Finishes } from '../scene/roomDetails';
import { demoSun, localSun, solarPosition, type SunSettings } from '../scene/solarMath';
import type { FloorSample } from '../scene/daylight';
import { button, el } from './dom';
import { cycleFocus, keepFocusVisible, reveal } from './focus';
import { icon } from './icons';
import { boundsOf } from '../data/designProject';
import type {HouseData,RoomData} from '../types/house';
import { roomPicker } from './navbar';
import { viewportRevision } from './mobileViewport';
import './tour.css';

const initial: SunSettings = { season:'spring', hour:8, north:0, latitude:demoSun.latitude, lamp:.35, warmth:3200 };
const seasons = [['spring','春分'],['summer','夏至'],['autumn','秋分'],['winter','冬至']] as const;
const clock = (value:number) => {
  const n=Math.round(value*60);
  return [Math.floor(n/60),n%60].map(v=>String(v).padStart(2,'0')).join(':');
};

export function createTourControls(container:HTMLElement,house:HouseData,original:boolean,actions:{
  change:()=>void; enter:()=>void; leave:()=>void; move:(x:number,y:number)=>void;
  spin:()=>void; visit:(room:RoomData)=>void; collapsed:()=>void;
}) {
  const settings:SunSettings = original
    ? {...initial,north:demoSun.north,latitude:demoSun.latitude,hour:demoSun.hour,season:demoSun.season}
    : {...initial};
  const localSettings=()=>original ? localSun(settings,demoSun.longitude) : settings;
  let simulation=false;
  let sample:FloorSample='original', roomName='';
  const dock=el('div','tour-dock');
  const panel=el('section','sun-panel');
  panel.setAttribute('aria-label','光照模拟');
  panel.id='sun-panel';
  panel.hidden=true;
  keepFocusVisible(panel);
  panel.addEventListener('keydown', event => cycleFocus(event,panel));
  function toggle(show:boolean) {
    const closing = !show && !panel.hidden;
    const restore = panel.contains(document.activeElement);
    panel.hidden=!show;
    sunButton.setAttribute('aria-expanded',String(show));
    document.body.classList.toggle('sun-open',show);
    if (show) {
      lighting.scrollTop=materials.scrollTop=0;
      reveal(panel.querySelector('.light-tabs [aria-pressed=true]'));
    } else if (restore && !dock.hidden) reveal(sunButton);
    if (closing) actions.collapsed();
  }
  const sunButton=button('光照模拟','sun-button',()=>{
    if(panel.hidden)simulation=true;
    toggle(panel.hidden);
    actions.change();
  });
  sunButton.prepend(icon('sun'));sunButton.id='btn-sun';
  sunButton.setAttribute('aria-controls',panel.id);
  const walk=button('进入室内','',actions.enter);
  walk.id='btn-enter';
  walk.prepend(icon('entry'));
  const back=button('退出室内','',actions.leave);
  back.prepend(icon('back'));back.id='btn-leave';
  const help=el('span','walk-help','拖动环视 · WASD 移动 · 点时间调光换材质');
  const spin=button('360° 环视','',actions.spin);
  spin.id='btn-spin';
  dock.append(walk,back,sunButton,spin,help);
  const locator=el('div','room-locator');
  const mini= document.createElementNS('http://www.w3.org/2000/svg','svg');
  const bounds=boundsOf(house.rooms.flatMap(r=>r.boundary));
  mini.setAttribute('viewBox',[bounds.cx-bounds.width/2-.1,bounds.cz-bounds.depth/2-.1,bounds.width+.2,bounds.depth+.2].join(' '));
  const marker=document.createElementNS('http://www.w3.org/2000/svg','path');
  const size=Math.max(bounds.width,bounds.depth)*.053;
  marker.setAttribute('d','M0 -1.6 L.8 .7 0 .4 -.8 .7 Z');
  function visitFromMap(room:RoomData) {
    if (room!==current) actions.visit(room);
    reveal(back);
  }
  const rooms=house.rooms.map(r=>{
    const shape=document.createElementNS('http://www.w3.org/2000/svg','polygon');
    shape.setAttribute('points',r.boundary.map(p=>p.join(',')).join(' '));
    // Coordinate-free activation (e.g. assistive technology). A pointer
    // already completed its action on release, before the compatibility click.
    shape.onclick=e=>{ if (e.detail===0) visitFromMap(r); };
    mini.append(shape);
    return {shape,r};
  });
  mini.append(marker);
  // Touch adjustment can change both the polygon target and the click
  // coordinates. Only the pointer samples describe where the finger landed.
  function mapRoom(e:PointerEvent) {
    if (!mini.contains(document.elementFromPoint(e.clientX,e.clientY))) return;
    const matrix=mini.getScreenCTM();
    if (!matrix) return;
    const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse());
    const hits=rooms.filter(({shape})=>shape.isPointInFill(p));
    // There is no unambiguous destination on an exact shared boundary.
    return hits.length===1 ? hits[0].r : undefined;
  }
  // The 1px stroke can also extend into the neighbour under a mouse.
  let pointed:RoomData|undefined;
  function pointAt(room?:RoomData) {
    if (pointed===room) return;
    pointed=room;
    for (const {shape,r} of rooms) shape.classList.toggle('pointed',room===r);
  }
  mini.onpointerleave=()=>pointAt();
  let press:{id:number;x:number;y:number;room:RoomData;viewport:number}|undefined;
  function cancelMapPress() {
    press=undefined;
    window.removeEventListener('pointerdown',cancelMapPress,true);
  }
  // Chrome can retarget a tap near the edge to the adjacent native picker.
  // Listen on their common parent and resolve the original point first.
  locator.onpointerdown=e=>{
    if (!e.isPrimary || e.button!==0) return;
    const room=mapRoom(e);
    if (!room) return;
    press={id:e.pointerId,x:e.clientX,y:e.clientY,room,viewport:viewportRevision()};
    mini.setPointerCapture(e.pointerId);
    // Also cancel if another finger lands outside the miniature.
    window.addEventListener('pointerdown',cancelMapPress,true);
  };
  const moved=(e:PointerEvent)=>press && Math.hypot(e.clientX-press.x,e.clientY-press.y)>=5;
  mini.onpointermove=e=>{
    if (e.pointerType==='mouse') pointAt(mapRoom(e));
    if (press?.id===e.pointerId && moved(e)) cancelMapPress();
  };
  mini.onpointercancel=mini.onlostpointercapture=e=>{
    if (press?.id===e.pointerId) cancelMapPress();
  };
  mini.onpointerup=e=>{
    if (press?.id!==e.pointerId) return;
    const room=press.viewport===viewportRevision() && !moved(e) && mapRoom(e)===press.room ? press.room : undefined;
    cancelMapPress();
    if (room) visitFromMap(room);
  };
  const roomLabel=roomPicker(house.rooms, room => {
    actions.visit(room);
    // A blocked destination leaves the viewer in the previous room.
    if (current) roomLabel.value=current.id;
  }, true);
  // Keep native presses on the picker. A touch adjusted into it from
  // the map or the gap must not open the picker on release.
  roomLabel.addEventListener('touchstart',e=>{
    const p=e.changedTouches[0], b=roomLabel.getBoundingClientRect();
    if (p.clientX<b.left || p.clientX>=b.right || p.clientY<b.top || p.clientY>=b.bottom) e.preventDefault();
  },{passive:false});
  // Other mouse buttons and compatibility presses must not blur return.
  locator.onmousedown=e=>{ if (e.target!==roomLabel) e.preventDefault(); };
  locator.append(mini,roomLabel);
  locator.title='点小地图切换房间';

  const close=button('收起','',()=>toggle(false));
  close.setAttribute('aria-label','收起光照面板');close.append(icon('close'));
  const heading=el('div','sun-head',undefined,[el('strong','','光照模拟'),close]);
  const facts=el('span','sun-facts');
  const day=el('div','sun-day');
  const update: (()=>void)[]=[];
  function apply(){
    simulation=true;
    actions.change();
  }
  for(const [key,name] of seasons){
    const b=button(name,'',()=>{settings.season=key;apply();});
    b.dataset.season=key;day.append(b);
    update.push(()=>b.setAttribute('aria-pressed',String(settings.season===key)));
  }
  function slider(key:Exclude<keyof SunSettings,'season'>,name:string,min:number,max:number,step:number,format:(v:number)=>string) {
    const input=el('input');
    input.type='range';input.id='sun-'+key;input.min=String(min);input.max=String(max);input.step=String(step);
    input.setAttribute('aria-label',name);
    const out=el('output');
    out.htmlFor.add(input.id);
    const row=el('label','sun-range '+key,undefined,[el('span','',name),input,out]);
    input.oninput=()=>{settings[key]=input.valueAsNumber;apply();};
    update.push(()=>{
      input.value=String(settings[key]);out.value=format(settings[key]);
      input.setAttribute('aria-valuetext',out.value);
    });
    return row;
  }
  const time=slider('hour',original?'北京时间':'太阳时',0,23.75,.25,clock);
  const ticks=el('div','sun-ticks');
  for(const [hour,label] of [[8.5,'晨光'],[13,'正午'],[16.5,'午后'],[21,'夜晚']] as const) {
    const b=button(label,'',()=>{ settings.hour=hour;apply(); });
    update.push(()=>b.setAttribute('aria-pressed',String(settings.hour===hour)));
    b.dataset.hour=String(hour);ticks.append(b);
  }
  const align=el('details');
  const prefix=el('summary');
  update.push(()=>{
    const demo=original && settings.north===demoSun.north && settings.latitude===demoSun.latitude;
    prefix.textContent=demo ? '示例朝向 · 北纬 '+demoSun.latitude+'°' :
      '朝向与纬度 · '+ (settings.north===0?'上北':settings.north+'°')+' / '+Math.abs(settings.latitude)+'°'+(settings.latitude>=0?'N':'S');
  });
  align.append(prefix,
    slider('north','北偏角',-180,180,1,n=>n+'°'),
    slider('latitude','纬度',-75,75,.01,n=>n+'°'),
    el('p','','图纸上方为 0°，向右顺时针为正。'+(original?'已按经度和节气换算太阳时。':'')+'未计入楼外遮挡。'));
  if(original)align.append(button('恢复示例朝向','sun-reset',()=>{
    settings.north=demoSun.north;settings.latitude=demoSun.latitude;apply();
  }));
  const finishes={...originalFinishes};
  const reset=button('恢复原夜景','sun-reset',()=>{
    simulation=false;sample='original';Object.assign(finishes,originalFinishes);toggle(false);actions.change();
  });
  const sampleTitle=el('span','sun-facts');
  const swatches=el('div','floor-samples');
  for (const [id,name] of [['original','原样'],['oak','浅橡木'],['walnut','胡桃木'],['tile','浅灰砖']] as const) {
    const b=button(name,'',()=>{sample=id;apply();});
    b.dataset.sample=id;
    swatches.append(b);
    update.push(()=>b.setAttribute('aria-pressed',String(sample===id)));
  }
  const materials=el('div','materials');
  function finishRow(key:keyof Finishes,title:string,choices:[string,number][]){
    const row=el('div','floor-samples');
    for(const [label,color] of choices){
      const b=button(label,'',()=>{finishes[key]=color;apply();});
      b.dataset.finish=key;
      b.style.setProperty('--chip','#'+color.toString(16).padStart(6,'0'));
      update.push(()=>b.setAttribute('aria-pressed',String(finishes[key]===color)));
      row.append(b);
    }
    materials.append(el('span','sun-facts',title),row);
  }
  if(original){
    finishRow('Kitchen worktop','厨房台面',[['原样',0xffffff],['沙岩',0xe1b48e],['青灰',0x85979c],['岩黑',0x464343]]);
    finishRow('Natural oak','全屋木饰面',[['原样',0xffffff],['蜂蜜',0xfaca97],['咖啡',0x9b775c],['深栗',0x745451]]);
    finishRow('Linen','全屋织物',[['原样',0xffffff],['亚麻',0xffdfb8],['鼠尾草',0x98b39f],['雾蓝',0x88a9cb]]);
    materials.append(button('还原材质','sun-reset',()=>{sample='original';Object.assign(finishes,originalFinishes);apply();}));
  }
  const lighting=el('div','light-options');
  lighting.append(day,time,ticks,facts,
    slider('lamp','灯亮度',0,1,.05,n=>Math.round(n*100)+'%'),
    slider('warmth','色温',2700,6500,100,n=>n+' K'),
    align,reset);
  materials.prepend(sampleTitle,swatches);
  materials.hidden=true;
  const lightTab=button('光照','',()=>setTab(false));
  const matTab=button('材质','',()=>setTab(true));
  function setTab(showMaterials:boolean){
    lighting.hidden=showMaterials;
    materials.hidden=!showMaterials;
    lightTab.setAttribute('aria-pressed',String(!showMaterials));
    matTab.setAttribute('aria-pressed',String(showMaterials));
    (showMaterials?materials:lighting).scrollTop=0;
  }
  heading.firstChild!.replaceWith(el('div','light-tabs',undefined,[lightTab,matTab]));
  setTab(false);
  panel.append(heading,lighting,materials);
  const pad=el('div','walk-pad');
  pad.setAttribute('aria-label','拖动摇杆移动');
  const stick=el('div','walk-stick');
  pad.append(icon('pan'),stick);
  function steer(e:PointerEvent){
    const box=pad.getBoundingClientRect();
    const dx=e.clientX-box.left-box.width/2,dy=e.clientY-box.top-box.height/2;
    const i=1/Math.max(24,Math.hypot(dx,dy));
    stick.style.transform='translate('+dx*i*24+'px,'+dy*i*24+'px)';
    actions.move(dx*i,-dy*i);
  }
  pad.onpointerdown=e=>{pad.setPointerCapture(e.pointerId);steer(e);};
  pad.onpointermove=e=>{if(pad.hasPointerCapture(e.pointerId))steer(e);};
  pad.onlostpointercapture=()=>{stick.style.transform='';actions.move(0,0);};
  container.append(dock,pad,locator);
  document.body.append(panel);

  let current:RoomData|undefined;
  return {
    pose(room:RoomData,x:number,z:number,bearing:number,spinning:boolean){
      if(current!==room) {
        current=room;
        for(const {shape,r} of rooms)shape.classList.toggle('here',room===r);
        roomLabel.value=room.id;
      }
      marker.setAttribute('transform','translate('+x+' '+z+') rotate('+bearing+') scale('+size+')');
      if(spin.getAttribute('aria-pressed')!==String(spinning)){
        spin.setAttribute('aria-pressed',String(spinning));
        spin.textContent=spinning?'暂停环视':'360° 环视';
      }
    },
    get settings(){return localSettings();},
    enable(){simulation=true;},
    get sample(){return sample;},
    finishes,
    get simulation(){return simulation;},
    open(){simulation=true;toggle(true);actions.change();},
    close(){ if (panel.hidden)return false;toggle(false);return true; },
    sync(visible:boolean,inside:boolean,fromPlan:boolean,name:string){
      if(roomName!==name || !visible) sample='original';
      roomName=name;
      matTab.hidden=!original && !name;
      if(matTab.hidden)setTab(false);
      sampleTitle.hidden=swatches.hidden=!name;
      sampleTitle.textContent=name+' · 地面试材（仅预览）';
      const entered = inside && back.hidden;
      dock.hidden=!visible;pad.hidden=spin.hidden=locator.hidden=!inside;
      walk.hidden=inside;back.hidden=help.hidden=!inside;
      // In normal 3D, labels select a room. Name the explicit entry action
      // so a second tap on the moving label is never required.
      walk.lastChild!.textContent=name && name.length<=5 ? '进入'+name : '进入室内';
      walk.title=name ? '进入'+name+'室内' : '从底栏选房，或直接进入室内';
      if (entered && panel.hidden) reveal(back);
      reset.hidden=inside;
      back.lastChild!.textContent=fromPlan?'返回平面':'退出室内';
      if(!visible) toggle(false);
      const active=simulation||inside;
      sunButton.setAttribute('aria-pressed',String(active));
      sunButton.lastChild!.textContent=active?clock(settings.hour)+' 光照':'光照模拟';
      sunButton.title='光照与材质';
      sunButton.setAttribute('aria-label','光照与材质 · '+clock(settings.hour));
      for (const fn of update)fn();
      const sun=solarPosition(localSettings());
      facts.textContent=sun.altitude<=0 ? '太阳已落下 · 室内灯光' :
        '太阳高度 '+Math.round(sun.altitude)+'°  ·  方位 '+Math.round(sun.azimuth)+'°';
    }
  };
}
