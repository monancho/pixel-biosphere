import {createWriteStream} from 'node:fs'
import {cp,mkdir,mkdtemp,readFile,rm,stat} from 'node:fs/promises'
import {dirname,join,resolve} from 'node:path'
import {pipeline} from 'node:stream/promises'
import {chromium} from 'playwright-core'
import {createServer} from 'vite'

const work=resolve('.work/demo')
const output=join(work,'data')
const fileLimit=100_000_000,totalLimit=200_000_000
await mkdir(work,{recursive:true})
const staging=await mkdtemp(join(work,'bake-'))
const started=performance.now()
let bytes=0,largest=0,browser,server
const files=new Map()
try{
  server=await createServer({
    mode:'demo-bake',server:{host:'127.0.0.1',watch:null},
    plugins:[{name:'demo-bake-local',configureServer(vite){
      vite.middlewares.use('/__demo_bake__',async(req,res,next)=>{
        const path=req.url?.slice(1)
        if(req.method==='GET'&&!path){
          res.setHeader('Content-Type','text/html; charset=utf-8')
          res.end(await vite.transformIndexHtml('/__demo_bake__/',
            '<!doctype html><head><meta charset=utf-8><link rel=icon href="data:,"></head><script type=module src="/src/engine/demo-bake.ts"></script>'))
          return
        }
        if(req.method!=='PUT')return next()
        const length=Number(req.headers['content-length'])
        if(!/^(manifest\.json|atlas\.bin|region\/\d+\/\d+\.bin|near\/[0-3]\/\d+\/\d+(?:-\d+)?\.bin)$/.test(path??'')||
          files.has(path)||!Number.isSafeInteger(length)||length<1||length>=fileLimit||bytes+length>totalLimit){
          res.writeHead(400).end('파일 경로, 크기 또는 전체 용량이 허용 범위를 벗어났습니다.')
          return
        }
        bytes+=length
        largest=Math.max(largest,length)
        files.set(path,length)
        const name=join(staging,path)
        try{
          await mkdir(dirname(name),{recursive:true})
          await pipeline(req,createWriteStream(name,{flags:'wx'}))
          if((await stat(name)).size!==length)throw Error('기록된 파일 크기가 다릅니다 · '+path)
          res.writeHead(201).end()
        }catch(error){
          console.error(error)
          res.writeHead(500).end()
        }
      })
    }}],
  })
  await server.listen()
  const channel=process.env.DEMO_BROWSER||(process.platform==='win32'?'msedge':'chromium')
  browser=await chromium.launch({channel,headless:true,args:['--disable-background-networking']})
  const page=await browser.newPage()
  page.on('console',message=>console.log(message.text()))
  page.on('pageerror',error=>console.error(error))
  await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/__demo_bake__/')
  await page.waitForFunction(()=>typeof globalThis.bakeDemo==='function')
  const baked=await page.evaluate(()=>globalThis.bakeDemo())
  const manifest=JSON.parse(await readFile(join(staging,'manifest.json'),'utf8'))
  if(!manifest.code||baked.regions!==2048||files.size!==baked.regions+baked.near+2||
    Object.keys(manifest.files).length!==files.size-1||
    Object.entries(manifest.files).some(([path,size])=>files.get(path)!==size)){
    throw Error('데모 매니페스트와 구운 파일이 일치하지 않습니다 · '+JSON.stringify({...baked,files:files.size,code:manifest.code}))
  }
  await rm(output,{recursive:true,force:true})
  // Windows에서는 Vite 파일 감시가 임시 폴더를 잡고 있어 이름 변경이 EPERM으로 실패한다. 복사로 옮긴다.
  await cp(staging,output,{recursive:true})
  console.log(JSON.stringify({...baked,bytes,files:files.size,largest,elapsedMs:Math.round(performance.now()-started),
    code:manifest.code,output}))
}finally{
  await browser?.close()
  await server?.close()
  await rm(staging,{recursive:true,force:true})
}
