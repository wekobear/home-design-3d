// Public production build only. Run from app/ with node tests/e2e/indoorRecovery.mjs.
// Optional arguments select an evidence directory and a known public build.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const [, , evidence, build='dist']=process.argv;
if(evidence)await mkdir(evidence,{recursive:true});
const server=createServer(async(req,res)=>{
  const path=new URL(req.url,'http://127.0.0.1').pathname.slice(1)||'index.html';
  if(path!=='index.html' && !/^models\/[\w-]+\.glb$/.test(path))return res.writeHead(404).end();
  try {
    const body=await readFile(join(build,path));
    res.writeHead(200,{'Content-Type':path.endsWith('.glb')?'model/gltf-binary':'text/html;charset=utf-8',
      'Cache-Control':'no-store'}).end(body);
  } catch {res.writeHead(404).end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url='http://127.0.0.1:'+server.address().port+'/';
const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  args:['--single-process','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']})
  .catch(error=>{server.close();throw error;});
const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:1,isMobile:true,hasTouch:true,reducedMotion:'reduce'});
const errors=[];
const glb='**/models/interior.glb';
page.on('pageerror',e=>errors.push(e.message));
page.on('console',m=>{if(/THREE.WebGLProgram|INVALID_OPERATION|INVALID_FRAMEBUFFER/.test(m.text()))errors.push(m.text())});
await page.route('**/*',route=>{
  if(route.request().url().startsWith(url))return route.continue();
  errors.push('Unexpected external request');
  return route.abort();
});
function observeRenderer(full){
  const state=window.audit={frames:0,passes:0,events:[],mirrors:[]};
  window.__THREE_DEVTOOLS__=new EventTarget();
  window.__THREE_DEVTOOLS__.addEventListener('observe',({detail:r})=>{
    if(!r.isWebGLRenderer)return;
    state.r=r;
    if(full){state.wrongViewport=[];state.checkResize=[];}
    // Resizing a WebGL canvas clears its drawing buffer. Check at the end
    // of the resize callback, before the browser can present a blank frame.
    const canvas=r.domElement;
    new MutationObserver(()=>{
      if(state.checkResize && state.drawn!==canvas.width+'x'+canvas.height)
        state.checkResize.push([state.drawn,canvas.width+'x'+canvas.height]);
    }).observe(canvas,{attributes:true,attributeFilter:['width','height']});
    for(const event of ['webglcontextlost','webglcontextrestored'])
      r.domElement.addEventListener(event,()=>state.events.push(event));
    const render=r.render.bind(r);
    r.render=(s,c)=>{
      const result=render(s,c);
      if(r.getRenderTarget()){
        state.passes++;
        if(c.isOrthographicCamera)state.casters=s.children.filter(o=>o.isMesh);
        if(c.isPerspectiveCamera)state.mirrors.push({
          size:r.getRenderTarget().width,feedback:s.getObjectByName('RoomMirror')?.visible,
        });
        return result;
      }
      if(!s.isScene)return result;
      state.drawn=canvas.width+'x'+canvas.height;
      state.frames++;
      state.scene=s;
      state.pose=[...c.position.toArray(),...c.quaternion.toArray()];
      // Read while the drawing buffer is valid. Match the scene independently
      // of the HTML controls, with no renderer changes or synthetic redraws.
      const gl=r.getContext(),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
      const bytes=new Uint8Array(w*h*4);
      gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
      let hash=0;
      for(let i=0;i<bytes.length;i+=17)hash=Math.imul(hash^bytes[i],16777619);
      state.hash=hash;
      state.exitFrames?.push({z:state.pose[2],height:h,hash});
      if(full && !gl.isContextLost()){
        let digest=0;
        for(const byte of bytes)digest=Math.imul(digest^byte,16777619);
        const viewport=Array.from(gl.getParameter(gl.VIEWPORT));
        const box=canvas.getBoundingClientRect();
        state.last={buffer:[w,h],viewport,css:[box.width,box.height],ratio:r.getPixelRatio(),hash:digest,
          frame:state.frames,pose:state.pose,projection:c.projectionMatrix.toArray()};
        if(viewport[0] || viewport[1] || viewport[2]!==w || viewport[3]!==h || w!==canvas.width ||
          h!==canvas.height || !digest)state.wrongViewport.push(state.last);
      }
      return result;
    };
  });
}
await page.addInitScript(observeRenderer,false);
const wait=ms=>page.waitForTimeout(ms);
const hit=async sel=>{await page.locator(sel).first().click({timeout:8000});await wait(110)};
const go=async()=>{
  await page.goto(url);
  await page.waitForFunction(()=>window.audit?.scene);
  await wait(500);
};
const loaded=async()=>{await page.waitForFunction(()=>audit.scene.getObjectByName('RoomDetails').visible,null,{timeout:12000});await wait(220)};
async function snapshot(name) {
  const state=await page.evaluate(()=>{
    const {r,scene,frames,passes,pose,events,hash}=audit;
    const doors=scene.getObjectByName('builtins_kitchen');
    const detail=scene.getObjectByName('RoomDetails');
    const mirror=scene.getObjectByName('RoomMirror');
    const reflected=!!(mirror?.visible && r.properties.has(mirror.material.map));
    const visible=detail.visible && !!doors?.visible;
    return {frames,passes,pose,events,hash,reflected,...r.info.memory,calls:r.info.render.calls,
      active:detail.visible,visible,aria:document.querySelector('#btn-fittings').getAttribute('aria-pressed'),
      hour:document.querySelector('#sun-hour').value,
      notices:[...document.querySelectorAll('#toasts .toast')].filter(t=>t.textContent.includes('室内细节')).length};
  });
  console.log(name,JSON.stringify(state));
  if(evidence)await page.screenshot({path:join(evidence,name+'.png')});
  return state;
}
async function loss() {
  await go();
  for(const mode of ['home','inside','mirror']){
    if(mode==='mirror')await hit('#room-nav [data-room=bath_main]');
    if(mode==='inside') {
      await hit('#btn-enter');await loaded();await hit('#btn-sun');
      await hit('[data-hour="13"]');await hit('.light-tabs button:last-child');
      await hit('[data-sample="walnut"]');await hit('.sun-head > button');
    }
    await wait(950);
    const initial=await snapshot('6-'+mode);
    let recovered;
    for(let i=0;i<2;i++){
      const before=await page.evaluate(()=>audit.frames);
      await page.evaluate(()=>{
        audit.ext=audit.r.getContext().getExtension('WEBGL_lose_context');
        if(!audit.ext)throw new Error('WEBGL_lose_context unavailable');
        audit.ext.loseContext();
      });
      await wait(500);
      await page.evaluate(()=>audit.ext.restoreContext());
      await wait(1400);
      const state=await snapshot('6-'+mode+'-restored-'+i);
      assert.deepEqual(state.events.slice(-2),['webglcontextlost','webglcontextrestored']);
      assert.equal(state.events.length,initial.events.length+2*(i+1));
      assert.equal(state.frames,before+1,'静止场景恢复后应自动补画一帧');
      assert.equal(state.hash,initial.hash,'恢复后的场景像素或阴影变化');
      assert.deepEqual(state.pose,initial.pose);
      assert.equal(state.active,initial.active);
      assert.equal(state.hour,initial.hour);
      assert.equal(state.calls,initial.calls);
      assert(state.textures>0);
      if(mode==='mirror'){
        assert.equal(state.passes,initial.passes+3*(i+1));
        // The first loss also clears now-culled uploads from the preceding
        // room. Compare allocations for the same freshly restored view.
        assert(initial.reflected && state.reflected);
        assert(state.textures<=initial.textures && state.geometries<=initial.geometries);
        recovered??=[state.textures,state.geometries];
        assert.deepEqual([state.textures,state.geometries],recovered);
        const passes=await page.evaluate(()=>audit.mirrors);
        assert.equal(passes.length,2+i);
        assert(passes.every(p=>p.size===160 && p.feedback===false));
      }else assert.equal(state.passes,initial.passes+(mode==='inside'?2*(i+1):0));
      await wait(550);
      assert.equal(await page.evaluate(()=>audit.frames),state.frames,'恢复后仍在持续渲染');
    }
  }
}
async function reflection(){
  await go();await hit('#btn-enter');await loaded();
  await hit('#room-nav [data-room=bath_main]');await wait(450);
  const start=await snapshot('mirror-start');
  const count=async()=>page.evaluate(()=>audit.mirrors.length);
  assert.equal(await count(),1);
  await page.mouse.move(184,361);await page.mouse.down();await page.mouse.move(215,351);await page.mouse.up();
  await wait(350);
  const turn=await snapshot('mirror-turn');
  assert.notDeepEqual(turn.pose,start.pose);
  assert.equal(await count(),1,'转头不应重绘离屏镜面');
  await hit('#btn-sun');await hit('[data-hour="21"]');await hit('.sun-head > button');
  await wait(400);
  const night=await snapshot('mirror-night');
  assert(night.reflected);
  assert.notEqual(night.hash,turn.hash);
  assert((await count())>1);
  await hit('#btn-fittings');
  const hidden=await snapshot('mirror-hidden');
  assert(!hidden.reflected);
  assert.equal(hidden.textures,night.textures-1,'关闭柜体后应释放镜面纹理');
  await hit('#btn-fittings');await wait(450);
  const shown=await snapshot('mirror-shown');
  assert.equal(shown.hash,night.hash);
  assert.equal(shown.textures,night.textures);
  await hit('#room-nav [data-room=living]');await wait(450);
  assert.equal(await page.evaluate(()=>audit.scene.getObjectByName('RoomMirror').visible),false);
}
async function delayed(){
  for(const variant of ['late','reenter','toggle','show']){
    let release,requests=0;
    const gate=new Promise(resolve=>{release=resolve});
    await page.route(glb,async route=>{requests++;await gate;await route.continue()});
    try{
      await go();
      await hit('#btn-enter');
      await hit('#btn-fittings');
      if(variant==='reenter'){await hit('#btn-leave');await hit('#btn-enter')}
      if(variant!=='late'){
        await hit('#btn-fittings');await hit('#btn-fittings');
        await hit('#room-nav [data-room=kitchen]');
      }
      if(variant==='show')await hit('#btn-fittings');
      await snapshot('7-'+variant+'-pending');
      release();await loaded();
      if(variant==='late')await hit('#room-nav [data-room=kitchen]');
      const state=await snapshot('7-'+variant+'-kitchen');
      const shown=variant==='show';
      assert.equal(state.aria,String(shown));assert(state.active);
      assert.equal(state.visible,shown,'延迟模型撤销了柜体的最后一次操作');
      await hit('#btn-fittings');
      assert.equal((await snapshot('7-'+variant+'-switched')).visible,!shown);
      assert.equal(requests,1);
    }finally{release();await page.unroute(glb);}
  }
}
async function missing(){
  let requests=0,available=false;
  await page.route(glb,route=>{
    requests++;
    return available?route.continue():route.fulfill({status:404,body:'Unavailable'});
  });
  try {
    await go();await hit('#btn-enter');await wait(350);
    const first=await snapshot('8-missing');
    assert(!first.active && first.calls>0 && first.notices===1);
    await hit('#btn-sun');await hit('[data-hour="13"]');await hit('[data-hour="21"]');await wait(550);
    const dark=await snapshot('8-night');
    console.log('8 requests after lighting',requests);
    assert.equal(dark.hour,'21');assert.notEqual(first.hash,dark.hash);
    assert.equal(requests,1,'普通调光发起了额外模型请求');assert(dark.notices<=1);
    await hit('.sun-head > button');await hit('#room-nav [data-room=kitchen]');
    assert.equal(requests,1);
    await hit('#btn-leave');available=true;await hit('#btn-enter');await loaded();
    const recovered=await snapshot('8-retry');
    assert(recovered.active && recovered.visible);assert.equal(requests,2);
    assert.equal(recovered.hour,'21');
    assert.equal(recovered.notices,0,'成功重试仍显示室内加载失败');
  }finally{await page.unroute(glb);}
}
async function shortRetry(){
  await page.setViewportSize({width:390,height:568});
  const cdp=await page.context().newCDPSession(page);
  let requests=0;
  await page.route(glb,route=>++requests===1 ? route.fulfill({status:404,body:'missing'}) : route.continue());
  try{
    await go();
    await page.tap('#btn-enter');
    const warning=page.locator('[data-category=interior]');
    await warning.waitFor();
    const started=Date.now();
    await page.tap('#btn-sun');await page.tap('[data-hour="21"]');
    await page.locator('#sun-lamp').tap();
    assert.notEqual(await page.inputValue('#sun-lamp'),'0.35');
    const box=await warning.boundingBox(),panel=await page.locator('#sun-panel').boundingBox();
    const dock=await page.locator('.tour-dock').boundingBox();
    console.log('8 short controls',JSON.stringify({box,panel,dock}));
    assert(box.y>=dock.y+dock.height && box.y+box.height<=panel.y);
    assert.equal((await snapshot('8-short-light')).notices,1);
    assert.equal(requests,1);
    await page.setViewportSize({width:844,height:390});
    await cdp.send('Emulation.setSafeAreaInsetsOverride',{insets:{left:47,right:47,bottom:21}});
    await page.locator('#sun-lamp').tap();
    const rotated=await warning.boundingBox(),side=await page.locator('#sun-panel').boundingBox();
    console.log('8 landscape controls',JSON.stringify({rotated,side}));
    assert(rotated.x>=47 && rotated.x+rotated.width<=side.x && rotated.y+rotated.height<=390-21);
    assert.equal((await snapshot('8-landscape-light')).notices,1);
    await cdp.send('Emulation.setSafeAreaInsetsOverride',{insets:{}});
    await page.setViewportSize({width:390,height:568});
    await page.tap('.sun-head > button');await page.tap('#btn-leave');
    await page.tap('#btn-enter');
    await page.waitForFunction(()=>audit.scene.getObjectByName('RoomDetails').visible);
    const elapsed=Date.now()-started;
    assert.equal(await warning.count(),0);
    assert(elapsed<4500,'未在原提示过期之前验证恢复');
    assert.equal(requests,2);
    console.log('8 short retry ms',elapsed);
    assert((await snapshot('8-short-recovered')).visible);
  }finally{
    await cdp.send('Emulation.setSafeAreaInsetsOverride',{insets:{}});
    await cdp.detach();
    await page.unroute(glb);
    await page.setViewportSize({width:390,height:844});
  }
}

