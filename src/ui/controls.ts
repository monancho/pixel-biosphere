import type { Settings } from '../core/types.ts'
import type { ObservatoryAPI } from '../bridge.ts'
import { decodeSettings, encodeSettings } from '../core/share.ts'
import { SPECIES, button, h } from './pixels.ts'

function field(label: string, control: HTMLElement) {
  const wrap=h('label','field');wrap.append(h('span','',label),control);return wrap
}
function input(type:string) {const node=h('input');node.type=type;return node}
export function dialogs(root: HTMLElement, api: ObservatoryAPI, notify:(v:string)=>void) {
  const config=h('dialog','dialog'),guide=h('dialog','dialog help-dialog')
  function heading(d:HTMLDialogElement,title:string) {
    const header=h('div','dialog-head');const close=button('닫기','text-btn')
    close.addEventListener('click',()=>d.close());header.append(h('h2','',title),close);return header
  }
  config.append(heading(config,'행성 설정'));guide.append(heading(guide,'관측 안내'))
  const basics=h('p','guide-copy','이 행성에서는 물과 기후, 식물, 동물이 서로 영향을 주며 살아갑니다. 지도에서 한 칸을 고르면 주변 지형과 동물을 살펴볼 수 있습니다.')
  const keys=h('dl','shortcut-list')
  for(const [action,key] of [['재생 · 일시정지','Space'],['속도 낮춤 · 높임','[  ]'],['지도 확대 · 축소','+  −'],['지도 이동','방향키 · 드래그'],['전체 지도','0'],['장소 선택','클릭 · 탭'],['가까이 보기','휠 · 두 손가락']]){
    const r=h('div');r.append(h('dt','',action),h('dd','',key));keys.append(r)
  }
  guide.append(basics,keys)
  let source: Settings | undefined
  let shownSeed = ''
  const form=h('form','config-form'),seed=input('text'),size=h('select'),sea=input('number'),temp=input('number')
  const rules=h('select')
  for(const [v,t] of [['10','산맥·다년설·해저 지형 · PB10'],['9','대기·해양·지질 행성 · PB9'],['8','열·물·암석 순환 · PB8'],['7','강둑과 수위 · PB7'],['6','침식·퇴적과 유역 · PB6'],['5','자전·대기·해양 행성 · PB5'],['4','구면 행성 · PB4'],['3','평면 판 형성 · PB3'],['2','기존 지형 · PB2'],['1','초기 관측 · PB1']])rules.add(new Option(t,v))
  seed.required=true;seed.maxLength=128
  for(const [width,height] of [[128,64],[256,128],[384,192],[512,256]]) size.add(new Option(width+' × '+height,width+'x'+height))
  sea.min='10';sea.max='90';sea.step='any';sea.required=true;temp.min='-15';temp.max='40';temp.step='any';temp.required=true
  form.append(field('시드',seed),field('지도 크기',size),field('바다 비율 (%)',sea),field('기준 기온 (°C)',temp),field('생성 규칙',rules))
  const animals=h('fieldset','species-field');animals.append(h('legend','','서식할 종'))
  const enabled=SPECIES.map(name=>{const c=input('checkbox'),label=h('label');label.append(c,document.createTextNode(name));animals.append(label);return c})
  const create=h('button','primary-btn','이 설정으로 새 행성 열기');create.type='submit'
  form.append(animals,create)
  form.addEventListener('submit',e=>{
    e.preventDefault()
    if(!seed.value.trim()){seed.setCustomValidity('시드를 입력하세요.');seed.reportValidity();return}
    const [width,height]=size.value.split('x').map(Number)
    const originalSeed = source && seed.value === shownSeed ? source.seed : seed.value.trim()
    const seaRatio = source && sea.value === String(source.seaRatio * 100) ? source.seaRatio : Number(sea.value) / 100
    try{api.reset({seed:originalSeed,width,height,seaRatio,baseTemp:Number(temp.value),species:enabled.map(i=>i.checked),neighborRule:rules.value==='1'?1:2,terrainVersion:rules.value==='10'?10:rules.value==='9'?9:rules.value==='8'?8:rules.value==='7'?7:rules.value==='6'?6:rules.value==='5'?5:rules.value==='4'?4:rules.value==='3'?3:undefined});config.close();notify('새 행성을 생성합니다.')}catch(err){notify(message(err))}
  })
  seed.addEventListener('input',()=>seed.setCustomValidity(''))
  const memory=h('section','storage-controls');memory.append(h('h3','','관측 기록'))
  const file=input('file');file.accept='.json,.biosphere,application/json';file.hidden=true
  async function run(b:HTMLButtonElement,job:()=>Promise<void>,done:string) {
    b.disabled=true
    try{await job();notify(done)}catch(error){notify(message(error))}finally{b.disabled=false}
  }
  const operations=[
    ['브라우저에 저장',()=>api.save(),'현재 관측을 저장했습니다.'],
    ['저장한 관측 열기',()=>api.load(),'저장한 관측을 열었습니다.'],
    ['파일로 내보내기',()=>api.exportFile(),'관측 파일을 내보냈습니다.'],
  ] as const
  for(const [label,job,done] of operations){
    const b=button(label,'text-btn');b.addEventListener('click',()=>{void run(b,job,done)});memory.append(b)
  }
  const importBtn=button('파일 불러오기','text-btn');importBtn.addEventListener('click',()=>file.click())
  file.addEventListener('change',()=>{const f=file.files?.[0];if(f)void run(importBtn,()=>api.importFile(f),'관측 파일을 열었습니다.');file.value=''})
  memory.append(importBtn,file)
  const share=h('section','share-controls'),code=h('textarea')
  code.rows=2;code.setAttribute('aria-label','시드와 설정 공유 문자열');code.spellcheck=false
  share.append(h('h3','','시드와 설정 공유'),code)
  const copy=button('문자열 복사','text-btn'),use=button('설정 읽기','text-btn')
  copy.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(code.value);notify('공유 문자열을 복사했습니다.')}catch{code.focus();code.select();notify('선택한 문자열을 복사하세요.')}})
  use.addEventListener('click',()=>{try{populate(decodeSettings(code.value.trim()));notify('공유 문자열에서 설정을 읽었습니다.')}catch{notify('공유 문자열을 읽을 수 없습니다. 전체 문자열을 확인하세요.')}})
  share.append(copy,use);config.append(form,memory,share);root.append(config,guide)
  function populate(s:NonNullable<ObservatoryAPI['frame']>['world']['settings']){
    source=s
    rules.value=String(s.terrainVersion??s.neighborRule??2)
    seed.value=s.seed
    shownSeed=seed.value
    const sz=s.width+'x'+s.height
    if(!Array.from(size.options).some(o=>o.value===sz))size.add(new Option(s.width+' × '+s.height,sz))
    size.value=sz;sea.value=String(s.seaRatio*100);temp.value=String(s.baseTemp)
    enabled.forEach((box,i)=>box.checked=s.species[i]);code.value=encodeSettings(s)
  }
  for(const d of [config,guide]){
    d.addEventListener('click',e=>{if(e.target!==d)return;const r=d.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)d.close()})
  }
  return {
    settings:()=>{if(api.frame){populate(api.frame.world.settings);config.showModal()}},
    help:()=>guide.showModal(),
    open:()=>config.open||guide.open,
  }
}
function message(err:unknown) {return err instanceof Error?err.message:'관측 기록을 처리하지 못했습니다.'}
