import {build} from 'vite'
import {writeFile} from 'node:fs/promises'

// 일반 게임과 동일한 근경 뷰를 file://에서도 여는 단일 HTML로 내보낸다.
const result=await build({configFile:false,base:'./',build:{write:false,assetsInlineLimit:Infinity,target:'es2022',
  rollupOptions:{input:'field.html',output:{inlineDynamicImports:true}}}})
const assets=result.output
const html=assets.find(a=>a.fileName==='field.html').source
const js=assets.find(a=>a.type==='chunk'&&a.isEntry).code
const text=html.replace(/<script type="module"[^>]*src="[^"]+"[^>]*><\/script>/,()=>'<script type="module">'+js.replace(/<\/script/gi,'<\\/script')+'</script>')
if(text===html||assets.some(a=>a.type==='asset'&&a.fileName!=='field.html'))throw Error('근경 리소스가 모두 HTML에 포함되어야 합니다.')
await writeFile('dist/field.html',text)
