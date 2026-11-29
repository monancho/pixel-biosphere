import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, open, readdir, readFile } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs, promisify } from 'node:util'
import { visitBuild } from './browser-lab.mjs'

const shell = promisify(execFile)
const { values } = parseArgs({ options: {
  seconds: {type:'string', default:'15'}, minutes:{type:'string', default:'0'},
  'build-dir':{type:'string', default:'dist'}, out:{type:'string'},
  camera:{type:'string', default:'both'}, seed:{type:'string', default:'솔바람'},
} })
const seconds = Number(values.seconds), minutes = Number(values.minutes)
if (!(seconds > 0 && seconds <= 300 && minutes >= 0 && minutes <= 240)) throw Error('측정 시간을 확인하세요.')
if (!['fixed','auto','both'].includes(values.camera)) throw Error('카메라는 fixed, auto, both 중 하나입니다.')
const directory = resolve(values['build-dir'])
const path = resolve(values.out ?? '.work/perf-' + Date.now() + '.jsonl')
const options = { width:256, height:128, seed:values.seed, seaRatio:0.48, baseTemp:14, species:Array(6).fill(true) }
const dayRate = 2
const MiB = 1024 * 1024
const measuredAt = () => new Date().toISOString()
await mkdir(dirname(path), { recursive:true })
const log = await open(path, 'wx')
async function note(record) {
  const row = { time:measuredAt(), ...record }
  await log.write(JSON.stringify(row) + '\n')
  await log.sync()
  if (['series','soak-summary','cleanup','error'].includes(row.kind)) console.log(JSON.stringify(row))
}

async function fingerprint(dir) {
  const entries = await readdir(dir, {withFileTypes:true,recursive:true})
  const hash = createHash('sha256')
  const files = entries.filter(e => e.isFile()).map(e => join(e.parentPath, e.name)).sort()
  for (const file of files) {
    hash.update(relative(dir, file).split('\\').join('/') + '\0')
    hash.update(await readFile(file))
  }
  return { files:files.length, sha256:hash.digest('hex') }
}