async function superseded(){
  const key='home3d.planStore.v1';
  const original=await page.evaluate(k=>localStorage.getItem(k),key);
  for(const cached of [true,false]){
    let release,requests=0;
    const gate=new Promise(resolve=>{release=resolve});
    await page.route(glb,async route=>{
      const request=++requests;
      if(request===(cached?2:1))await gate;
      return request===1 ? route.fulfill({status:404,body:'stale'}) : route.continue();
    });
    try{
      if(cached)await page.evaluate(k=>localStorage.setItem(k,'{"version":2,"plans":[]}'),key);
      await go();
      const warning=page.locator('[data-category=interior]');
      const storage=page.locator('[data-category=plan-write]');
      if(cached)await storage.waitFor();
      await page.evaluate(()=>{
        audit.alerts=0;
        new MutationObserver(entries=>{
          for(const entry of entries)for(const child of entry.addedNodes)
            if(child.dataset?.category==='interior')audit.alerts++;
        }).observe(document.body,{childList:true,subtree:true});
      });
      await page.tap('#btn-enter');
      if(cached)await warning.waitFor();
      await page.tap('#btn-leave');await page.tap('#btn-enter');
      await page.tap('#btn-fittings');
      if(cached)await page.tap('#btn-leave');
      release();
      if(cached){
        await page.waitForFunction(()=>audit.scene.getObjectByName('RoomDetails').children.length);
        const state=await snapshot('8-cached-outside');
        assert(!state.active && state.notices===1,'离开后收到成功响应不应冒充已显示');
        await page.tap('#btn-enter');
      }
      await loaded();
      const recovered=await snapshot(cached?'8-cached-return':'8-stale-failure');
      assert.equal(requests,2);
      assert.equal(await page.evaluate(()=>audit.alerts),cached?1:0,'过期失败误报给新一轮预览');
      assert(recovered.active && !recovered.visible && recovered.aria==='false');
      assert.equal(recovered.notices,0);
      if(cached)assert(await storage.isVisible(),'室内成功不应清除原档保护提示');
      await page.tap('#btn-fittings');
    }finally{
      release();await page.unroute(glb);
      if(cached)await page.evaluate(([k,v])=>v===null?localStorage.removeItem(k):localStorage.setItem(k,v),[key,original]);
    }
  }
}

