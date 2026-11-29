import {chromium} from 'playwright-core'
import {createServer} from 'node:http'
import {mkdtemp, mkdir, readFile, rm} from 'node:fs/promises'
import {extname, join, resolve, sep} from 'node:path'

/** 정적 빌드를 무작위 로컬 포트에서 열고 검사가 끝나면 브라우저와 서버를 닫는다. */
export async function visitBuild(run,{directory='dist',viewport={width:1440,height:900},reducedMotion='no-preference',channel='msedge'}={}) {
  const root = resolve(directory), work=resolve('.work/browser')
  await mkdir(work,{recursive:true})
  const profile = await mkdtemp(join(work,'probe-'))
  const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.png':'image/png','.json':'application/json'}
  const host = createServer(async(req,res)=>{
    try {
      const pathname = decodeURIComponent(new URL(req.url,'http://localhost').pathname)
      const target=resolve(root,'.'+(pathname==='/'?'/index.html':pathname))
      if(!target.startsWith(root+sep)){res.writeHead(403).end();return}
      const bytes = await readFile(target)
      res.writeHead(200,{'Content-Type':mime[extname(target)] || 'application/octet-stream'}).end(bytes)
    } catch {res.writeHead(404).end()}
  })
  let browser
  try {
    await new Promise((ok,fail)=>{host.once('error',fail);host.listen(0,'127.0.0.1',ok)})
    const address='http://127.0.0.1:'+host.address().port
    browser=await chromium.launchPersistentContext(profile,{channel,headless:true,viewport,reducedMotion,acceptDownloads:true,
      downloadsPath:work,env:{...process.env,TEMP:work,TMP:work},
      args:['--disable-background-networking','--disable-component-update','--no-first-run','--disable-renderer-backgrounding']})
    const errors=[], external=[]
    await browser.route(/^https?:\/\//,route=>{
      if(new URL(route.request().url()).origin===address)return route.continue()
      external.push(route.request().url());return route.abort()
    })
    const page=browser.pages()[0] || await browser.newPage()
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
    page.on('pageerror',e=>errors.push(e.message))
    await page.goto(address)
    await page.locator('.loading-state').waitFor({state:'hidden'})
    const result=await run(page,browser)
    if(errors.length || external.length)throw Error(JSON.stringify({errors,external}))
    return result
  } finally {
    try {await browser?.close()} finally {
      host.closeAllConnections()
      await new Promise(ok=>host.close(ok))
      if(profile.startsWith(work+sep))await rm(profile,{recursive:true,force:true,maxRetries:4,retryDelay:200})
    }
  }
}
