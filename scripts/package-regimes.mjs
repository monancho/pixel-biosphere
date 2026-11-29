import { readFileSync,writeFileSync } from 'node:fs'
import { resolve,join } from 'node:path'
import { gzipSync,gunzipSync } from 'node:zlib'
import { metricKeys } from '../src/core/environment-regimes.ts'
import { observationKey } from '../src/core/annual-sections.ts'

const [source,destination,...folders]=process.argv.slice(2)
const duneOption=folders.indexOf('--dunes')
const dunes=duneOption>=0?folders.splice(duneOption,2)[1]:null
const exchanges=Object.create(null)
while(folders.includes('--exchange')){
  const [,path]=folders.splice(folders.indexOf('--exchange'),2)
  const {settings,key,result}=JSON.parse(readFileSync(path,'utf8'))
  if(key!==observationKey(settings)||result.version!==1||exchanges[key]||result.scenario!=='storm'||
    (result.site?(result.runs.length!==4||result.runs.some(r=>r.samples.length!==result.days*8)):result.runs.length!==0))
    throw Error('범람원 교환 실험의 시드·조건·표본 수를 확인하세요.')
  exchanges[key]=result
}
const feedback=Object.create(null)
while(folders.includes('--feedback')){
  const [,path]=folders.splice(folders.indexOf('--feedback'),2)
  const {settings,key,result}=JSON.parse(readFileSync(path,'utf8'))
  if(key!==observationKey(settings)||result.version!==2||result.runs.length!==4||feedback[key]||
    result.runs.some(r=>r.rows.length!==result.studyDays)||!result.throughM3)
    throw Error('두 강우 실험 자료의 버전·시드·기간을 확인하세요.')
  feedback[key]=result
}
if(!source||!destination||!folders.length)throw Error('사용법: node scripts/package-regimes.mjs 관측소원본.html 새결과.html 자료폴더...')
const cache=Object.create(null)
for(const folder of folders){
  const meta=JSON.parse(readFileSync(join(folder,'설명.json'),'utf8'))
  if(meta.version!==1||JSON.stringify(Object.keys(meta.metrics))!==JSON.stringify(metricKeys)||cache[meta.key])
    throw Error('서로 다른 시드와 호환되는 격자 자료가 필요합니다.')
  cache[meta.key]=meta.records.map(({binary,...record})=>{
    const bytes=readFileSync(join(folder,binary))
    if(gunzipSync(bytes).byteLength!==meta.width*meta.height*metricKeys.length*4)throw Error('관측 격자 크기를 확인해 주세요.')
    return {...record,data:bytes.toString('base64')}
  })
}
const html=readFileSync(source,'utf8')
if(resolve(source)===resolve(destination)||!html.includes('</head>')||html.includes('id="regime-cache"'))throw Error('원본 단일 관측소와 새 출력 파일을 사용해 주세요.')
const data=JSON.stringify(cache).replace(/</g,'\\u003c')
const example=dunes?'<script id="regime-dunes" type="application/octet-stream">'+gzipSync(readFileSync(dunes)).toString('base64')+'</script>':''
const extra=Object.keys(feedback).length?'<script id="feedback-cache" type="application/json">'+JSON.stringify(feedback).replace(/</g,'\\u003c')+'</script>':''
const exchange=Object.keys(exchanges).length?'<script id="exchange-cache" type="application/json">'+JSON.stringify(exchanges).replace(/</g,'\\u003c')+'</script>':''
writeFileSync(destination,html.replace('</head>',()=>'<script id="regime-cache" type="application/json">'+data+'</script>'+example+extra+exchange+'</head>'),{flag:'wx'})
