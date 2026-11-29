import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {parseArgs} from 'node:util'
import {chromium} from 'playwright-core'
import {CAPTURE_VIEW} from '../src/engine/explore-view.ts'

function withTimeout(promise,ms,message){
  let timer
  const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(message)),ms)})
  return Promise.race([promise,deadline]).finally(()=>clearTimeout(timer))
}

const {values}=parseArgs({options:{
  url:{type:'string',default:'http://127.0.0.1:5173/explore.html'},
  path:{type:'string'},out:{type:'string'},fps:{type:'string',default:'30'},
  scale:{type:'string',default:'5'},channel:{type:'string',default:'msedge'},
  timeout:{type:'string',default:'240000'},help:{type:'boolean'},
}})
if(values.help){
  console.log('node scripts/capture-trailer.mjs --path scripts/trailer-paths/ford-zoom.json --out .work/morph-capture/ford-zoom [--url URL] [--fps 30] [--scale 5] [--channel msedge] [--timeout 240000]')
  process.exit(0)
}
const fps=Number(values.fps),scale=Number(values.scale),timeout=Number(values.timeout)
if(!values.path||!values.out||![fps,scale,timeout].every(n=>Number.isSafeInteger(n)&&n>0)){
  throw Error('--path, --out과 양의 정수 --fps, --scale, --timeout이 필요합니다. --help로 사용법을 확인하세요.')
}
const path=JSON.parse(await readFile(values.path,'utf8'))
const duration=path.keyframes?.at(-1)?.at
const frameCount=Math.ceil(duration*fps)+1
if(!Number.isSafeInteger(frameCount)||frameCount<2)throw Error('촬영 경로의 끝 시각을 확인하세요.')
const url=new URL(values.url)
url.searchParams.set('capture','1')
if(path.seed!==undefined){
  if(typeof path.seed!=='string'||!path.seed)throw Error('시드는 비어 있지 않은 문자열이어야 합니다.')
  url.searchParams.set('seed',path.seed)
}
const out=resolve(values.out),width=CAPTURE_VIEW.width*scale,height=CAPTURE_VIEW.height*scale
await mkdir(out,{recursive:true})
if((await readdir(out)).length)throw Error('출력 폴더를 비워 주세요. '+out)

const browser=await chromium.launch({channel:values.channel,headless:true,args:[
  '--disable-background-networking','--disable-renderer-backgrounding','--disable-background-timer-throttling',
]})
try{
  const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1})
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  const start=performance.now()
  await page.goto(url.href)
  await page.waitForFunction(()=>window.__capture||
    ['error','unsupported'].includes(document.querySelector('main')?.dataset.state),undefined,{timeout})
  await page.evaluate(path=>{
    if(!window.__capture)throw Error('촬영 모드를 시작할 수 없습니다. '+document.querySelector('#loading')?.textContent)
    window.__capture.setPath(path)
  },path)
  const canvas=page.locator('#scene')
  const layout=await canvas.evaluate(canvas=>{
    const rect=canvas.getBoundingClientRect()
    return {x:rect.x,y:rect.y,width:rect.width,height:rect.height,canvasWidth:canvas.width,canvasHeight:canvas.height}
  })
  if(layout.x||layout.y||layout.width!==width||layout.height!==height||
    layout.canvasWidth!==CAPTURE_VIEW.width||layout.canvasHeight!==CAPTURE_VIEW.height||await page.locator('header, footer, #loading').evaluateAll(
      elements=>elements.some(element=>getComputedStyle(element).display!=='none'),
    )){
    throw Error('촬영 화면의 크기 또는 조작부 숨김 상태가 올바르지 않습니다. '+JSON.stringify(layout))
  }

  const frames=[]
  let previous=0
  for(let index=0;index<frameCount;index++){
    const time=Math.min(duration,index/fps)
    let frame
    try{
      frame=await withTimeout(page.evaluate(dt=>{
        if(dt!==null)window.__capture.step(dt)
        return window.__capture.ready()
      },index?time-previous:null),timeout,`프레임 준비 제한 시간 ${timeout}ms 초과`)
    }catch(error){
      const state=await withTimeout(page.evaluate(()=>({
        capture:window.__capture?.status?.(),screen:{...document.querySelector('main')?.dataset},
      })),5000,'브라우저 상태 조회 시간 초과').catch(error=>({error:error.message}))
      throw Error(`프레임 ${index}/${frameCount-1} (${time.toFixed(3)}초) 준비 실패 · ${JSON.stringify({state,errors})}`,
        {cause:error})
    }
    previous=time
    if(index===0&&path.seed&&await page.locator('main').getAttribute('data-seed')!==path.seed){
      throw Error('이 탐사 화면에서 사용할 수 없는 시드입니다. '+path.seed)
    }
    const file='frame-'+String(index).padStart(6,'0')+'.png'
    await page.screenshot({path:join(out,file),timeout})
    frames.push({file,...frame})
    if(errors.length)throw Error(errors.join('\n'))
  }
  const elapsedSeconds=(performance.now()-start)/1000
  await writeFile(join(out,'frames.json'),JSON.stringify({
    fps,width,height,scale,frameCount,pathSeconds:duration,videoSeconds:frameCount/fps,elapsedSeconds,frames,
  },null,2)+'\n')
  console.log(`${frameCount}장 · ${width}×${height} · 경로 ${duration}초 · 촬영 ${elapsedSeconds.toFixed(2)}초 · ${out}`)
}finally{
  await browser.close()
}