// 페이지 상태와 관찰 카운터만 보관한다. 수신한 world 참조는 남기지 않는다.
function installMeter() {
  let last = null, start = null, map
  let rafTimes = [], drawTimes = [], longTasks = [], messages = 0, calls = 0, zoomMax = 1
  let drawStamp = -1, lastRaf = 0, lastDraw = 0
  const chunkSurfaces = new WeakSet()
  let newChunkSurfaces = 0, landBytes = 0
  const NativeWorker = window.Worker
  window.Worker = new Proxy(NativeWorker, { construct(target, args) {
    const worker = Reflect.construct(target, args)
    worker.addEventListener('message', ({data}) => {
      if (data?.type !== 'frame') return
      const { world, speed, paused } = data.frame
      if (!last && !world?.settings) return
      last = { tick:world?.tick ?? last.tick, speed, paused,
        settings:world?.settings ?? last.settings, animals:world?.animals?.length ?? last.animals,
        history:world?.history?.length ?? last.history, chronicle:world?.chronicle?.length ?? last.chronicle }
      if (start && world?.land) {
        for (const plane of Object.values(world.land)) landBytes += plane.byteLength
      }
      if (start) messages++
    })
    return worker
  } })
  const proto = CanvasRenderingContext2D.prototype
  for (const name of ['drawImage','putImageData']) {
    const original = proto[name]
    proto[name] = function(...args) {
      const result = Reflect.apply(original, this, args)
      if (start && this.canvas === map) {
        calls++
        const surface = args[0]
        if (name === 'drawImage' && surface instanceof HTMLCanvasElement && surface.width === 128 &&
            surface.height === 128 && !chunkSurfaces.has(surface)) {
          chunkSurfaces.add(surface)
          newChunkSurfaces++
        }
        const stamp = document.timeline.currentTime ?? performance.now()
        if (drawStamp !== stamp) {
          drawStamp = stamp
          if (lastDraw) drawTimes.push(stamp-lastDraw)
          lastDraw = stamp
        }
      }
      return result
    }
  }
  const rAF = t => {
    if (start) {
      if (lastRaf) rafTimes.push(t-lastRaf)
      lastRaf = t
    }
    requestAnimationFrame(rAF)
  }
  requestAnimationFrame(rAF)
  const supportsLongTasks = PerformanceObserver.supportedEntryTypes.includes('longtask')
  const accept = records => {
    if (start) for (const e of records) if (e.startTime >= start.time) longTasks.push(e.duration)
  }
  const observer = supportsLongTasks ? new PerformanceObserver(list => accept(list.getEntries())) : null
  observer?.observe({ type:'longtask' })
  function reset() {
    map = document.querySelector('canvas.planet-map')
    if (!map || !last || document.hidden) throw Error('측정할 지도·행성·활성 탭을 확인하세요.')
    start = { time:performance.now(), tick:last.tick }
    rafTimes=[]; drawTimes=[]; longTasks=[]; messages=0; calls=0; lastRaf=0; lastDraw=0; drawStamp=-1
    landBytes=0; newChunkSurfaces=0
    zoomMax = Number.parseFloat(document.querySelector('.zoom-factor')?.textContent) || 1
  }
  const zoomPoll = setInterval(() => {
    if (start) zoomMax = Math.max(zoomMax, Number.parseFloat(document.querySelector('.zoom-factor')?.textContent) || 1)
  }, 500)
  addEventListener('pagehide', () => clearInterval(zoomPoll), {once:true})
  function distribution(times, duration, hasFirst) {
    times.sort((a,b) => a-b)
    const q = f => times[Math.max(0, Math.ceil(times.length*f)-1)] ?? null
    const count = times.length + Number(hasFirst)
    return { count, fps:count * 1000 / duration, p50ms:q(.5), p95ms:q(.95), p99ms:q(.99),
      maxMs:q(1), over25ms:times.filter(t=>t>25).length, over50ms:times.filter(t=>t>50).length }
  }
  window.__biospherePerf = {
    get last() { return last }, reset,
    take(again) {
      if (!start) throw Error('측정 시작 시점을 찾지 못했습니다.')
      accept(observer?.takeRecords() ?? [])
      const elapsedMs = performance.now() - start.time
      const result = { elapsedMs, tickStart:start.tick, tickEnd:last.tick, days:last.tick-start.tick,
        raf:distribution(rafTimes,elapsedMs,!!lastRaf), map:distribution(drawTimes,elapsedMs,!!lastDraw),
        calls, landBytes, newChunkSurfaces, workerMessages:messages, longTasks:supportsLongTasks ? {count:longTasks.length,
          totalMs:longTasks.reduce((a,b)=>a+b,0), maxMs:Math.max(0,...longTasks)} : null,
        zoomMax, hidden:document.hidden, workerError:document.querySelector('#worker-error:not([hidden])')?.textContent?.trim() || '', last }
      if (again) reset()
      else start = null
      return result
    },
  }
}

async function workerConnection(page, cdp) {
  const url = page.workers()[0]?.url()
  const { targetInfos } = await cdp.send('Target.getTargets')
  const match = targetInfos.find(t => t.type === 'worker' && t.url === url)
  if (!match) throw Error('측정할 시뮬레이션 Worker를 찾지 못했습니다.')
  const { sessionId } = await cdp.send('Target.attachToTarget', {targetId:match.targetId,flatten:false})
  let serial=0
  const pending = new Map()
  const answer = event => {
    if (event.sessionId !== sessionId) return
    const message = JSON.parse(event.message)
    const done = pending.get(message.id)
    if (done) {pending.delete(message.id); done(message)}
  }
  cdp.on('Target.receivedMessageFromTarget',answer)
  return {
    async send(method) {
      const id=++serial
      return new Promise((ok,fail)=>{
        const timer=setTimeout(()=>{pending.delete(id);fail(Error('Worker 계측 응답 지연 '+method))},7000)
        pending.set(id,m=>{clearTimeout(timer); if(m.error)fail(Error(m.error.message));else ok(m.result)})
        cdp.send('Target.sendMessageToTarget',{sessionId,message:JSON.stringify({id,method})})
          .catch(e=>{clearTimeout(timer);pending.delete(id);fail(e)})
      })
    },
    async close() {cdp.off('Target.receivedMessageFromTarget',answer);await cdp.send('Target.detachFromTarget',{sessionId})},
  }
}

