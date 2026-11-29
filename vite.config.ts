import { defineConfig } from 'vite'
import {createHash} from 'node:crypto'
import {readFileSync,readdirSync} from 'node:fs'
import {copyFile,cp,readFile} from 'node:fs/promises'

function sourceFiles(directory:string):string[]{
  return readdirSync(directory,{withFileTypes:true}).flatMap(entry=>{
    const path=directory+'/'+entry.name
    return entry.isDirectory()?sourceFiles(path):path.endsWith('.ts')?[path]:[]
  })
}

function demoVersion(){
  const paths=[...sourceFiles('src/core'),...sourceFiles('src/ui'),
    ...sourceFiles('src/engine').filter(path=>/\/(?:bake[.-]|demo-(?:bake|format)\.|field-material\.|grid\.)/.test(path))]
  const hash=createHash('sha256')
  for(const path of paths.sort())hash.update(path+'\0').update(readFileSync(path,'utf8').replace(/\r\n/g,'\n')).update('\0')
  return hash.digest('hex')
}

export default defineConfig(({mode})=>{
  const pages=mode==='pages',outDir='dist/pages',data='.work/demo/data'
  const code=pages||mode==='demo-bake'?demoVersion():''
  return {
    base:pages?'/pixel-biosphere/':'./',
    define:{__DEMO_CODE_VERSION__:JSON.stringify(code)},
    worker:{format:'iife'},
    // index.html은 기본 빌드에서 단일 HTML로 포장한다.
    build:{target:'es2022',modulePreload:{polyfill:false},...(pages?{outDir}:{}),
      rollupOptions:{input:pages?['explore.html']:['index.html','explore.html']}},
    plugins:pages?[{
      name:'pages-explore-entry',
      apply:'build',
      async closeBundle(){
        await copyFile(outDir+'/explore.html',outDir+'/index.html')
        const manifest=await readFile(data+'/manifest.json','utf8').catch(error=>{
          if(error.code!=='ENOENT')throw error
        })
        if(manifest&&JSON.parse(manifest).code===code)await cp(data,outDir+'/demo-data',{recursive:true})
        else console.warn('이 코드 버전의 데모 데이터가 없습니다. npm run bake:demo를 실행하면 Pages 빌드에 포함됩니다.')
      },
    }]:[],
  }
})