// Compare live geometry and transforms against the actual offscreen shadow
// scene. Closing a read-only preview must replace both pose and casters.
async function previewExit(){
  const key='home3d.planStore.v1';
  const original=await page.evaluate(k=>localStorage.getItem(k),key);
  const wardrobe={id:'cab',assetId:'wardrobe',x:1.28,z:-3.65,w:1.6,d:.59,h:2.28,rotY:0,roomId:'living'};
  const raw=JSON.stringify({version:1,plans:[],legacyMigrated:true,currentPlanId:null,
    autosave:{name:'本地柜体',items:[wardrobe],dirty:true}});
  const {items}=JSON.parse(await readFile(new URL('../../src/data/default-layout.json',import.meta.url),'utf8'));
  const share={v:1,n:'分享预览',i:items.map(i=>[i.id,i.assetId,i.roomId,i.x,i.z,i.rotY,i.w,i.d,i.h])};
  try{
    await page.evaluate(([k,v])=>localStorage.setItem(k,v),[key,raw]);
    await page.goto(url+'?labels=1#plan='+Buffer.from(JSON.stringify(share)).toString('base64url'));
    await page.tap('#btn-enter');await loaded();
    const before=await snapshot('5-guest');
    assert.equal(before.pose[2],-3.65);
    await page.evaluate(()=>{audit.checkResize=[];audit.exitFrames=[]});
    await page.tap('#share-banner-close');
    await page.waitForFunction(()=>audit.pose[2]>-3.355 && audit.casters?.length);
    await page.waitForFunction(()=>audit.drawn===audit.r.domElement.width+'x'+audit.r.domElement.height &&
      audit.r.domElement.clientHeight===document.querySelector('#canvas-container').clientHeight);
    const after=await snapshot('5-local');
    const blank=await page.evaluate(()=>audit.checkResize);
    console.log('5 cleared before paint',blank);
    assert.deepEqual(blank,[],'分享横幅消失后画布被清空，下一帧才重画');
    assert(after.passes>=before.passes+2);
    const shadows=await page.evaluate(()=>{
      const items=[];
      audit.scene.traverseVisible(o=>{if(o.userData.itemId)items.push(o)});
      const meshes=[];
      for(const item of items)item.traverseVisible(o=>{if(o.isMesh && !o.material.transparent && !o.material.isMeshBasicMaterial)meshes.push(o)});
      return {ids:items.map(o=>o.userData.itemId),meshes:meshes.length,matched:meshes.filter(o=>
        audit.casters.some(proxy=>proxy.geometry===o.geometry && proxy.matrix.equals(o.matrixWorld))).length};
    });
    console.log('5 local shadows',shadows);
    assert.deepEqual(shadows.ids,['cab']);
    assert(shadows.meshes>0 && shadows.matched===shadows.meshes);
    await hit('#btn-fit');
    const reset=await snapshot('5-reset');
    assert.deepEqual(reset.pose,after.pose);
    assert.equal(reset.hash,after.hash);
    const frames=await page.evaluate(()=>audit.exitFrames);
    console.log('5 exit frames',frames);
    const firstLocal=frames.find(f=>f.z===after.pose[2]);
    assert.equal(firstLocal?.hash,reset.hash,'首帧本地方案仍按旧分享横幅的画幅显示');
    assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),raw);
  }finally{
    await page.evaluate(([k,v])=>v===null?localStorage.removeItem(k):localStorage.setItem(k,v),[key,original]);
  }
}
async function fixtureFinishes(){
  await go();await hit('#btn-enter');await loaded();
  const select=async id=>{await page.locator('.room-locator select').selectOption(id);await wait(480)};
  await select('bath_second_wet');
  const wet=await snapshot('spray');
  const finishes=await page.evaluate(()=>{
    const find=name=>audit.scene.getObjectByName(name);
    const plate=find('Spray plate').material.map;
    const metal=find('builtins_balcony_living_Brushed').geometry;
    const {position:p,color}=metal.attributes;
    // Both dials must stay in the brass batch even though the enamel and
    // cabinet handles were exported with the same vertex attributes.
    const brass=[-3.635,-3.492].map(x=>{
      const ids=Array.from(metal.index.array).filter(i=>Math.abs(p.getX(i)-x)<.022 &&
        Math.abs(p.getY(i)-1.117)<.022 && Math.abs(p.getZ(i)+2.788)<.023);
      return ids.length>0 && ids.every(i=>color.getX(i)>.4 && color.getZ(i)<.09);
    });
    return {brass,plate:plate.generateMipmaps && audit.r.properties.has(plate),
      cases:find('Painted appliances').material.name,
      cups:!!find('Glazed drinkware').material.map,
      stone:!!find('builtins_balcony_living_Porcelain').material.map};
  });
  assert.deepEqual(finishes,{brass:[true,true],plate:true,cases:'Appliance enamel',cups:false,stone:true});
  await page.evaluate(()=>{
    audit.ext=audit.r.getContext().getExtension('WEBGL_lose_context');
    audit.ext.loseContext();
  });
  await wait(500);
  await page.evaluate(()=>audit.ext.restoreContext());
  await wait(1400);
  const restored=await snapshot('spray-restored');
  assert.deepEqual(restored.events,['webglcontextlost','webglcontextrestored']);
  assert.equal(restored.frames,wet.frames+1);
  assert.equal(restored.hash,wet.hash);
  assert.deepEqual(restored.pose,wet.pose);
  await select('balcony_living');
  const initial=await snapshot('balcony');
  for(let i=0;i<2;i++){
    await hit('#btn-fittings');
    const off=await snapshot('balcony-off-'+i);
    assert(!off.visible && off.hash!==initial.hash && off.calls<initial.calls);
    await hit('#btn-fittings');await wait(350);
    const on=await snapshot('balcony-on-'+i);
    assert(on.visible);
    for(const key of ['hash','calls','textures','geometries'])assert.equal(on[key],initial[key],key);
  }
}
async function viewportRestore(){
  // A fractional CSS width can round differently on resize and on return
  // from a shadow/mirror pass. Compare the entire buffer at the same pose.
  const failures=[];
  for (const dpr of [1,1.25,2]) {
    const desktop={width:1440,height:900};
    const tab=await browser.newPage({viewport:desktop,deviceScaleFactor:dpr,reducedMotion:'reduce'});
    try {
      tab.on('pageerror',e=>errors.push(e.message));
      tab.on('console',m=>{if(/THREE.WebGLProgram|INVALID_OPERATION|INVALID_FRAMEBUFFER/.test(m.text()))errors.push(m.text())});
      await tab.route('**/*',route=>{
        if(route.request().url().startsWith(url))return route.continue();
        errors.push('Unexpected external request');
        return route.abort();
      });
      await tab.addInitScript(observeRenderer,true);
      await tab.goto(url+'#inside');
      await tab.waitForFunction(()=>audit.scene?.getObjectByName('RoomDetails')?.visible);
      const settle=()=>tab.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
      const capture=async (name,client)=>{
        await settle();
        const result=await tab.evaluate(()=>audit.last);
        console.log('viewport',dpr,name,JSON.stringify(result));
        if(evidence){
          const path=join(evidence,'view-'+dpr+'-'+name+'.png');
          // Playwright restores the context's original DPR after a screenshot.
          if(client)await writeFile(path,(await client.send('Page.captureScreenshot')).data,'base64');
          else await tab.screenshot({path});
        }
        return result;
      };
      const same=(a,b,key)=>{
        if (a.hash!==b.hash || JSON.stringify(a.pose)!==JSON.stringify(b.pose) ||
            JSON.stringify(a.projection)!==JSON.stringify(b.projection)) failures.push([dpr,key,a.hash,b.hash]);
      };
      const click=selector=>tab.locator(selector).first().click({timeout:8000});
      const hour=async time=>{
        await click('#btn-sun');
        await click('.light-tabs button:first-child');
        await click('[data-hour="'+time+'"]');
        await tab.keyboard.press('Escape');
      };
      for (const id of ['bath_second_wet','balcony_living']) {
        await tab.locator('.room-locator select').selectOption(id);
        await hour(13);
        const day=await capture(id+'-day');
        for (const time of [21,13]) {
          await hour(time);
          const before=await capture(id+'-'+time);
          if(time===13)same(day,before,id+' day return');
          await click('#btn-fittings');
          const off=await capture(id+'-'+time+'-off');
          assert.notEqual(before.hash,off.hash);
          await click('#btn-fittings');
          same(before,await capture(id+'-'+time+'-on'),id+' fittings '+time);
        }
      }
      const oak=await capture('original');
      await click('#btn-sun');
      await click('.light-tabs button:last-child');
      await click('[data-finish="Natural oak"]:last-child');
      await tab.keyboard.press('Escape');
      assert.notEqual(oak.hash,(await capture('stained')).hash);
      await click('#btn-sun');
      await click('.materials .sun-reset');
      await tab.keyboard.press('Escape');
      same(oak,await capture('reset'),'material reset');
      for(const viewport of [{width:390,height:844},{width:844,height:390},{width:1439,height:901},desktop]){
        await tab.setViewportSize(viewport);
        await capture('width-'+viewport.width);
      }
      same(oak,await capture('rotated-back'),'rotation');
      await tab.evaluate(()=>{
        audit.beforeLoss=audit.frames;
        audit.ext=audit.r.getContext().getExtension('WEBGL_lose_context');
        audit.ext.loseContext();
      });
      await tab.waitForFunction(()=>audit.events.includes('webglcontextlost'));
      await tab.evaluate(()=>audit.ext.restoreContext());
      await tab.waitForFunction(()=>audit.events.includes('webglcontextrestored') && audit.frames>audit.beforeLoss);
      same(oak,await capture('restored'),'context');
      if(dpr===1) {
        // A display move without resizing the window must also rebind the buffer.
        const client=await tab.context().newCDPSession(tab);
        for (const ratio of [1.25,2,1]) {
          await client.send('Emulation.setDeviceMetricsOverride',{...desktop,mobile:false,deviceScaleFactor:ratio});
          // CDP can change DPR silently. Verify the very next action draws at
          // the new scale even when neither resize nor matchMedia fired.
          await click('#btn-fittings');
          assert.equal((await capture('monitor-off-'+ratio,client)).ratio,ratio);
          await click('#btn-fittings');
          const moved=await capture('monitor-'+ratio,client);
          assert.deepEqual(moved.css,oak.css);
          assert.deepEqual(moved.buffer,oak.css.map(size=>Math.floor(size*ratio)));
          if(ratio===1)same(oak,moved,'display return');
        }
      }
      const invalid=await tab.evaluate(()=>[...audit.wrongViewport,...audit.checkResize]);
      console.log('viewport mismatches',dpr,JSON.stringify(invalid));
      failures.push(...invalid);
    } finally {await tab.close();}
  }
  assert.deepEqual(failures,[]);
}
try{
  console.log('port',server.address().port);
  for(const test of [loss,delayed,missing,shortRetry,superseded,previewExit,reflection,fixtureFinishes,viewportRestore]) {
    try {await test();console.log('PASS',test.name)}
    catch(e){console.error('FAIL',test.name,e.stack);process.exitCode=1;}
  }
  assert.deepEqual(errors,[]);
} finally {
  await browser.close();
  server.close();
}
