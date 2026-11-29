import type { ContinentalAtlas } from '../core/continental.ts'
import { floraGuilds,potentialFlora,potentialFloraAt,type FloraSite } from '../core/potential-flora.ts'
import { coordinate } from '../core/catchment-sites.ts'
import { h } from './pixels.ts'

function resourceSection(id:string,s:FloraSite){
  if(id==='bare'){
    if(s.domain)return s.domain===1?'freshwater':'coast'
    if(s.snow>.65)return 'cold'
    if(s.salineBasin>.2||s.lava>.34||s.carbonate>.5)return 'special'
    if(s.elevationM>1700)return 'mountain'
    return s.moisture<.3?'dry':'rock'
  }
  if(['crevice','gravel'].includes(id))return 'rock'
  if(['carbonate','lava','salineflat'].includes(id))return 'special'
  if(id==='alpine')return 'mountain'
  if(id==='tundra'||id==='boreal')return 'cold'
  if(id==='scrub'||id==='sand')return 'dry'
  if(['freshwater','riparian','wetland','bog'].includes(id))return 'freshwater'
  if(['saltmarsh','dune','mangrove','seagrass','seaweed'].includes(id))return 'coast'
  return 'plain'
}

export function potentialPanel(onSelect:(cell:number)=>void,onWalk:()=>void){
  const root=h('aside','potential-panel'),location=h('p','formation-meta'),heading=h('h3')
  const selector=h('select'),label=h('label','potential-picker','식물군별 관측점 ')
  label.append(selector)
  const selected=h('p','flora-choice')
  selected.hidden=true
  const title=h('h4','','식생 후보와 적합도'),scores=h('ol','flora-scores')
  const more=h('details'),rest=h('ul','flora-other')
  more.append(h('summary','','그 밖의 후보'),rest)
  const conditions=h('dl','flora-conditions'),limits=h('p','formation-meta')
  const resources=h('a','','기존 리소스와 추가 제작 항목')
  const auditUrl=(import.meta.env.DEV?'./offline/':'./')+'식생-리소스-점검표.html'
  resources.target='_blank';resources.rel='noopener'
  const walk=h('button','text-btn','이 지점의 생태 근경');walk.type='button';walk.onclick=onWalk
  root.append(label,location,heading,walk,selected,title,scores,more,conditions,limits,resources)
  root.hidden=true
  let atlas:ContinentalAtlas|undefined,cell=-1,selectedCell=-1,selectedGuild=-1
  selector.onchange=()=>{
    if(!atlas)return
    const current=cell
    selectedGuild=selector.value===''?-1:Number(selector.value)
    selectedCell=selectedGuild<0?-1:potentialFlora(atlas).bestSites[selectedGuild]
    cell=-1
    if(selectedCell>=0)onSelect(selectedCell)
    else if(current>=0)show(atlas,current)
  }
  const index=(value:number)=>Math.round(value*100)+'/100'
  function row(name:string,value:string){
    const line=h('div');line.append(h('dt','',name),h('dd','',value));return line
  }
  function show(a:ContinentalAtlas,i:number){
    if(atlas===a&&cell===i)return
    if(atlas!==a){
      selectedCell=-1;selectedGuild=-1
      const {bestSites}=potentialFlora(a)
      selector.replaceChildren(new Option('후보를 골라 이동',''))
      for(const [k,g] of floraGuilds.entries()){
        const option=new Option(g.name+(bestSites[k]<0?' · 대표 지점 없음':''),String(k))
        option.disabled=bestSites[k]<0;selector.add(option)
      }
    }
    if(selectedCell!==i){selectedGuild=-1;selectedCell=-1;selector.value=''}
    atlas=a;cell=i
    const observation=potentialFloraAt(a,i),s=observation.site
    heading.textContent=observation.terrain
    location.textContent='행성 격자 중심 · '+coordinate(i,a)+(s.domain===0?' · 연결 육지 '+observation.region:'')
    const ranked=floraGuilds.map((g,k)=>({g,score:observation.scores[k]})).filter(x=>x.score>=.005).sort((l,r)=>r.score-l.score)
    const chosen=selectedGuild>=0?floraGuilds[selectedGuild]:undefined
    selected.hidden=!chosen
    if(chosen){
      const place=ranked.findIndex(x=>x.g.id===chosen.id)+1
      selected.textContent=chosen.name+' · '+index(observation.scores[selectedGuild])+' · 이 지점 '+place+'순위'
    }
    resources.textContent=chosen?chosen.name+' 리소스 점검표':'기존 리소스와 추가 제작 항목'
    resources.href=auditUrl+'#'+resourceSection(chosen?.id??ranked[0]?.g.id??'bare',s)
    scores.replaceChildren(...ranked.slice(0,3).map(({g,score})=>{
      const item=h('li'),name=h('strong','',g.name),value=h('span','',index(score)),bar=h('div','flora-meter'),fill=h('i')
      bar.setAttribute('aria-hidden','true');fill.style.width=score*100+'%';fill.style.backgroundColor='rgb('+g.color.join(',')+')';bar.append(fill)
      item.append(name,value,bar,h('small','',g.forms));return item
    }))
    more.hidden=ranked.length<=3
    rest.replaceChildren(...ranked.slice(3).map(({g,score})=>h('li','',g.name+' · '+index(score)+' · '+g.forms)))
    const measured=[row(s.domain===0?'해발':'바닥 수심',Math.round(s.domain===0?s.elevationM:s.depthM)+' m'),
      row('추정 한랭기 / 온난기',s.coldC.toFixed(1)+' / '+s.warmC.toFixed(1)+' °C')]
    if(s.domain===0)measured.push(row('기반암 / 표토 피복',s.rockName+' / '+s.coverM.toFixed(2)+' m'),
      row('수분 / 배수 지수',index(s.moisture)+' · '+index(s.drainage)),row('암반 노출 / 적설 경향',index(s.exposure)+' · '+index(s.snow)),
      row('담수 영향 / 조석 영향',index(s.fresh)+' · '+index(s.tide)))
    else measured.push(row('바닥의 암반 성향',index(s.rockBed)),row('모래 기질 지수',index(s.sand)))
    conditions.replaceChildren(...measured)
    limits.textContent=s.domain?'얕은 물의 식생 후보는 수심과 바닥 기질로 추정합니다. 바닥까지 도달한 빛의 실측값은 없습니다.'
      :'생성 기후·표토 자료에서 산출한 지형별 비교 지수입니다. 여러 식물군이 같은 지점에 함께 적합할 수 있습니다.'
  }
  return {root,show}
}
