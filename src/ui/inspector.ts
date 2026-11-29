import type { Animal, Meal, World } from '../core/types.ts'
import { plantCover } from '../core/flora.ts'
import { colorAt, hex } from './atlas.ts'
import { renderIcon } from './sprites.ts'
import { BIOMES, SPECIES, button, clamp, coordinate, cycle, dateLabel, drawAnimal, h, pct } from './pixels.ts'

export function biomeName(w: World, cell: number) {
  return ['', '바다', '호수', '강'][w.land.water[cell]] || BIOMES[w.land.biome[cell]] || '육지'
}
export { openingSite as initialCell } from './opening-site.ts'
function cutaway(canvas: HTMLCanvasElement, w: World, cell: number) {
  const ctx = canvas.getContext('2d')!
  const { width, height } = w.settings
  const cx = cell % width, cy = Math.floor(cell/width), n = 15, step = 4, span = (n-1)/2
  ctx.clearRect(0,0,canvas.width,canvas.height)
  function poly(points: number[][], ink: string) {
    ctx.fillStyle = ink; ctx.beginPath()
    for (let j=0;j<points.length;j++) {
      const [x,y]=points[j]
      if (!j) ctx.moveTo(Math.round(x),Math.round(y)); else ctx.lineTo(Math.round(x),Math.round(y))
    }
    ctx.closePath(); ctx.fill()
  }
  const centerHeight = w.land.elevation[cell]
  for (let dy=0;dy<n;dy++) for (let dx=0;dx<n;dx++) {
    const i = clamp(cy+dy-span,0,height-1)*width+cycle(cx+dx-span,width)
    const land = w.land, water = land.water[i]
    const elevation = water === 1 || water === 2 ? 0 : land.elevation[i]
    const rise = Math.round(clamp((elevation - Math.max(0,centerHeight)) * 20, -12, 20))
    const x = canvas.width/2 + (dx-dy)*step, base = 12+(dx+dy)*2, y = base-rise
    const floor = base+13, color = hex(colorAt(w,i,'지형'))
    if (dy === n-1) {
      poly([[x-step,y+2],[x,y+4],[x,floor+4],[x-step,floor+2]], water ? '#244b5b' : '#62553f')
      ctx.fillStyle = water ? '#396375' : '#8b7856'; ctx.fillRect(x-step,Math.max(floor-2,y+2),2,1)
    }
    if (dx === n-1) poly([[x+step,y+2],[x,y+4],[x,floor+4],[x+step,floor+2]],water?'#1f3e4d':'#4d4636')
    poly([[x,y],[x+step,y+2],[x,y+4],[x-step,y+2]],color)
    if (!water && land.forest[i] > .27 && (i*13%17)/17 < land.forest[i]) {
      ctx.fillStyle='#3c4a37';ctx.fillRect(x,y-2,1,5)
      ctx.fillStyle='#315640';ctx.fillRect(x-2,y-4,5,3);ctx.fillRect(x-1,y-6,3,4)
      ctx.fillStyle='#7b9b63';ctx.fillRect(x-1,y-5,1,3)
    }
  }
}
const actionLabel: Record<string,string> = { idle:'휴식',walk:'이동',eat:'섭식',sleep:'수면',dead:'죽음' }
const previewCount = 3
const pageSize = 32

function mealLabel(meal:Meal,cell:number,w?:World){
  const labels:string[]=[]
  const hunt=meal.hunt
  if(hunt)labels.push(SPECIES[hunt[0]]+' 사냥'+(w?' · '+coordinate(w,hunt[1]):''))
  if(meal.carrion)labels.push('사체 섭취'+(w?' · '+coordinate(w,cell):''))
  return labels.join(w?'\n':' · ')
}