async function processMemory(ids) {
  if (process.platform !== 'win32' || !ids.length) return null
  const pids=ids.filter(id=>Number.isSafeInteger(id)&&id>0).join(',')
  const command='$p=@(Get-Process -Id '+pids+' -ErrorAction SilentlyContinue); '+
    'if ($p.Count) { @($p | Select-Object Id,WorkingSet64,PrivateMemorySize64) | ConvertTo-Json -Compress -AsArray }; exit 0'
  const {stdout}=await shell('pwsh',['-NoProfile','-NonInteractive','-Command',command],{windowsHide:true})
  const rows=stdout.trim() ? JSON.parse(stdout.trim()) : []
  return {count:rows.length, workingBytes:rows.reduce((n,p)=>n+p.WorkingSet64,0),
    privateBytes:rows.reduce((n,p)=>n+p.PrivateMemorySize64,0), ids:rows.map(p=>p.Id), byProcess:rows.map(p=>({id:p.Id,privateBytes:p.PrivateMemorySize64,workingBytes:p.WorkingSet64}))}
}

async function setup(page, speed, camera) {
  await page.addInitScript(installMeter)
  await page.reload()
  await page.waitForFunction(()=>window.__biospherePerf?.last)
  const current=await page.evaluate(()=>window.__biospherePerf.last.settings)
  if (Object.keys(options).some(k=>JSON.stringify(current[k])!==JSON.stringify(options[k]))) {
    await page.getByRole('button',{name:'설정',exact:true}).click()
    await page.getByLabel('시드',{exact:true}).fill(options.seed)
    await page.getByLabel('지도 크기').selectOption(options.width+'x'+options.height)
    await page.getByLabel('바다 비율').fill(String(options.seaRatio*100))
    await page.getByLabel('기준 기온').fill(String(options.baseTemp))
    for (const checkbox of await page.locator('dialog[open] input[type=checkbox]').all()) await checkbox.check()
    await page.getByRole('button',{name:'이 설정으로 새 행성 열기'}).click()
  }
  const auto=page.getByRole('button',{name:'자동 관측',exact:true})
  if (await auto.getAttribute('aria-pressed')==='true') await auto.click()
  if (camera === 'auto') await auto.click()
  await page.getByLabel('재생 속도').selectOption(String(speed))
  await page.waitForFunction(({settings,speed})=>{
    const last=window.__biospherePerf?.last
    return last && !last.paused && last.speed===speed && Object.keys(settings).every(k=>JSON.stringify(last.settings[k])===JSON.stringify(settings[k]))
  },{settings:options,speed})
  await sleep(2500)
}

