import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {createServer} from 'node:http'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {extname,join,resolve,sep} from 'node:path'
import {chromium} from 'playwright-core'

const cases=process.argv.slice(2)
const work=resolve('.work/demo')
const prefix='/pixel-biosphere/'
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css',
  '.json':'application/json','.png':'image/png','.gif':'image/gif'}
const browser=await chromium.launch({channel:process.env.DEMO_BROWSER||'msedge',headless:true,
  args:['--disable-background-networking','--disable-renderer-backgrounding','--disable-background-timer-throttling']})
const disabled=cases.includes('unsupported')?await chromium.launch({channel:process.env.DEMO_BROWSER||'msedge',
  headless:true,args:['--disable-unsafe-webgpu','--disable-dawn-features=allow_unsafe_apis','--disable-gpu']}):undefined

async function verify(mode){
  const root=mode==='legacy'?resolve('../engine-stage6/.work/engine-stage6/current'):resolve('dist/pages')
  const folder=join(work,mode)
  await mkdir(folder,{recursive:true})
  const requests=[],errors=[],output={mode,requests,errors}
  const server=createServer(async(req,res)=>{
    const {pathname}=new URL(req.url,'http://localhost')
    if(pathname==='/favicon.ico'){res.writeHead(204).end();return}
    if(!pathname.startsWith(prefix)){res.writeHead(404).end();return}
    const relative=pathname.slice(prefix.length)||(mode==='legacy'?'explore.html':'index.html')
    const name=resolve(root,relative)
    if(!name.startsWith(root+sep)){res.writeHead(404).end();return}
    if(relative.startsWith('demo-data/')){
      requests.push(relative)
      if(mode==='without'){res.writeHead(404).end();return}
      if(mode==='mismatch'){
        assert.equal(relative,'demo-data/manifest.json')
        const manifest=JSON.parse(await readFile(name,'utf8'))
        res.writeHead(200,{'Content-Type':mime['.json']}).end(JSON.stringify({...manifest,code:'stale-revision'}))
        return
      }
    }
    try{
      const data=await readFile(name)
      res.writeHead(200,{'Content-Type':mime[extname(name)]??'application/octet-stream'}).end(data)
    }catch{res.writeHead(404).end()}
  })
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
  const context=await (mode==='unsupported'?disabled:browser).newContext({
    viewport:{width:520,height:640},deviceScaleFactor:1,
  })
  try{
    const page=await context.newPage()
    page.on('pageerror',error=>errors.push(error.message))
    page.on('console',message=>{
      if(message.type()==='error'&&!message.text().includes('404'))errors.push(message.text())
    })
    await page.addInitScript(()=>{
      window.record={events:{},long:[]}
      window.initialDB=indexedDB.databases().then(dbs=>dbs.map(db=>db.name))
      new PerformanceObserver(list=>{
        record.long.push(...list.getEntries().map(e=>({at:e.startTime,ms:e.duration})))
      }).observe({type:'longtask',buffered:true})
      for(const name of ['frame','arrival','survey','demo-atlas','weather','weather-error','error']){
        record.events[name]=[]
        addEventListener('explore:'+name,e=>record.events[name].push({...e.detail,at:performance.now()}))
      }
    })
    const main=page.locator('main'),canvas=page.locator('#scene')
    const address='http://127.0.0.1:'+server.address().port+prefix+'?measure=1'
    if(mode==='unsupported'){
      await page.goto(address)
      await page.locator('#gpu-fallback img').waitFor()
      await page.waitForFunction(()=>document.querySelector('#gpu-fallback img').naturalWidth>0)
      output.fallback=await page.evaluate(async()=>({
        state:document.querySelector('main').dataset.state,
        adapter:Boolean(await navigator.gpu?.requestAdapter()),
        image:document.querySelector('#gpu-fallback img').currentSrc,
        alt:document.querySelector('#gpu-fallback img').alt,
      }))
      assert.equal(output.fallback.state,'unsupported')
      assert.equal(output.fallback.adapter,false)
      await page.screenshot({path:join(folder,'fallback.png')})
      return
    }
    const ready=(level,viewer=page)=>viewer.waitForFunction(level=>{
      const {state,seed,level:current}=document.querySelector('main').dataset
      if(['unsupported','error'].includes(state))throw Error('탐사 화면을 준비할 수 없습니다 · '+state)
      return state==='ready'&&seed==='솔바람'&&Number(current)===level
    },level,{timeout:75000})
    if(mode==='weather'){
      const ford={x:86476,y:27148}
      const samples=[
        ['ford-dawn',ford,6],['ford-noon',ford,12],['ford-night',ford,0],
        ['polar-snow',{x:96256,y:14336},14.8125,'Snow'],
        ['wetland-fog',{x:96256,y:55296},11.8125,'Fog'],
        ['dry-clear',{x:14336,y:51200},13.3125,'Clear'],
        ['humid-rain',{x:47104,y:67584},13.3125,'Rain'],
        ['ford-L11',ford,12,undefined,11],['ford-L7',ford,12,undefined,7],
        ['ford-L3',ford,12,undefined,3],['ford-L2',ford,12,undefined,2],['ford-L1',ford,12,undefined,1],
      ]
      const capture=async(viewer,[name,point,solar,label,level=0])=>{
        const query=new URLSearchParams({measure:1,...point,solar,level,paused:1,waves:0,wind:0})
        await viewer.goto(address.split('?')[0]+'?'+query)
        await ready(level,viewer)
        await viewer.waitForFunction(()=>record.events.weather.length)
        if(level===1||level===2)await viewer.waitForFunction(level=>
          document.querySelector('main').dataset.mipSource===level+':mip',level,{timeout:75000})
        await viewer.waitForTimeout(700)
        const spot=await viewer.evaluate(()=>{
          const sample={...record.events.weather.at(-1)}
          delete sample.at
          return {sample,state:{...document.querySelector('main').dataset}}
        })
        if(label)assert.equal(spot.sample.label,label)
        const file=join(folder,name+'.png')
        const bytes=await viewer.locator('#scene').screenshot({path:file})
        return {name,point,solar,level,...spot,sha256:createHash('sha256').update(bytes).digest('hex')}
      }
      output.captures=[]
      for(const sample of samples){
        const result=await capture(page,sample)
        output.captures.push(result)
        console.log(result.name,result.sample.label,result.state.terrainSource)
      }
      const second=await browser.newContext({viewport:{width:520,height:640},deviceScaleFactor:1})
      try{
        const fresh=await second.newPage()
        await fresh.addInitScript(()=>{
          window.record={events:{weather:[]}}
          addEventListener('explore:weather',e=>record.events.weather.push(e.detail))
        })
        output.reopen=await capture(fresh,['ford-noon-reopen',ford,12])
        const first=output.captures.find(record=>record.name==='ford-noon')
        assert.deepEqual(output.reopen.sample,first.sample)
        assert.equal(output.reopen.sha256,first.sha256)
      }finally{await second.close()}
      await page.locator('#field-controls').evaluate(node=>{node.open=true})
      const before=await page.locator('#solar-hour').inputValue()
      await page.locator('#time-speed').selectOption('4')
      await page.locator('#time-pause').click()
      await page.waitForFunction(before=>+document.querySelector('#solar-hour').value>+before+.10,before)
      await page.locator('#time-pause').click()
      const paused=await page.locator('#solar-hour').inputValue()
      await page.waitForTimeout(500)
      assert.equal(await page.locator('#solar-hour').inputValue(),paused)
      await page.locator('#solar-hour').fill('18')
      await page.locator('#solar-hour').press('Tab')
      await page.waitForFunction(()=>record.events.weather.at(-1).local===18)
      output.controls={before,paused,manual:await page.locator('#solar-hour').inputValue()}
      assert.deepEqual(errors,[])
      return
    }
    const cdp=await context.newCDPSession(page)
    let origin
    const frames=[]
    cdp.on('Page.screencastFrame',({data,metadata,sessionId})=>{
      void cdp.send('Page.screencastFrameAck',{sessionId}).catch(()=>undefined)
      frames.push({data,at:metadata.timestamp*1000})
    })
    await cdp.send('Page.startScreencast',{format:'png',everyNthFrame:1})
    await page.goto(address)
    origin=await page.evaluate(()=>performance.timeOrigin)
    await ready(11)
    output.initialDB=await page.evaluate(()=>initialDB)
    assert.deepEqual(output.initialDB,[])
    const box=await canvas.boundingBox()
    assert.deepEqual([box.width,box.height],[320,232])
    output.crop=box
    output.zoomStart=await page.evaluate(()=>{
      document.querySelector('#ground').click()
      return performance.now()
    })
    await ready(0)
    output.zoomEnd=await page.evaluate(()=>performance.now())
    await page.waitForTimeout(650)
    await cdp.send('Page.stopScreencast')
    output.frames=[]
    for(const [index,{data,at}] of frames.entries()){
      if(at<origin)continue
      const file='frame-'+String(index).padStart(4,'0')+'.png'
      await writeFile(join(folder,file),Buffer.from(data,'base64'))
      output.frames.push({file,at:at-origin})
    }
    await canvas.screenshot({path:join(folder,'ground.png')})
    output.state=await main.evaluate(element=>({...element.dataset}))
    if(mode==='with'){
      await page.waitForFunction(()=>record.events.weather.length)
      await page.waitForFunction(()=>document.querySelector('main').dataset.globeAtlas==='1.000')
      output.record=await page.evaluate(()=>record)
      await page.reload()
      await ready(11)
      await page.waitForFunction(()=>record.events['demo-atlas'].some(e=>e.source==='disk'))
      await page.locator('#ground').click()
      await ready(0)
      output.warm=await page.evaluate(()=>record)
      assert.ok(output.warm.events.arrival.some(event=>event.source==='disk'))
      await canvas.focus()
      const start=await page.evaluate(()=>performance.now())
      await page.keyboard.down('d')
      await page.waitForTimeout(30000)
      await page.keyboard.up('d')
      output.walk=await page.evaluate(start=>{
        const end=performance.now()
        return {ms:end-start,long:record.long.filter(e=>e.at>=start),x:document.querySelector('main').dataset.x}
      },start)
    }else output.record=await page.evaluate(()=>record)
    output.adapter=await page.evaluate(async()=>{
      const adapter=await navigator.gpu.requestAdapter()
      return {vendor:adapter.info.vendor,architecture:adapter.info.architecture,fallback:adapter.info.isFallbackAdapter,
        userAgent:navigator.userAgent}
    })
    assert.deepEqual(errors,[])
  }finally{
    await context.close()
    server.closeAllConnections()
    await new Promise(ok=>server.close(ok))
    await writeFile(join(folder,'result.json'),JSON.stringify(output,null,2)+'\n')
  }
  console.log(JSON.stringify({mode,zoomMs:output.zoomEnd-output.zoomStart,frames:output.frames.length,
    firstScreenMs:output.record.events.frame.find(e=>e.screenReady)?.at,walk:output.walk}))
}

try{
  for(const mode of cases)await verify(mode)
}finally{
  await browser.close()
  await disabled?.close()
}
