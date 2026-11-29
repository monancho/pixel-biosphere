import { FAUNA } from '../core/ecology-balance.ts'
import { spriteAsset } from '../assets.ts'
import type { World } from '../core/types.ts'
import { clamp, cycle } from './pixels.ts'
import { riverChannels, riverQuarter } from './river-channels.ts'
import { MAX_TREE_HEIGHT, scatter, vegetationCode, vegetationInChunk } from './vegetation.ts'

type Rect = [number, number, number, number]
type Sheet = { variations: string[], frames: Record<string, Rect> }
type Projection = { scale: number, left: number, top: number, width: number, height: number }
type Plant = ReturnType<typeof vegetationInChunk>[number]
type Chunk = { canvas: HTMLCanvasElement, signature: number, checked: number, used: number, fire: number[], trees: Plant[] }
type Figure = { key:string, x:number, y:number, width:number, height:number, foot:number }
const TILE = 16, SIDE = 8, LIMIT = 192
let catalog:Promise<Sheet>|undefined
let iconSheet:Promise<HTMLImageElement>|undefined
function loadCatalog() {
  return catalog??=fetch(spriteAsset('atlas.json')).then(async response=>{
    if(!response.ok)throw Error('스프라이트 목록을 열 수 없습니다.')
    return await response.json() as Sheet
  })
}
export function renderIcon(canvas:HTMLCanvasElement,key:string){
  const ctx=canvas.getContext('2d')
  if(!ctx)return
  canvas.dataset.sprite=key
  void loadCatalog().then(async meta=>{
    iconSheet??=new Promise((ok,fail)=>{
      const img=new Image();img.onload=()=>ok(img);img.onerror=fail
      img.src=spriteAsset(meta.variations[0])
    })
    const img=await iconSheet
    if(canvas.dataset.sprite!==key||!meta.frames[key])return
    const [, , width,height]=meta.frames[key]
    canvas.width=width;canvas.height=height;ctx.imageSmoothingEnabled=false
    stamp(ctx,img,meta,key,0,0,width,height)
  }).catch(()=>{ /* 지표와 사건은 바로 옆의 글자로도 식별한다. */ })
}
function stamp(ctx:CanvasRenderingContext2D, sheet:HTMLImageElement, meta:Sheet, key:string, x:number,y:number,w:number,h=w) {
  const frame=meta.frames[key]
  if(frame)ctx.drawImage(sheet,...frame,x,y,w,h)
}
function frameFor(w:World,clock:number,id:number,paused:boolean){
  return paused?(w.tick+id)&1:Math.floor(clock/380+id*.78)&1
}
function activeFlood(w: World) {
  const { event, eventCell, eventUntil } = w.climate
  return event === '홍수' && w.tick < eventUntil && eventCell >= 0 && eventCell < w.land.water.length
}
function neighbors(w:World,i:number){
  const {width,height}=w.settings,y=Math.floor(i/width),x=i%width
  return [Math.max(0,y-1)*width+x,y*width+(x+1)%width,Math.min(height-1,y+1)*width+x,y*width+cycle(x-1,width)]
}
export class Sprites {
  private meta:Sheet|null=null
  private failed=false
  private readonly variants=new Map<number,HTMLImageElement>()
  private readonly chunks=new Map<string,Chunk>()
  private readonly redraw:()=>void
  private checkedWorld:World|null=null
  private channels:Uint16Array=new Uint16Array(0)
  private revision=0
  private draws=0
  private settingsKey=''
  constructor(redraw:()=>void){
    this.redraw=redraw
    void loadCatalog().then(meta=>{
      this.meta=meta
      this.sheet(0);this.redraw()
    }).catch(()=>{this.failed=true})
  }
  get unavailable(){return this.failed}
  private sheet(variant:number){
    if(!this.meta)return null
    let img=this.variants.get(variant)
    if(!img){
      img=new Image();img.onload=this.redraw;img.onerror=()=>{this.failed=true}
      img.src=spriteAsset(this.meta.variations[variant]);this.variants.set(variant,img)
    }
    return img.complete&&img.naturalWidth?img:null
  }
  private hash(w:World,x0:number,y0:number,cw:number,ch:number){
    let hash=2166136261
    const {width}=w.settings, l=w.land
    // 복구 뒤 같은 색으로 돌아온 땅도 포함해 경계의 한 칸 바깥까지 확인한다.
    for(let yy=y0-1;yy<=y0+ch;yy++){
      const y=clamp(yy,0,w.settings.height-1)
      for(let xx=x0-1;xx<=x0+cw;xx++){
        const i=y*width+cycle(xx,width)
        const content=l.biome[i] | (l.water[i]<<4) | (vegetationCode(w,i)<<6) | (Number(l.fire[i]>.02)<<16)
        hash=Math.imul(hash^content,16777619)
      }
    }
    return hash>>>0
  }
  private drawRiver(ctx:CanvasRenderingContext2D,img:HTMLImageElement,links:number,river:boolean,rx:number,ry:number){
    for(let q=0;q<4;q++){
      const mask=riverQuarter(links,q,river)
      if(mask<0)continue
      const x=rx+(q===1||q===2?4:0),y=ry+(q>=2?4:0)
      stamp(ctx,img,this.meta!,'river/'+q+'/'+mask,x,y,12)
    }
  }
  private chunk(w:World,img:HTMLImageElement,variant:number,cx:number,cy:number){
    const x0=cx*SIDE,y0=cy*SIDE,{width,height}=w.settings,cw=Math.min(SIDE,width-x0),ch=Math.min(SIDE,height-y0)
    const key=variant+'/'+cx+'/'+cy
    let cached=this.chunks.get(key)
    if(!cached){
      let canvas: HTMLCanvasElement
      if(this.chunks.size>=LIMIT){
        let oldest='',age=Infinity
        for(const [k,v] of this.chunks)if(v.used<age){age=v.used;oldest=k}
        canvas=this.chunks.get(oldest)!.canvas
        this.chunks.delete(oldest)
      }else canvas=document.createElement('canvas')
      const width=cw*TILE,height=ch*TILE
      if(canvas.width!==width || canvas.height!==height){
        canvas.width=width;canvas.height=height
      }else canvas.getContext('2d')!.clearRect(0,0,width,height)
      cached={canvas,signature:-1,checked:-1,used:this.draws,fire:[],trees:[]};this.chunks.set(key,cached)
    }
    cached.used=this.draws
    if(cached.checked===this.revision)return cached
    cached.checked=this.revision
    const signature=this.hash(w,x0,y0,cw,ch)
    if(signature===cached.signature)return cached
    cached.signature=signature;cached.fire.length=0;cached.trees.length=0
    const ctx=cached.canvas.getContext('2d')!,meta=this.meta!,land=w.land
    ctx.imageSmoothingEnabled=false
    for(let y=0;y<ch;y++)for(let x=0;x<cw;x++){
      const i=(y0+y)*width+x0+x,rx=x*TILE,ry=y*TILE,n=scatter(i),water=land.water[i],biome=land.biome[i]
      const draw=(key:string)=>stamp(ctx,img,meta,key,rx,ry,TILE)
      const links=this.channels[i]
      if(water===1||water===2){
        draw((water===2?'lake/':'ground/0/')+(n&3))
        const depth=clamp(-land.elevation[i]*.65,0,.42)
        if(depth>.02){ctx.fillStyle='rgba(32,73,93,'+depth.toFixed(2)+')';ctx.fillRect(rx,ry,TILE,TILE)}
        if(links)this.drawRiver(ctx,img,links,false,rx,ry)
        continue
      }
      draw('ground/'+biome+'/'+(n&3))
      const adj=neighbors(w,i)
      let sea=0,lake=0,other=biome,border=0
      for(let side=0;side<4;side++){
        const j=adj[side],b=land.biome[j],v=land.water[j]
        if(v===1||v===2)sea|=1<<side
        if(v===2)lake|=1<<side
        if(b!==biome&&!v&&b>other)other=b
      }
      if(other!==biome) {
        for(let d=0;d<4;d++)if(land.biome[adj[d]]===other)border|=1<<d
        if(border)draw('border/'+other+'/'+border)
      }
      if(sea)draw('coast/'+sea)
      if(lake)draw('lake-rim/'+lake)
      if(lake && lake!==sea)for(let q=0;q<4;q++){
        const left=q===0||q===3,top=q<2,horizontal=top?1:4,vertical=left?8:2
        const sides=horizontal|vertical,lakeSides=lake&sides
        if((sea&sides)===sides && (lakeSides===horizontal || lakeSides===vertical))
          stamp(ctx,img,meta,'lake-corner/'+q+'/'+Number(lakeSides===horizontal),rx+(left?0:8),ry+(top?0:8),8)
      }
      const slope=(land.elevation[i]-land.elevation[adj[3]])*.5+(land.elevation[i]-land.elevation[adj[0]])*.5
      const relief=clamp(Math.abs(slope)*1.6,0,.13)
      if(relief>.01){ctx.fillStyle=(slope>0?'rgba(234,212,157,':'rgba(38,51,54,')+relief.toFixed(2)+')';ctx.fillRect(rx,ry,TILE,TILE)}
      if(land.fire[i]>.02)cached.fire.push(i)
      if(water===3 || links)this.drawRiver(ctx,img,links,water===3,rx,ry)
    }
    ctx.fillStyle='rgba(36,51,48,.26)'
    for(const plant of vegetationInChunk(w,x0,y0,cw,ch)){
      if(plant.shade){
        ctx.fillRect(plant.x-1,plant.y-2,plant.shade+3,2)
        ctx.fillRect(plant.x+2,plant.y,plant.shade,1)
        if(plant.x>=0 && plant.x<cw*TILE && plant.y>=0 && plant.y<ch*TILE)cached.trees.push(plant)
        continue
      }
      stamp(ctx,img,meta,plant.key,plant.x-Math.floor(plant.size/2),plant.y-plant.size,plant.size)
    }
    return cached
  }
  /** 축척이 작을 때는 관측 지점 하나에만 빗줄기 기호를 놓는다. */
  drawFlood(ctx: CanvasRenderingContext2D, w: World, p: Projection, cw: number, ch: number, clock: number, still: boolean) {
    if (!activeFlood(w) || !this.meta) return
    const cell = w.climate.eventCell, columns = w.settings.width, size = 48
    const y = Math.round(p.top + (Math.floor(cell / columns) + .5) * p.scale - size / 2)
    if (y + size <= 0 || y >= ch) return
    const variant = clamp(w.climate.season, 0, 3) * 2 + Number(w.climate.night)
    const sheet = this.sheet(variant) ?? this.sheet(0)
    if (!sheet) return
    const frame = still ? 0 : frameFor(w, clock, cell, false)
    const left = p.left + (cell % columns + .5) * p.scale - size / 2
    const first = Math.ceil((-size - left) / p.width)
    ctx.save()
    // 밝은 해안과 어두운 바다에서도 물방울 가장자리 한 픽셀을 읽을 수 있게 한다.
    const pixel = ctx.getTransform().a
    ctx.shadowColor = '#263336'
    ctx.shadowOffsetX = pixel
    ctx.shadowOffsetY = pixel
    for (let x = left + first * p.width; x < cw; x += p.width) {
      stamp(ctx, sheet, this.meta, 'fx/rain/' + frame, Math.round(x), y, size)
    }
    ctx.restore()
  }
  draw(ctx:CanvasRenderingContext2D,w:World,p:Projection,cw:number,ch:number,clock:number,paused:boolean){
    const variant=clamp(w.climate.season,0,3)*2+Number(w.climate.night)
    const sheet=this.sheet(variant)??this.sheet(0),meta=this.meta
    if(!sheet||!meta)return false
    // 기본 팔레트로 잠시 표시한 조각은 선택한 팔레트의 조각과 구분한다.
    const actual=sheet===this.variants.get(variant)?variant:0
    const {width,height}=w.settings,seed=w.settings.seed+'/'+width+'/'+height+'/'+w.settings.seaRatio+'/'+w.settings.baseTemp
    const previous=this.checkedWorld
    const newDrainage=seed!==this.settingsKey || previous?.land.downstream!==w.land.downstream || previous.land.water!==w.land.water
    if(newDrainage)this.channels=riverChannels(width,w.land.water,w.land.downstream)
    if(seed!==this.settingsKey){this.chunks.clear();this.settingsKey=seed}
    else if(newDrainage || previous?.land.elevation!==w.land.elevation){
      // 같은 설정으로 다른 관측 파일을 열면 지형과 바다 깊이도 교체된다.
      for(const chunk of this.chunks.values())chunk.signature=-1
    }
    if(w!==this.checkedWorld){this.revision++;this.checkedWorld=w}
    this.draws++
    const scale=p.scale
    // 화면 아래나 옆 조각에 뿌리를 둔 나무도 수관이 화면에 닿을 수 있다.
    const margin=scale*MAX_TREE_HEIGHT/TILE
    const start=Math.floor((-margin-p.left)/p.width),end=Math.ceil((cw+margin-p.left)/p.width)
    const ymin=Math.max(0,Math.floor((-scale-p.top)/scale/SIDE)),ymax=Math.min(Math.ceil(height/SIDE),Math.ceil((ch+margin-p.top)/scale/SIDE))
    const fx=(key:string,cell:number,size:number,dy=0)=>{
      const x0=p.left+(cell%width+.5)*scale,x=x0+Math.round((cw/2-x0)/p.width)*p.width
      const y=p.top+(Math.floor(cell/width)+.5+dy)*scale
      if(x<-size||x>cw+size||y<-size||y>ch+size)return
      stamp(ctx,sheet,meta,key,Math.round(x-size/2),Math.round(y-size/2),size)
    }
    const fires:number[]=[]
    const figures:Figure[]=[]
    for(let wrap=start;wrap<end;wrap++){
      const left=p.left+wrap*p.width,xmin=Math.max(0,Math.floor((-margin-left)/scale/SIDE)),xmax=Math.min(Math.ceil(width/SIDE),Math.ceil((cw+margin-left)/scale/SIDE))
      for(let cy=ymin;cy<ymax;cy++)for(let cx=xmin;cx<xmax;cx++){
        const tile=this.chunk(w,sheet,actual,cx,cy)
        const px=Math.round(left+cx*SIDE*scale),py=Math.round(p.top+cy*SIDE*scale)
        const ex=Math.round(left+(cx*SIDE+tile.canvas.width/TILE)*scale),ey=Math.round(p.top+(cy*SIDE+tile.canvas.height/TILE)*scale)
        if(ex>0 && px<cw && ey>0 && py<ch)ctx.drawImage(tile.canvas,px,py,ex-px,ey-py)
        for(const tree of tile.trees){
          const frame=meta.frames[tree.key], h=tree.size*scale/TILE, tw=h*frame[2]/frame[3]
          const x=left+(cx*SIDE+tree.x/TILE)*scale-tw/2,foot=p.top+(cy*SIDE+tree.y/TILE)*scale
          if(x+tw>0 && x<cw && foot>0 && foot-h<ch)
            figures.push({key:tree.key,x,y:foot-h,width:tw,height:h,foot})
        }
        fires.push(...tile.fire)
      }
    }
    const addAnimal=(key:string,cell:number,size:number)=>{
      const centerX=p.left+(cell%width+.5)*scale
      const y=p.top+(Math.floor(cell/width)+.5)*scale-size/2
      if(y+size<=0 || y>=ch)return
      for(let wrap=start;wrap<end;wrap++){
        const x=centerX+wrap*p.width-size/2
        if(x+size>0 && x<cw)figures.push({key,x,y,width:size,height:size,foot:y+size*.90})
      }
    }
    for(const s of w.ledger.details){
      if(s.tick===undefined || w.tick-s.tick>8)continue
      const f=frameFor(w,clock,s.cell,paused)
      if(s.kind==='death'&&s.tick===w.tick&&s.species>=0&&w.carcasses[s.cell]>.1)addAnimal('animal/'+s.species+'/dead/r/adult/well/'+f,s.cell,Math.ceil(scale*1.1))
      if(s.kind==='migration')fx('fx/dust/'+f,s.cell,Math.ceil(scale*1.3))
      if(s.kind==='fire'&&s.cause==='번개'&&w.tick===s.tick)fx('fx/lightning/'+f,s.cell,Math.ceil(scale*2),-.5)
    }
    for(const a of w.animals){
      const f=frameFor(w,clock,a.id,paused),pose=a.action==='walk'||a.action==='eat'||a.action==='sleep'?a.action:'idle'
      const key=['animal',a.species,pose,a.facing<0?'l':'r',a.age<FAUNA.mature[a.species]?'young':'adult',a.sick?'sick':'well',f].join('/')
      const side=meta.frames[key]?.[2]??16,size=Math.max(9,Math.round(scale*side/20))
      addAnimal(key,a.cell,size)
    }
    figures.sort((a,b)=>a.foot-b.foot || a.x-b.x)
    for(const figure of figures)
      stamp(ctx,sheet,meta,figure.key,Math.round(figure.x),Math.round(figure.y),Math.round(figure.width),Math.round(figure.height))
    for(const cell of fires){
      const f=frameFor(w,clock,cell,paused)
      fx('fx/smoke/'+f,cell,Math.ceil(scale*1.65),-.5);fx('fx/fire/'+f,cell,Math.ceil(scale*1.65))
    }
    const {event,eventCell}=w.climate
    if(event==='화산'||activeFlood(w)||event==='한파'){
      const effect=event==='화산'?'ash':event==='홍수'?'rain':'snow'
      const ex=eventCell%width,ey=Math.floor(eventCell/width)
      for(let dy=-3;dy<=3;dy++)for(let dx=-3;dx<=3;dx++){
        const cell=clamp(ey+dy,0,height-1)*width+cycle(ex+dx,width)
        if((scatter(cell)%4)===0)fx('fx/'+effect+'/'+frameFor(w,clock,cell,paused),cell,Math.ceil(scale*1.4))
      }
    }
    return true
  }
}
