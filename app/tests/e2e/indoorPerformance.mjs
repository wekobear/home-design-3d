// Run from app/ after the public build. Set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
// to Chrome for Testing. Each line reports a new context, including the first
// browser visit. Timing is a measurement, not a portable hardware threshold.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const server=createServer(async(req,res)=>{
  const name=new URL(req.url,'http://127.0.0.1').pathname.slice(1)||'index.html';
  if(name!=='index.html' && !/^models\/[\w-]+\.glb$/.test(name))return res.writeHead(404).end();
  try{
    const data=await readFile('dist/'+name);
    res.writeHead(200,{'Cache-Control':'no-store','Content-Type':name==='index.html'?'text/html;charset=utf-8':'model/gltf-binary'}).end(data);
  }catch{res.writeHead(404).end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port+'/';
const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  chromiumSandbox:true,args:['--use-gl=angle','--use-angle=metal','--enable-gpu']})
  .catch(error=>{server.close();throw error;});
console.log(origin,browser.version());

async function visit(id,phone,fallback=false,fault=''){
  const ctx=await browser.newContext({viewport:phone?{width:390,height:844}:{width:1440,height:900},
    deviceScaleFactor:phone?2:1,isMobile:phone,hasTouch:phone,serviceWorkers:'block'});
  try{
    const errors=[];
    let requests=0;
    await ctx.route('**/*',route=>{
      const url=route.request().url();
      if(!url.startsWith(origin)){errors.push('External request');return route.abort();}
      if(url.endsWith('models/interior.glb'))requests++;
      return route.continue();
    });
    const page=await ctx.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(({disable,fault})=>{
      const a=window.audit={workers:0,terminated:0,frames:[],ticks:[]};
      if(disable&&!fault)window.OffscreenCanvas=undefined;
      window.Worker=class extends Worker {
        constructor(...args){
          if(fault==='blocked')throw new DOMException('Worker disabled','SecurityError');
          super(...args);
          a.workers++;
          if(fault==='timeout'||fault==='decode')this.addEventListener('message',event=>{
            event.stopImmediatePropagation();
            a.suppressed=true;
            if(fault==='decode'){
              this.dispatchEvent(new MessageEvent('messageerror'));
              a.closedOnError=a.terminated===1;
            }
          });
        }
        terminate(){a.terminated++;super.terminate();}
      };
      document.addEventListener('change',()=>{a.start??=performance.now();},true);
      window.__THREE_DEVTOOLS__=new EventTarget();
      window.__THREE_DEVTOOLS__.addEventListener('observe',({detail:r})=>{
        if(!r.isWebGLRenderer)return;
        const gl=r.getContext();
        a.gpu=gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
        const draw=r.render.bind(r);
        r.render=(s,c)=>{
          const result=draw(s,c);
          if(!r.getRenderTarget()&&s.isScene){
            a.frames.push(performance.now());
            if(s.getObjectByName('RoomDetails')?.visible&&!a.detail){
              const leaf=s.getObjectByName('Courtyard foliage');
              a.detail=performance.now();
              a.atlas=leaf?.material.map.image.constructor.name;
              a.image=leaf?.material.map.image;
              requestAnimationFrame(()=>a.next=performance.now());
            }
          }
          return result;
        };
      });
    },{disable:fallback,fault});
    await page.goto(origin+'#color');
    await page.locator('#loading').waitFor({state:'detached'});
    await page.waitForTimeout(420);
    assert.equal(requests,0);
    assert.equal(await page.evaluate(()=>audit.workers),0);
    await page.evaluate(()=>requestAnimationFrame(function tick(){
      audit.ticks.push(performance.now());
      if(!audit.stop)requestAnimationFrame(tick);
    }));
    await page.waitForTimeout(100);
    await page.locator('.plan-board select').first().selectOption(id);
    await page.waitForFunction(()=>audit.next,null,{timeout:15000});
    await page.waitForTimeout(300);
    const out=await page.evaluate(()=>{
      audit.stop=true;
      const {ticks,start,frames,detail,next,gpu,atlas,workers,terminated}=audit;
      const gaps=ticks.slice(1).map((t,i)=>t-ticks[i]);
      return {gpu,atlas,workers,terminated,base:frames.find(t=>t>=start)-start,detail:detail-start,
        next:next-start,max:Math.max(...gaps),over50:gaps.filter(t=>t>50),gaps};
    });
    console.log(JSON.stringify({id,phone,fallback,fault,...out}));
    assert.deepEqual(errors,[]);
    assert.equal(requests,1);
    assert.ok(out.base>=0 && out.detail>=out.base && out.next>=out.detail);
    assert.equal(out.atlas,fallback?'HTMLCanvasElement':'ImageData');
    if(fault==='timeout'||fault==='decode'){
      assert.equal(await page.evaluate(()=>audit.suppressed),true);
      if(fault==='decode')assert.equal(await page.evaluate(()=>audit.closedOnError),true);
      assert.equal(out.workers,1);
    }else assert.equal(out.workers,fallback?0:1);
    assert.equal(out.terminated,out.workers);
    if(phone&&id==='bath_main'){
      // Compare both paths on the same browser, outside the timing window.
      return await page.evaluate(()=>{
        const img=audit.image;
        const pixels=img.data??img.getContext('2d').getImageData(0,0,img.width,img.height).data;
        return pixels.reduce((n,x)=>Math.imul(n^x,16777619),0);
      });
    }
  }finally{await ctx.close();}
}

try{
  let reference;
  for(const phone of [true,false]){
    for(const id of ['living','kitchen','master_bedroom','bath_main','bath_second_dry','bath_second_wet',
      'bedroom_b','balcony_living','study','entry']){
      const hash=await visit(id,phone);
      if(phone&&id==='bath_main')reference=hash;
    }
  }
  assert.ok(reference);
  for(const fault of ['','blocked','decode','timeout'])
    assert.equal(await visit('bath_main',true,true,fault),reference);
}finally{
  await browser.close();
  server.closeAllConnections();
  server.close();
}