function animalRow(id: number, toggle: () => void) {
  const button=h('button','animal-row'), portrait=h('canvas','animal-icon'), info=h('span','animal-info')
  const title=h('strong'), detail=h('small','muted'), action=h('span','track-word')
  button.type='button';button.dataset.id=String(id);portrait.setAttribute('aria-hidden','true')
  detail.id='animal-detail-'+id;button.setAttribute('aria-describedby',detail.id)
  info.append(title,detail);button.append(portrait,info,action);button.addEventListener('click',toggle)
  let species=-1
  function update(a: Animal, active: boolean, meal: Meal | undefined) {
    if(species!==a.species){
      species=a.species
      portrait.width=portrait.height=8
      drawAnimal(portrait.getContext('2d')!,species,0,0,1)
      renderIcon(portrait,'icon/species/'+species)
      title.textContent=SPECIES[species]+' #'+id
    }
    let activity=actionLabel[a.action]??'활동 중'
    if(meal)activity=(a.action==='eat'?'':activity+' · 오늘 ')+mealLabel(meal,a.cell)
    const description=a.age+'일 · 활력 '+Math.round(a.energy)+' · '+activity+(a.sick?' · 질병':'')
    if(detail.textContent!==description)detail.textContent=description
    const label=title.textContent+' 개체 추적 '+(active?'해제':'시작')
    if(button.getAttribute('aria-label')!==label){
      button.setAttribute('aria-label',label)
      action.textContent=active?'해제':'추적'
    }
  }
  return {button,update}
}