function rateOf(m,speed) {
  return (m.days * 1000) / (m.elapsedMs * speed * dayRate)
}
function field(metrics, name) {
  return metrics.metrics.find(v=>v.name===name)?.value ?? null
}
function summedHeap(point) {
  return point.pageHeap.usedSize + point.workerHeap.usedSize + point.pageHeap.backingStorageSize + point.workerHeap.backingStorageSize
}
function median(a) {const b=[...a].sort((x,y)=>x-y);return b[Math.floor(b.length/2)]}
async function run(kind,speed,camera,duration) {
  const profile={kind,speed,camera}
  const ids=new Set()
  let port, failure
  try {
    await visitBuild(async(page,ctx)=>{
      port=new URL(page.url()).port
      await setup(page,speed,camera)
      const cdp=await ctx.newCDPSession(page), browser=await ctx.browser().newBrowserCDPSession()
      const worker=await workerConnection(page,cdp)
      await cdp.send('Performance.enable')
      async function sample() {
        const [pageHeap,workerHeap,procs,metrics]=await Promise.all([
          cdp.send('Runtime.getHeapUsage'),worker.send('Runtime.getHeapUsage'),
          browser.send('SystemInfo.getProcessInfo'),cdp.send('Performance.getMetrics')])
        const pids=procs.processInfo.map(p=>p.id)
        for(const id of pids) ids.add(id)
        const memory=await processMemory(pids)
        return { pageHeap,workerHeap,processes:procs.processInfo,processMemory:memory,
          taskSeconds:field(metrics,'TaskDuration'),scriptSeconds:field(metrics,'ScriptDuration'),
          layoutSeconds:field(metrics,'LayoutDuration'), styleSeconds:field(metrics,'RecalcStyleDuration') }
      }
      try {
        const before=await sample()
        await note({kind:'start',profile,version:ctx.browser().version(),initial:before})
        await page.evaluate(()=>window.__biospherePerf.reset())
        const t0=performance.now(), deadline=t0+duration*1000
        let next=Math.min(deadline,t0+60000), gcWarm=null, gcEnd=null
        const points=[]
        for (;;) {
          const remaining=next-performance.now()
          if (remaining>0) await sleep(remaining)
          const final=next===deadline
          const m=await page.evaluate(again=>window.__biospherePerf.take(again),!final)
          if (m.hidden || m.raf.count===0 || m.map.count===0) throw Error('활성 지도의 프레임을 측정하지 못했습니다.')
          if (m.workerError) throw Error(m.workerError)
          const elapsed=(performance.now()-t0)/1000, telemetry=await sample()
          const row={kind:kind==='soak'?'minute':'sample',profile,elapsed,throughput:rateOf(m,speed),...m,...telemetry}
          points.push(row);await note(row)
          if(kind==='soak' && ((!gcWarm && elapsed>=299.8 && !final)||final)) {
            await Promise.all([cdp.send('HeapProfiler.collectGarbage'),worker.send('HeapProfiler.collectGarbage')])
            const afterGC=await sample()
            if(final)gcEnd=afterGC;else gcWarm=afterGC
            await note({kind:'after-gc',profile,boundary:final?'end':'warm',elapsed,...afterGC})
          }
          if(final)break
          next=Math.min(deadline,next+60000)
        }
        const elapsed=points.reduce((a,b)=>a+b.elapsedMs,0)/1000
        const frames=points.reduce((a,b)=>a+b.map.count,0)
        const days=points.reduce((a,b)=>a+b.days,0)
        const last=points.at(-1)
        const summary={kind:'series',profile,elapsed,drawFps:frames/elapsed,days,dayRate:days/elapsed,
          requestedDayRate:speed*dayRate,throughput:days/(elapsed*speed*dayRate),
          mapP95ms:points.length===1?last.map.p95ms:null,longTasks:points.reduce((a,b)=>a+(b.longTasks?.count??0),0),
          pageTaskSeconds:last.taskSeconds-before.taskSeconds,zoomMax:Math.max(...points.map(p=>p.zoomMax))}
        await note(summary)
        if(kind==='soak') {
          const steady=points.filter(p=>p.elapsed>=300 && p.processMemory)
          const early=steady.slice(0,5),late=steady.slice(-5)
          const processDelta=early.length===5&&late.length===5 ?
            median(late.map(p=>p.processMemory.privateBytes))-median(early.map(p=>p.processMemory.privateBytes)) : null
          const retainedDelta=gcWarm&&gcEnd ? summedHeap(gcEnd)-summedHeap(gcWarm) : null
          const slopes=[]
          for(let i=0;i<steady.length;i++)for(let j=i+1;j<steady.length;j++)
            slopes.push((steady[j].processMemory.privateBytes-steady[i].processMemory.privateBytes)*60/(steady[j].elapsed-steady[i].elapsed))
          const slope=slopes.length?median(slopes):null
          const retainedLimit=gcWarm ? 8*MiB+summedHeap(gcWarm)*.10 : null
          const enough=duration>=1800 && elapsed>=1799 && retainedDelta!==null && processDelta!==null && slope!==null
          const status=!enough?'INCONCLUSIVE':(retainedDelta<=retainedLimit && !(processDelta>64*MiB && slope>2*MiB))?'PASS':'FAIL'
          if (duration >= 1800 && status !== 'PASS') process.exitCode=1
          await note({kind:'soak-summary',profile,status,wallSeconds:(performance.now()-t0)/1000,samples:points.length,
            retainedDelta,retainedLimit,processDelta,privateBytesPerMinute:slope})
        }
      } finally {await worker.close();await cdp.detach();await browser.detach()}
    },{directory})
  } catch(error) {failure=error} finally {
    let remaining, serverClosed=false
    for(let i=0;i<8;i++){
      remaining=await processMemory([...ids])
      try { await fetch('http://127.0.0.1:'+port+'/') } catch {serverClosed=true}
      if((!remaining || !remaining.count) && serverClosed)break
      await sleep(250)
    }
    await note({kind:'cleanup',profile,serverClosed,remainingProcesses:remaining?.count??null,consoleErrorsAndExternalRequests:failure?null:0})
    if((!serverClosed || remaining?.count) && !failure)failure=Error('측정용 프로세스 종료를 확인하지 못했습니다.')
  }
  if(failure)throw failure
}

try {
  await note({kind:'manifest',build:await fingerprint(directory),settings:options,viewport:[1440,900],seconds,minutes,dayRate})
  for(const camera of values.camera==='both'?['fixed','auto']:[values.camera]) {
    for(const speed of [1,64])await run('throughput',speed,camera,seconds)
  }
  if(minutes>0)await run('soak',64,'auto',minutes*60)
} catch(error) {await note({kind:'error',message:String(error)});process.exitCode=1}
finally {await log.close()}
