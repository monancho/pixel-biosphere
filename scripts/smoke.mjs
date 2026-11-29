import {chromium} from 'playwright-core'
import {spawn, execFileSync} from 'node:child_process'
import {mkdir, mkdtemp, rm} from 'node:fs/promises'
import {resolve, join} from 'node:path'
import {createServer} from 'node:net'
import {setTimeout as sleep} from 'node:timers/promises'

const cwd = resolve(process.argv[2] || '.')
const screenshot = resolve(process.argv[3] || '.work/smoke.png')
const port = await new Promise((ok,fail)=>{
  const probe=createServer()
  probe.once('error',fail)
  probe.listen(0,'127.0.0.1',()=>{const p=probe.address().port; probe.close(()=>ok(p))})
})
const temp = resolve('.work/browser')
await mkdir(temp,{recursive:true})
const profile = await mkdtemp(join(temp,'run-'))
const env = {...process.env,TEMP:temp,TMP:temp}
const server = process.platform === 'win32'
  ? spawn('cmd.exe',['/d','/c','npm.cmd','run','dev','--','--port',String(port),'--strictPort'],{cwd,env,windowsHide:true})
  : spawn('npm',['run','dev','--','--port',String(port),'--strictPort'],{cwd,env})
let log = ''
server.stdout.on('data',chunk=>{log += chunk})
server.stderr.on('data',chunk=>{log += chunk})
let context
try {
  const url = 'http://127.0.0.1:'+port
  let ready = false
  for(let i=0;i<80;i++){
    if(server.exitCode !== null) break
    try { if((await fetch(url)).ok){ready=true; break} } catch {}
    await sleep(150)
  }
  if(!ready) throw Error('개발 서버 기동 실패 '+log)
  context = await chromium.launchPersistentContext(profile,{channel:'msedge',headless:true,env,
    viewport:{width:1440,height:900},args:['--disable-background-networking','--disable-component-update','--no-first-run']})
  const page = context.pages()[0] ?? await context.newPage()
  const errors=[]
  page.on('pageerror',err=>errors.push(err.message))
  page.on('console',m=>{if(m.type()==='error') errors.push(m.text())})
  await page.goto(url)
  await page.waitForFunction(()=>[...document.querySelectorAll('canvas')].some(c=>{
    const ctx=c.getContext('2d');return c.width>=32 && c.height>=16 && ctx && ctx.getImageData(Math.floor(c.width/2),Math.floor(c.height/2),1,1).data[3]>0
  }),{},{timeout:20000})
  await sleep(300)
  await page.screenshot({path:screenshot,animations:'disabled'})
  if(await page.locator('.planet-map').count()) {
    await page.getByRole('button',{name:'일시정지',exact:true}).click()
    await page.waitForFunction(()=>document.querySelector('.live-pill')?.textContent?.includes('정지'))
    const layer=page.getByLabel('지도 레이어')
    for(const choice of await layer.locator('option').allTextContents()){
      await layer.selectOption({label:choice})
      if(!(await page.locator('.legend-item').count()))throw Error('범례 누락 '+choice)
    }
    await layer.selectOption({label:'지형'})
    await page.getByRole('button',{name:'지도 확대',exact:true}).click()
    await page.locator('.planet-map').click({position:{x:160,y:120}})
    for(const s of ['1','2','4','8','16','32','64']) await page.getByLabel('재생 속도').selectOption(s)
    await page.getByRole('button',{name:'설정',exact:true}).click()
    if(!(await page.getByRole('dialog').isVisible()))throw Error('설정 열기 실패')
    await page.getByRole('button',{name:'닫기',exact:true}).click()
    await page.setViewportSize({width:390,height:844})
    await sleep(150)
    if(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+1))throw Error('작은 화면 가로 넘침')
    await page.screenshot({path:screenshot.replace(/\.png$/, '-mobile.png')})
  }
  if(errors.length) throw Error(errors.join('\n'))
  console.log(JSON.stringify({ok:true,entry:'npm run dev',title:await page.title(),canvas:await page.locator('canvas').count(),consoleErrors:errors.length}))
} finally {
  try { await context?.close() } finally {
    if(server.exitCode===null && process.platform==='win32') {
      try {execFileSync('taskkill',['/pid',String(server.pid),'/t','/f'],{stdio:'ignore',windowsHide:true})}catch{}
    } else {server.kill('SIGTERM')}
    await rm(profile,{recursive:true,force:true,maxRetries:3,retryDelay:150})
  }
}