export class Inspector {
  readonly element = h('aside','panel inspector')
  private readonly sceneButton = button('장면 지점 보기','text-btn')
  private readonly canvas = h('canvas','cutaway')
  private readonly name = h('h3','site-name')
  private readonly coordinates = h('span','coords')
  private readonly cover = h('p','site-cover')
  private readonly values = new Map<string, HTMLElement>()
  private readonly animals = h('div','nearby-list')
  private readonly animalHeading = h('h3','','주변 동물')
  private readonly radius = h('span','muted','반경 3칸')
  private readonly more = h('button','nearby-more')
  private readonly pager = h('div','nearby-pages')
  private readonly range = h('span','muted')
  private readonly empty = h('p','empty-small','지금 이곳에서 관찰된 동물이 없습니다.')
  private readonly rows = new Map<number,ReturnType<typeof animalRow>>()
  private nearby: Animal[] = []
  private observedMeals?: Meal[]
  private mealsById = new Map<number,Meal>()
  private tracked: number | null = null
  private expanded = false
  private page = 0
  private followPage = false
  private readonly followState = h('p','hint tracking-state')
  private readonly onTrack: (id: number | null)=>void
  private lastCut = -Infinity
  private drawnTerrain?: World['land']['elevation']
  private drawnDay = -1
  private lastCell = -1
  showSceneButton(show:boolean) {
    if(this.sceneButton.hidden===!show)return
    const focused=document.activeElement===this.sceneButton
    this.sceneButton.hidden=!show
    // 선택을 반영한 뒤, 사라진 버튼의 키보드 초점을 지점 이름으로 이어 준다.
    if(focused && !show)queueMicrotask(()=>{
      if(document.activeElement===document.body || document.activeElement===this.sceneButton)this.name.focus({preventScroll:true})
    })
  }
  constructor(onTrack: (id: number|null)=>void, inspectScene:()=>void) {
    this.onTrack = onTrack
    this.sceneButton.hidden=true;this.sceneButton.addEventListener('click',inspectScene)
    this.name.tabIndex=-1
    const head = h('div','panel-heading');head.append(h('h2','','관측 지점'),this.sceneButton)
    const site = h('div','site-card'), text = h('div','site-copy')
    text.append(h('span','small-label','선택한 생물권'),this.name,this.coordinates,this.cover)
    this.canvas.width=132;this.canvas.height=88;this.canvas.setAttribute('aria-label','선택 지점 주변 15×15칸의 지형 단면');this.canvas.setAttribute('role','img')
    site.append(text,this.canvas)
    const stats=h('dl','site-stats')
    for(const key of ['기온','강수 지수','토양 비옥도','수관 밀도']) {
      const item=h('div'), value=h('dd');item.append(h('dt','',key),value);stats.append(item);this.values.set(key,value)
    }
    this.animalHeading.tabIndex=-1
    this.animals.id='nearby-animals'
    this.more.type='button';this.more.hidden=true;this.more.setAttribute('aria-controls',this.animals.id)
    this.more.addEventListener('click',()=>{
      this.expanded=!this.expanded
      this.more.focus({preventScroll:true})
      this.drawAnimals()
    })
    const sub=h('div','sub-heading');sub.append(this.animalHeading,this.radius,this.more)
    this.pager.hidden=true;this.pager.setAttribute('role','group');this.pager.setAttribute('aria-label','주변 동물 목록 페이지')
    this.pager.append(this.range)
    for(const label of ['처음','이전','다음','마지막']){
      const button=h('button','',label);button.type='button'
      button.setAttribute('aria-label',label+' 페이지');button.setAttribute('aria-controls',this.animals.id)
      button.addEventListener('click',()=>{
        if(button.getAttribute('aria-disabled')==='true')return
        button.focus({preventScroll:true})
        this.followPage=false
        const last=Math.ceil(this.nearby.length/pageSize)-1
        this.page=label==='처음'?0:label==='마지막'?last:this.page+(label==='다음'?1:-1)
        this.animals.scrollTop=0
        this.drawAnimals()
      })
      this.pager.append(button)
    }
    this.element.append(head,site,stats,sub,this.pager,this.animals,this.followState)
  }
  update(w: World, cell: number, tracked: number | null, paused = false) {
    if (cell < 0 || cell >= w.land.water.length) return
    const changed = cell !== this.lastCell
    this.name.textContent = biomeName(w,cell); this.coordinates.textContent=coordinate(w,cell)
    const water=w.land.water[cell]
    this.cover.textContent='식생 피복 '+(water===1 || water===2?'해당 없음':(plantCover(w.land,cell)*100).toFixed(1)+'%')
    this.values.get('기온')!.textContent=(w.land.temperature[cell]+w.climate.tempDelta).toFixed(1)+' °C'
    this.values.get('강수 지수')!.textContent=pct(clamp(w.land.rain[cell]*w.climate.rainFactor,0,1))
    this.values.get('토양 비옥도')!.textContent=w.land.water[cell] === 1 ? '해양' : pct(w.land.soil[cell])
    this.values.get('수관 밀도')!.textContent=pct(w.land.forest[cell])
    const now=performance.now()
    if (changed || this.drawnTerrain !== w.land.elevation ||
        (this.drawnDay !== w.tick && (paused || now - this.lastCut > 850))) {
      cutaway(this.canvas, w, cell)
      this.drawnTerrain = w.land.elevation
      this.drawnDay = w.tick
      this.lastCut = now
    }
    this.lastCell=cell
    const {width}=w.settings, x=cell%width,y=Math.floor(cell/width)
    const near: {animal:Animal,distance:number}[]=[]
    for(const animal of w.animals){
      const dx=Math.abs(animal.cell%width-x), dy=Math.floor(animal.cell/width)-y
      const distance=Math.min(dx,width-dx)**2+dy**2
      if(distance<=9)near.push({animal,distance})
    }
    this.nearby=near.sort((a,b)=>a.distance-b.distance || a.animal.id-b.animal.id).map(v=>v.animal)
    if(this.tracked!==tracked)this.followPage=tracked!==null
    this.tracked=tracked
    if(this.observedMeals!==w.meals){
      this.observedMeals=w.meals
      this.mealsById=new Map(w.meals.map(m=>[m.id,m]))
    }
    this.drawAnimals()
    let follow=tracked===null?'':'개체 #'+tracked+'의 이동을 따라가는 중'
    const meal=tracked===null?undefined:this.mealsById.get(tracked)
    const diner=meal&&this.nearby.find(a=>a.id===meal.id)
    if(meal&&diner)follow+='\n'+dateLabel(w.tick)+' · '+mealLabel(meal,diner.cell,w)
    if(this.followState.textContent!==follow)this.followState.textContent=follow
  }

  private drawAnimals() {
    const focus=document.activeElement
    const oldIndex=focus?.parentElement===this.animals ? Array.from(this.animals.children).indexOf(focus) : -1
    const focusedId=focus instanceof HTMLButtonElement && oldIndex>=0 ? Number(focus.dataset.id) : -1
    const position=this.nearby.findIndex(a=>a.id===focusedId)
    if(position>=previewCount)this.expanded=true
    const extra=Math.max(0,this.nearby.length-previewCount)
    const open=this.expanded && extra>0
    const last=Math.max(0,Math.ceil(this.nearby.length/pageSize)-1)
    const anchor=oldIndex<0 && open && this.followPage?this.nearby.findIndex(a=>a.id===this.tracked):position
    this.page=anchor>=0?Math.floor(anchor/pageSize):Math.min(this.page,last)
    const start=open?this.page*pageSize:0
    const visible=this.nearby.slice(start,start+(open?pageSize:previewCount))
    this.pager.hidden=!open || !last
    if(!this.pager.hidden){
      const count=this.nearby.length.toLocaleString('ko')
      const range=(start+1).toLocaleString('ko')+'–'+(start+visible.length).toLocaleString('ko')+' / '+count+'마리'
      if(this.range.textContent!==range)this.range.textContent=range
      this.pager.querySelectorAll('button').forEach((b,i)=>b.setAttribute('aria-disabled',String(i<2?this.page===0:this.page===last)))
    }
    this.more.hidden=!extra;this.more.setAttribute('aria-expanded',String(open))
    const more=open?'접기':extra.toLocaleString('ko')+'마리 더 보기', radius=open?'반경 3칸 · '+this.nearby.length.toLocaleString('ko')+'마리':'반경 3칸'
    if(this.more.textContent!==more)this.more.textContent=more
    if(this.radius.textContent!==radius)this.radius.textContent=radius
    const keep=new Set(visible.map(a=>a.id))
    for(const [id,row] of this.rows)if(!keep.has(id)){row.button.remove();this.rows.delete(id)}
    if(visible.length)this.empty.remove()
    else if(!this.empty.parentNode)this.animals.append(this.empty)
    const buttons=visible.map(a=>{
      const id=a.id
      let row=this.rows.get(id)
      if(!row){row=animalRow(id,()=>this.onTrack(this.tracked===id?null:id));this.rows.set(id,row)}
      row.update(a,this.tracked===id,this.mealsById.get(id))
      return row.button
    })
    // 초점 행은 떼지 않고 양옆의 행만 이동시켜 재생 중에도 키를 놓을 때 같은 개체가 선택된다.
    const pivot=Math.max(0,position-start)
    if(buttons.length){
      if(!buttons[pivot].parentNode)this.animals.append(buttons[pivot])
      for(let i=pivot-1;i>=0;i--)
        if(buttons[i].nextElementSibling!==buttons[i+1])this.animals.insertBefore(buttons[i],buttons[i+1])
      for(let i=pivot+1;i<buttons.length;i++)
        if(buttons[i-1].nextElementSibling!==buttons[i])this.animals.insertBefore(buttons[i],buttons[i-1].nextElementSibling)
    }
    if(this.pager.contains(focus) && this.pager.hidden && extra)this.more.focus({preventScroll:true})
    else if((oldIndex>=0 && position<0) || (focus===this.more && !extra) || (this.pager.contains(focus) && !extra)){
      const next=buttons[Math.min(Math.max(0,oldIndex),buttons.length-1)]??this.animalHeading
      next.focus({preventScroll:true})
    }
    const current=document.activeElement
    if(oldIndex!==position-start && current?.parentElement===this.animals){
      const row=current.getBoundingClientRect(),list=this.animals.getBoundingClientRect()
      if(row.top<list.top)this.animals.scrollTop+=row.top-list.top
      else if(row.bottom>list.bottom)this.animals.scrollTop+=row.bottom-list.bottom
    }
  }
}
