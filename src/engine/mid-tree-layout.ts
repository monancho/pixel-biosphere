import type {ContinentalAtlas} from '../core/continental.ts'
import {observationWorld} from '../core/field-observation.ts'
import {floraGuilds,potentialFloraAt,type FloraSite} from '../core/potential-flora.ts'
import {DETAIL,regionCell,type regionPatch} from '../core/region.ts'
import {fieldEcotone,mangroveEstablishment} from '../ui/field-ecotone.ts'
import {sharedGroundCover,type GroundCoverSample} from '../ui/field-ground.ts'
import {sharedMire} from '../ui/field-mire.ts'
import {quantizeRelief} from '../ui/region-pixel-art.ts'
import type {FieldBiome,FieldSite} from '../ui/field-types.ts'
import {
  MINI_TREE_GLYPHS,MINI_TREE_PALETTES,PIXEL_DARK,PIXEL_HIGHLIGHT,PIXEL_MID,PIXEL_NONE,PIXEL_SHADOW,PIXEL_TRUNK,
  classifyPlantSprite,type MiniTreeGlyph,type MiniTreePaletteId,type MiniTreeSize,type MiniTreeSpecies,
} from './mini-trees.ts'
import {WORLD_HEIGHT,WORLD_WIDTH} from './grid.ts'

type BankSample=FieldSite['sample']&{baseBankSample?:(x:number,y:number)=>FieldBiome}
type WorldInstance=ReturnType<typeof observationWorld>['normal']
type RegionPatch=ReturnType<typeof regionPatch>

const clamp=(v:number,lo=0,hi=1)=>v<lo?lo:v>hi?hi:v
const modulo=(v:number,p:number)=>((v%p)+p)%p
const GROVE_INFILL=.55

// src/ui/field-plants.ts의 flora 표(교목·관목 층)와 정확히 동일하게 유지한다.
type Layers=readonly [readonly number[],readonly number[]]
const FLORA:Record<string,{slots:Layers;density:readonly [number,number]}>={
  olympic:{slots:[[0],[1]],density:[.84,.89]},
  taiga:{slots:[[0],[1]],density:[.87,.75]},
  danum:{slots:[[0],[2]],density:[.85,.62]},
  patagonia:{slots:[[0],[1]],density:[.78,.78]},
  svalbard:{slots:[[],[0]],density:[0,.36]},
  rainier:{slots:[[],[1,2]],density:[0,.64]},
  bog:{slots:[[],[1]],density:[0,.64]},
  upo:{slots:[[],[0]],density:[0,.62]},
  saltmarsh:{slots:[[],[0]],density:[0,.71]},
  mangrove:{slots:[[0,1,2],[1,2]],density:[.83,.48]},
  foredune:{slots:[[],[2]],density:[0,.35]},
  seagrass:{slots:[[],[]],density:[0,0]},
  kelp:{slots:[[],[]],density:[0,0]},
  mojave:{slots:[[],[0,1,2]],density:[0,.34]},
  satara:{slots:[[0],[]],density:[.36,0]},
  fynbos:{slots:[[],[0,1]],density:[0,.78]},
  meadow:{slots:[[],[1]],density:[0,.37]},
  rocky:{slots:[[],[1]],density:[0,.10]},
  inlandsand:{slots:[[],[]],density:[0,0]},
  lava:{slots:[[],[1]],density:[0,.30]},
  karst:{slots:[[],[]],density:[0,0]},
  saltflat:{slots:[[],[]],density:[0,0]},
  polarbare:{slots:[[],[]],density:[0,0]},
  snow:{slots:[[],[]],density:[0,0]},
  deep:{slots:[[],[]],density:[0,0]},
}

const isForest=(env:string)=>env==='taiga'||env==='olympic'||env==='patagonia'

function random(x:number,y:number,seed:number){
  let bits=Math.imul(x^seed,374761393)+Math.imul(y,668265263)
  bits=Math.imul(bits^(bits>>>13),1274126177)
  return ((bits^(bits>>>16))>>>0)/4294967296
}

function patchNoise(worldWidth:number,seed:number,wrapX:(x:number)=>number,x:number,y:number,spacing:number,salt:number){
  const columns=Math.max(1,Math.round(worldWidth/spacing))
  const gx=wrapX(x)*columns/worldWidth,gy=y/spacing
  const cx=Math.floor(gx),cy=Math.floor(gy)
  const fx=gx-cx,fy=gy-cy,dx=fx*fx*(3-2*fx),dy=fy*fy*(3-2*fy)
  const point=(a:number,b:number)=>random(modulo(a,columns),b,seed^salt)
  const upper=point(cx,cy)*(1-dx)+point(cx+1,cy)*dx
  return upper*(1-dy)+(point(cx,cy+1)*(1-dx)+point(cx+1,cy+1)*dx)*dy
}

function chooseEnvironment(b:FieldBiome,roll:number){
  let sum=0
  for(const value of b.biomeBlend)sum+=Math.max(0,value.weight)
  let t=roll*sum
  for(const value of b.biomeBlend){
    t-=Math.max(0,value.weight)
    if(t<0&&FLORA[value.env])return value.env
  }
  return FLORA[b.env]?b.env:'rainier'
}

function originalFord(env:string,layer:0|1,age:number,pick:number){
  if(!isForest(env))return ''
  const threshold=env==='taiga'?.83:env==='olympic'?.44:.21
  if(pick>=threshold)return ''
  if(layer===0)return age===0?'sapling':age===1?'spruce':''
  return age===0?'brushlet':'brush'
}

function ecotoneFlora(edge:{kind:'alpine'|'tidal';woodland:number},woodyRoll:number,cold:number){
  if(edge.kind==='tidal')return woodyRoll<edge.woodland?'mangrove':'upo'
  return woodyRoll<edge.woodland?(cold<0?'taiga':'patagonia'):'rainier'
}

export type PlacedMidTree={
  readonly worldX:number
  readonly worldY:number
  readonly key:string
  readonly species:MiniTreeSpecies
  readonly palette:MiniTreePaletteId
  readonly layer:0|1
  readonly age:0|1|2
  readonly scale:number
  readonly flip:boolean
  readonly rank:number
  readonly priority:number
  readonly grove:number
}

type WorldMeta={seed:number;worldWidth:number;worldHeight:number;wrapX:(x:number)=>number}

const worldCache=new WeakMap<ContinentalAtlas,WorldInstance>()
export function sharedObservationWorld(atlas:ContinentalAtlas):WorldInstance{
  let w=worldCache.get(atlas)
  if(!w){w=observationWorld(atlas).normal;worldCache.set(atlas,w)}
  return w
}

type Candidate={
  layer:0|1;col:number;j:number;wx:number;wy:number;age:0|1|2;r4:number;r8:number;r47:number;priority:number
  cover:number;grove:number;group:number
}

function makePick(col:number,j:number,seed:number,salt:number){
  return (n:number)=>random(col,j,seed^Math.imul(salt+n,2654435761))
}

function evaluateCandidate(
  c:Candidate,
  meta:WorldMeta,
  baseSample:(x:number,y:number)=>FieldBiome,
  mireAt:ReturnType<typeof sharedMire>,
):PlacedMidTree|undefined{
  const {layer,col,j,wx,wy,age,r4,r8,r47,priority,grove,group}=c
  const salt=layer===0?11:82
  const r=makePick(col,j,meta.seed,salt)
  const b=baseSample(wx,wy)
  const edge=fieldEcotone(meta,b,wx,wy)
  const local=edge&&r(87)<edge.weight?edge:undefined
  const bog=b.depth>.006?{hollow:0,hummock:0}:mireAt(wx,wy,b,false)
  let env=local?ecotoneFlora(local,r(88),b.site.coldC):chooseEnvironment(b,r(3))
  if(!local&&bog.hollow>.4&&env!=='bog'&&env!=='upo'&&r(89)<bog.hollow)env=r(90)<.62?'bog':'upo'
  const rule=FLORA[env]
  const slots=rule.slots[layer]
  const tidalRoot=env==='mangrove'&&b.water==='sea'&&b.tidalBedM!==undefined&&b.tidalLowM!==undefined
  if(!slots.length||(!tidalRoot&&b.depth>(env==='mangrove'?.34:env==='upo'||env==='saltmarsh'?.17:.006)))return
  const openPlain=env==='fynbos'||env==='satara'||env==='meadow'||env==='rainier'
  const cover=layer===0
    ?c.cover
    :openPlain
      ?clamp((grove*.78+group*.22-.18)*1.72,.02,1)
      :clamp((grove*.64+group*.36-.16)*1.55,.04,1)
  const s=b.site
  const timberline=2130+clamp((s.annualC+8)/33)*1450
  let habitat=env==='lava'?clamp(.28+.85*s.coverM):1
  if(env==='mangrove'){
    habitat*=mangroveEstablishment(b)
    if(!habitat)return
  }
  if(b.riverBank){
    const bank=b.riverBank,woody=layer===0
    habitat*=1-(woody?.96:.64)*clamp(Math.max(bank.gravel,bank.cut)*(1-bank.stable))
  }
  if(layer===0){
    if(local?.kind!=='alpine'){
      habitat*=clamp((s.warmC-5.5)/7)*clamp((timberline+180-s.elevationM)/470)*(1-clamp((s.snow-.35)/.50))
    }
    if(env!=='mangrove'){
      const tidalCover=b.biomeBlend.reduce((v,m)=>v+(['saltmarsh','mangrove','seagrass','kelp'].includes(m.env)?m.weight:0),0)
      habitat*=1-clamp(Math.max(s.tide*1.18,tidalCover*2.6))
    }
  }
  if(b.depth>.002&&(env==='upo'||env==='saltmarsh'))return
  habitat*=(1-(layer===0?.9:.7)*bog.hollow)*(1+.5*bog.hummock)
  if(openPlain&&layer===1&&grove>.45)habitat*=1+.32*grove
  if(r4>rule.density[layer]*cover*habitat)return
  const row=slots[Math.floor(r(5)*slots.length)]
  const ford=originalFord(env,layer,age,r(7))
  const set=({meadow:'rainier',rocky:'lava',inlandsand:'foredune'} as Record<string,string>)[env]??env
  const key=ford?'ford/'+ford:env==='danum'&&layer===0?'canopy/'+age:set+'/'+(row*3+age)
  const visual=classifyPlantSprite(key)
  if(!visual)return
  let scale=layer===0?.68+.31*r8:(.54+.31*r8)*(openPlain?.84+.30*grove:1)
  if(local&&layer===0)scale*=.33+.76*local.height
  scale=Math.round(scale*24)/24
  return {
    worldX:wx,worldY:wy,key,species:visual.species,palette:visual.palette,
    layer,age,scale,flip:r(45)<.5,rank:r47,priority,grove,
  }
}

// 근경 식물 배치(src/ui/field-plants.ts)의 교목(layer 0)·관목(layer 1) 좌표를
// 세계 정렬 중첩 격자(L4=96px, L3=48px, L2=24px)로 병합해 단계 사이에 위치가 흔들리지 않게 뽑는다.
export function collectMidTrees(
  sample:BankSample,
  seed:number,
  left:number,
  top:number,
  width:number,
  height:number,
  level:2|3|4,
  options?:{includeShrubs?:boolean;waterSkip?:(wx:number,wy:number)=>boolean},
):PlacedMidTree[]{
  const worldWidth=WORLD_WIDTH,worldHeight=WORLD_HEIGHT
  const wrapX=(x:number)=>modulo(x,worldWidth)
  const meta:WorldMeta={seed,worldWidth,worldHeight,wrapX}
  const baseSample=sample.baseBankSample??sample
  const coverAt=sharedGroundCover(worldWidth,seed)
  const mireAt=sharedMire(worldWidth,seed)
  const mc:GroundCoverSample={grove:0,glade:1,trail:0,mosaic:0,mosaicKind:0}

  // 중첩 병합 격자 크기: L4=96, L3=48, L2=24 세계 픽셀(정확히 2배 관계로 대표 나무가 상위→하위 단계에서 보존됨).
  const cellSize=level===4?96:level===3?48:24
  // 타일 경계 밖 아래·옆 뿌리의 수관이 타일 안으로 들어오므로 넉넉한 여백을 포함한다.
  const marginLeft=cellSize*2,marginRight=cellSize*2
  const marginTop=cellSize,marginBottom=Math.max(160,cellSize*2)
  const minX=left-marginLeft,maxX=left+width+marginRight
  const minY=Math.max(0,top-marginTop),maxY=Math.min(worldHeight-1,top+height+marginBottom)

  const includeShrubs=options?.includeShrubs??(level<=3)
  const layers:readonly (0|1)[]=includeShrubs?[0,1]:[0]
  const waterSkip=options?.waterSkip

  // 셀별 후보 버킷: 먼저 순수 해시 기반 우선순위로 정렬해 상위 후보가 성립하면 나머지는 world.sample을 생략한다.
  const cx0=Math.floor(minX/cellSize)-1,cx1=Math.floor(maxX/cellSize)+1
  const cy0=Math.max(0,Math.floor(minY/cellSize)-1)
  const cy1=Math.min(Math.floor((worldHeight-1)/cellSize),Math.floor(maxY/cellSize)+1)
  const gridCols=cx1-cx0+1,gridRows=cy1-cy0+1
  const cellBuckets=Array.from<Candidate[]|undefined>({length:gridCols*gridRows})

  for(const layer of layers){
    const spacing=layer===0?41:26,salt=layer===0?11:82
    const cols=Math.max(1,Math.round(worldWidth/spacing)),pitch=worldWidth/cols
    const j0=Math.max(0,Math.floor((cy0*cellSize)/spacing))
    const j1=Math.min(Math.ceil(worldHeight/spacing)-1,Math.floor(((cy1+1)*cellSize)/spacing))
    const i0=Math.floor((cx0*cellSize)/pitch)
    const i1=Math.floor(((cx1+1)*cellSize)/pitch)
    for(let j=j0;j<=j1;j++){
      for(let i=i0;i<=i1;i++){
        const col=modulo(i,cols)
        const r=makePick(col,j,seed,salt)
        const px=Math.floor((i+.055+.89*r(1))*pitch)
        const py=Math.floor((j+.055+.89*r(2))*spacing)
        if(py<0||py>=worldHeight)continue
        const cx=Math.floor(px/cellSize)-cx0,cy=Math.floor(py/cellSize)-cy0
        if(cx<0||cx>=gridCols||cy<0||cy>=gridRows)continue
        const wx=wrapX(px)
        if(waterSkip&&waterSkip(wx,py))continue
        const r4=r(4)
        const group=patchNoise(worldWidth,seed,wrapX,wx,py,36,75)
        coverAt(wx,py,mc)
        let cover=0
        if(layer===0){
          const stand=clamp((patchNoise(worldWidth,seed,wrapX,wx,py,91,51)*.58+group*.42-.18)*1.58,.03,1)
          cover=Math.max(stand,GROVE_INFILL*clamp((mc.grove*.74+group*.26-.14)*1.48,.02,1))
          // 최대 density(0.87) * 최대 hummock(1.5) = 1.305 초과 시 생성 불가 → 조기 탈락
          if(r4>1.306*cover)continue
        }else{
          // 관목 최대 가능 밀도: density 0.89 * cover(1) * hummock(1.5) * openPlain(1.32) — 보수적 조기 필터
          const maxCover=clamp((mc.grove*.78+group*.22-.16)*1.72,.04,1)
          if(r4>1.76*maxCover)continue
        }
        const ageRoll=r(6),age=(ageRoll<.25?0:ageRoll<(layer===0?.91:.80)?1:2) as 0|1|2
        const r8=r(8),r47=r(47)
        const priority=(layer===0?4:0)+(age>=1?2:0)+r8+r47*1e-4
        const idx=cy*gridCols+cx
        let list=cellBuckets[idx]
        if(!list){list=[];cellBuckets[idx]=list}
        list.push({layer,col,j,wx,wy:py,age,r4,r8,r47,priority,cover,grove:mc.grove,group})
      }
    }
  }

  // fieldWorld의 12×12 DETAIL(192×192 세계 픽셀) 청크 캐시에 맞춘 블록 순서로 순회해 캐시 미스를 최소화한다.
  const winners=Array.from<PlacedMidTree|undefined>({length:gridCols*gridRows})
  const blockCells=Math.max(1,Math.round(192/cellSize))
  for(let by=0;by<gridRows;by+=blockCells){
    const byEnd=Math.min(gridRows,by+blockCells)
    for(let bx=0;bx<gridCols;bx+=blockCells){
      const bxEnd=Math.min(gridCols,bx+blockCells)
      for(let cy=by;cy<byEnd;cy++){
        for(let cx=bx;cx<bxEnd;cx++){
          const idx=cy*gridCols+cx
          const list=cellBuckets[idx]
          if(!list)continue
          if(list.length>1)list.sort((a,b)=>b.priority-a.priority)
          for(let k=0;k<list.length;k++){
            const tree=evaluateCandidate(list[k],meta,baseSample,mireAt)
            if(tree){winners[idx]=tree;break}
          }
        }
      }
    }
  }

  // 셀 경계 양옆에 바짝 붙은 겹침 억제(이웃 8셀에 더 높은 우선순위 나무가 아주 가까이 있으면 숨김).
  const minDist=cellSize*(level===4?.48:level===3?.44:.38)
  const minDistSq=minDist*minDist
  const result:PlacedMidTree[]=[]
  for(let cy=1;cy<gridRows-1;cy++){
    for(let cx=1;cx<gridCols-1;cx++){
      const t=winners[cy*gridCols+cx]
      if(!t)continue
      // 타일 실제 그리기 범위(수관 여백 포함) 밖이면 제외
      const dxWorld=t.worldX-wrapX(left)
      const relX=dxWorld<-worldWidth/2?dxWorld+worldWidth:dxWorld>worldWidth/2?dxWorld-worldWidth:dxWorld
      if(relX<-84||relX>width+84||t.worldY<top-40||t.worldY>top+height+156)continue
      let suppressed=false
      for(let ny=-1;ny<=1&&!suppressed;ny++){
        for(let nx=-1;nx<=1;nx++){
          if(nx===0&&ny===0)continue
          const o=winners[(cy+ny)*gridCols+(cx+nx)]
          if(!o||o.priority<=t.priority)continue
          let ddx=o.worldX-t.worldX
          if(ddx>worldWidth/2)ddx-=worldWidth
          else if(ddx<-worldWidth/2)ddx+=worldWidth
          const ddy=o.worldY-t.worldY
          // 큰 교목 바로 아래의 관목은 L3/L2에서 가려지므로 억제한다.
          const limitSq=t.layer===1&&o.layer===0?(cellSize*.72)**2:minDistSq
          if(ddx*ddx+ddy*ddy<limitSq){suppressed=true;break}
        }
      }
      if(!suppressed)result.push(t)
    }
  }

  // 남쪽(y 큰 쪽)이 앞을 덮는 y-정렬(같은 줄은 세계 X·rank 순).
  result.sort((a,b)=>a.worldY-b.worldY||a.worldX-b.worldX||a.rank-b.rank)
  return result
}

export function chooseMiniTreeGlyph(tree:PlacedMidTree,level:2|3|4):MiniTreeGlyph{
  const size:MiniTreeSize=level===4?'S':level===3?'M':'L'
  // 어린 활엽수·사바나·맹그로브·작은 관목(age=0)이나 수목한계선 왜성목(scale<0.52)은 한 단계 작은 크기를 써서 실제 비율을 맞춘다.
  const shrink=(tree.age===0&&tree.species!=='sapling')||tree.scale<.52
  if(shrink){
    const smaller:MiniTreeSize=size==='L'?'M':'S'
    return MINI_TREE_GLYPHS[tree.species][smaller]
  }
  return MINI_TREE_GLYPHS[tree.species][size]
}

function polarRamp(value:number,full:number,zero:number){
  const t=clamp((value-zero)/(full-zero))
  return t*t*(3-2*t)
}

function climateMix(site:FloraSite,scores:ArrayLike<number>,latitude:number){
  const {warmC,coldC,elevationM,depthM,exposure,snow,domain}=site
  const rock=site.carbonate>.52?'karst':site.lava>.32?'lava':'rocky'
  const open=elevationM>1500&&warmC<15?'rainier':warmC>13&&coldC>1&&site.moisture<.5?'fynbos':'meadow'
  const polarShare=domain===0?polarRamp(Math.abs(latitude),75,72)*polarRamp(site.annualC,-5,-2)*polarRamp(warmC,4,6)*
    polarRamp(exposure,.68,.78)*polarRamp(scores[22]/Math.max(.42,2*scores[11],2*scores[12]),1,.7):0
  const coldBare=warmC<0?'svalbard':exposure>.5?rock:'mojave'
  const bare=domain===2?(depthM>35?'deep':'seagrass'):domain===1?'upo':snow>.58?'snow':coldBare
  const polarSplit=domain===0&&snow<=.58?polarShare:0
  const envs=['danum',elevationM>1050?'patagonia':'olympic','taiga','satara',open,'mojave','inlandsand',
    warmC<8?'svalbard':'mojave',rock,'karst','lava','svalbard','rainier','upo',
    coldC<-12?'taiga':warmC>27?'danum':'olympic','saltmarsh','foredune','mangrove','upo','seagrass','kelp','bog',
    bare,'saltflat']
  const totals=new Map<string,number>()
  for(let k=0;k<floraGuilds.length;k++)if(scores[k]>.018){
    const value=scores[k]**2.5
    const share=k===7?polarShare:k===22?polarSplit:0
    if(share>0)totals.set('polarbare',(totals.get('polarbare')??0)+value*share)
    if(share<1)totals.set(envs[k],(totals.get(envs[k])??0)+value*(1-share))
  }
  const chosen=[...totals].sort((a,b)=>b[1]-a[1]).slice(0,4),total=chosen.reduce((v,p)=>v+p[1],0)
  return total?chosen.map(([env,w])=>({env,weight:w/total})):[{env:polarSplit>=.5?'polarbare':bare,weight:1}]
}

// 이미 구운 지역 patch(DETAIL 배수 격자)의 내륙 마른 노드를 직접 재사용해 fieldWorld의 소형 regionPatch 재계산을 피한다.
// 하천 단면(owner>=0)·수역·해안·타일 외곽만 정확히 fieldWorld로 위임하므로 근경 식물 배치와 100% 일치한다.
function makeFastPatchSample(atlas:ContinentalAtlas,patch:RegionPatch,fallbackSample:(x:number,y:number)=>FieldBiome):BankSample{
  const {left,top,width,density}=patch.grid
  const rows=patch.waterKind.length/width
  const ratio=density/DETAIL
  const nodeCache=new Map<number,{site:FloraSite;biomeBlend:{env:string;weight:number}[]}>()
  const nodeWidth=atlas.width*DETAIL,nodeHeight=atlas.height*DETAIL
  const worldWidth=WORLD_WIDTH,worldHeight=WORLD_HEIGHT
  const tau=2*Math.PI,phase=(atlas.detailSeed%104729)*.0057
  const fx=(k:number)=>Math.round(worldWidth*k/tau)*tau/worldWidth
  const bend=[.024,.057,.015,.073].map(fx)
  const wrapX=(x:number)=>modulo(x,worldWidth)
  const zeroRgb:[number,number,number]=[0,0,0]

  function patchNode(ix:number,iy:number){
    const lx=ix*ratio-left,ly=iy*ratio-top
    if(lx<0||lx>=width||ly<0||ly>=rows)return undefined
    const idx=ly*width+lx
    if(patch.waterKind[idx]!==0||patch.owner[idx]>=0||patch.shoreLevel[idx]<=3)return undefined
    let cached=nodeCache.get(idx)
    if(cached)return cached
    const cell=regionCell(atlas,ix/DETAIL,iy/DETAIL)
    const detail=potentialFloraAt(atlas,cell,{patch,index:idx})
    const biomeBlend=climateMix(detail.site,detail.scores,90-180*(iy+.5)/nodeHeight)
    cached={site:detail.site,biomeBlend}
    nodeCache.set(idx,cached)
    return cached
  }

  const fast=(rawX:number,rawY:number):FieldBiome=>{
    const gx=wrapX(Math.floor(rawX)),gy=clamp(Math.floor(rawY),0,worldHeight-1)
    const x=wrapX(gx+4.5*Math.sin(gy*.026+gx*bend[2]+phase)+1.65*Math.sin(gy*.067-gx*bend[1]))
    const y=clamp(gy+5.8*Math.sin(gx*bend[0]+gy*.013+phase)+2.25*Math.sin(gx*bend[3]-gy*.037),0,worldHeight-1)
    const cx=Math.floor(x/4)*4+2,cy=Math.floor(y/4)*4+2
    const u=cx/16-.5,v=cy/16-.5
    const ix=Math.floor(u),iy=Math.floor(v),fx0=u-ix,fy0=v-iy
    if(ix<0||ix+1>=nodeWidth||iy<0||iy+1>=nodeHeight)return fallbackSample(rawX,rawY)
    const n0=patchNode(ix,iy)
    if(!n0)return fallbackSample(rawX,rawY)
    const n1=patchNode(ix+1,iy)
    if(!n1)return fallbackSample(rawX,rawY)
    const n2=patchNode(ix,iy+1)
    if(!n2)return fallbackSample(rawX,rawY)
    const n3=patchNode(ix+1,iy+1)
    if(!n3)return fallbackSample(rawX,rawY)
    const p=(1-fx0)*(1-fy0),q=fx0*(1-fy0),r=(1-fx0)*fy0,s=fx0*fy0
    const w=[p,q,r,s],near=[n0,n1,n2,n3]
    const best=w.indexOf(Math.max(p,q,r,s))
    const a=n0.site,b=n1.site,c=n2.site,d=n3.site,pivot=near[best].site
    const sum=(A:number,B:number,C:number,D:number)=>A*p+B*q+C*r+D*s
    const site:FloraSite={
      domain:0,rockName:pivot.rockName,
      elevationM:sum(a.elevationM,b.elevationM,c.elevationM,d.elevationM),
      annualC:sum(a.annualC,b.annualC,c.annualC,d.annualC),
      warmC:sum(a.warmC,b.warmC,c.warmC,d.warmC),
      coldC:sum(a.coldC,b.coldC,c.coldC,d.coldC),
      rain:sum(a.rain,b.rain,c.rain,d.rain),
      moisture:sum(a.moisture,b.moisture,c.moisture,d.moisture),
      exposure:sum(a.exposure,b.exposure,c.exposure,d.exposure),
      coverM:sum(a.coverM,b.coverM,c.coverM,d.coverM),
      fresh:sum(a.fresh,b.fresh,c.fresh,d.fresh),
      coast:sum(a.coast,b.coast,c.coast,d.coast),
      drainage:sum(a.drainage,b.drainage,c.drainage,d.drainage),
      depthM:0,
      aspectWarmth:sum(a.aspectWarmth,b.aspectWarmth,c.aspectWarmth,d.aspectWarmth),
      sand:sum(a.sand,b.sand,c.sand,d.sand),
      gravel:sum(a.gravel,b.gravel,c.gravel,d.gravel),
      tide:sum(a.tide,b.tide,c.tide,d.tide),
      snow:sum(a.snow,b.snow,c.snow,d.snow),
      slope:sum(a.slope,b.slope,c.slope,d.slope),
      wind:sum(a.wind,b.wind,c.wind,d.wind),
      fracture:sum(a.fracture,b.fracture,c.fracture,d.fracture),
      carbonate:sum(a.carbonate,b.carbonate,c.carbonate,d.carbonate),
      lava:sum(a.lava,b.lava,c.lava,d.lava),
      glacial:sum(a.glacial,b.glacial,c.glacial,d.glacial),
      rockBed:sum(a.rockBed,b.rockBed,c.rockBed,d.rockBed),
      ponding:sum(a.ponding,b.ponding,c.ponding,d.ponding),
      salineBasin:sum(a.salineBasin,b.salineBasin,c.salineBasin,d.salineBasin),
    }
    const all=new Map<string,number>()
    for(let k=0;k<4;k++)for(const m of near[k].biomeBlend){
      all.set(m.env,(all.get(m.env)??0)+w[k]*m.weight)
    }
    const biomeBlend=[...all].filter(([,v])=>v>.00001).sort((u0,v0)=>v0[1]-u0[1]).map(([env,weight])=>({env,weight}))
    return {site,biomeBlend,groundColor:zeroRgb,env:biomeBlend[0].env,water:'dry',depth:0,flowX:0,flowY:0,elevation:0}
  }
  return Object.assign(fast,{baseBankSample:fast})
}

// 지역 타일(L4·L3·L2 지역 대체본)에 작은 나무를 찍는다.
// L4는 숲 덩어리 속에서 작은 나무가 은은히 드러나게 74–86% 혼합, L3·L2는 또렷한 100% 픽셀 아트로 찍는다.
export function stampRegionMiniTrees(
  atlas:ContinentalAtlas,
  patch:RegionPatch,
  level:2|3|4,
  tileX:number,
  tileY:number,
  width:number,
  height:number,
){
  // 바다·호수만 있는 조각은 0ms로 즉시 건너뛴다.
  let hasLand=false
  const wk=patch.waterKind
  for(let i=0;i<wk.length;i++){
    if(wk[i]===0){hasLand=true;break}
  }
  if(!hasLand)return 0

  const step=1<<level // 세계 픽셀 / 타일 픽셀 (L4=16, L3=8, L2=4)
  const left=tileX*256*step,top=tileY*256*step
  const spanW=width*step,spanH=height*step
  const world=sharedObservationWorld(atlas)
  const baseSample=(world.sample as BankSample).baseBankSample??world.sample
  const fastSample=makeFastPatchSample(atlas,patch,baseSample)
  const worldWidth=WORLD_WIDTH
  const wrapX=(x:number)=>modulo(x,worldWidth)
  const seed=atlas.detailSeed

  // 물 한가운데는 빠르게 건너뛴다(해안 맹그로브 대역 제외).
  const waterSkip=(wx:number,wy:number)=>{
    let dx=wx-wrapX(left)
    if(dx>worldWidth/2)dx-=worldWidth
    else if(dx<-worldWidth/2)dx+=worldWidth
    const px=Math.floor(dx/step),py=Math.floor((wy-top)/step)
    if(px<0||px>=width||py<0||py>=height)return false
    const idx=py*width+px
    if(wk[idx]===0)return false
    // 얕은 해안·하구(shoreLevel > -1.5)는 맹그로브 정착 가능성이 있으므로 건너뛰지 않는다.
    if(wk[idx]===1&&patch.shoreLevel[idx]>-1.5)return false
    return true
  }

  const trees=collectMidTrees(fastSample,seed,left,top,spanW,spanH,level,{
    includeShrubs:level<=3,
    waterSkip,
  })
  if(!trees.length)return 0

  const rgba=patch.rgba
  const density=patch.grid.density
  const patchLeft=patch.grid.left,patchTop=patch.grid.top
  const baseOpacity=level===4?.78:1.0

  for(const tree of trees){
    const glyph=chooseMiniTreeGlyph(tree,level)
    const pal=MINI_TREE_PALETTES[tree.palette]
    let dx=tree.worldX-wrapX(left)
    if(dx>worldWidth/2)dx-=worldWidth
    else if(dx<-worldWidth/2)dx+=worldWidth
    const rootX=Math.floor(dx/step)
    const rootY=Math.floor((tree.worldY-top)/step)
    const flipShape=tree.flip&&(tree.species==='coniferCluster'||tree.species==='canopy'||tree.species==='acacia')

    // 뿌리 위치의 지형 음영(능선·골)을 일부(45%) 반영해 숲 위에서도 산지 기복이 살아 있게 유지한다.
    let reliefShift=0
    if(rootX>=0&&rootX<width&&rootY>=0&&rootY<height){
      const ri=rootY*width+rootX
      const rawRelief=-(patch.normalEast[ri]*.65-patch.normalNorth[ri])*75
      reliefShift=quantizeRelief(rawRelief,patchLeft+rootX,patchTop+rootY)*.42
    }
    // L4에서는 짙은 숲 덩어리 안쪽은 72%로 부드럽게, 숲 가장자리·사바나는 88%로 또렷하게 드러낸다.
    const alpha=level===4?(tree.grove>.55?.74:.86):baseOpacity

    const {width:gw,height:gh,ax,ay,pixels}=glyph
    const startX=rootX-(flipShape?gw-1-ax:ax)
    const startY=rootY-ay

    for(let gy=0;gy<gh;gy++){
      const dy=startY+gy
      if(dy<0||dy>=height)continue
      for(let gx=0;gx<gw;gx++){
        const dxPx=startX+gx
        if(dxPx<0||dxPx>=width)continue
        const sx=flipShape?gw-1-gx:gx
        const code=pixels[gy*gw+sx]
        if(code===PIXEL_NONE)continue
        const pi=dy*width+dxPx
        const o=pi*4
        if(code===PIXEL_SHADOW){
          // 수면 위에는 접지 그림자를 찍지 않는다.
          if(wk[pi]!==0)continue
          const dim=level===4?.82:.75
          rgba[o]=Math.round(rgba[o]*(dim-.02))
          rgba[o+1]=Math.round(rgba[o+1]*dim)
          rgba[o+2]=Math.round(rgba[o+2]*(dim+.03))
          continue
        }
        const rgb=code===PIXEL_HIGHLIGHT?pal.h:code===PIXEL_MID?pal.m:code===PIXEL_DARK?pal.d:pal.t
        const tr=clamp(rgb[0]+reliefShift,0,255)
        const tg=clamp(rgb[1]+reliefShift,0,255)
        const tb=clamp(rgb[2]+reliefShift*.85,0,255)
        if(alpha>=.999){
          rgba[o]=Math.round(tr);rgba[o+1]=Math.round(tg);rgba[o+2]=Math.round(tb);rgba[o+3]=255
        }else{
          rgba[o]=Math.round(rgba[o]+(tr-rgba[o])*alpha)
          rgba[o+1]=Math.round(rgba[o+1]+(tg-rgba[o+1])*alpha)
          rgba[o+2]=Math.round(rgba[o+2]+(tb-rgba[o+2])*alpha)
          rgba[o+3]=255
        }
      }
    }
  }
  void density
  return trees.length
}

// L2 근경 축소본(64×64, 4세계픽셀/도트)에 작은 나무(L 크기)와 보조 마스크(수관·접지 그늘)를 직접 찍는다.
export function stampFieldL2MiniTrees(
  site:FieldSite,
  left:number,
  top:number,
  colorData:Uint8ClampedArray,
  auxData:Uint8Array,
  side:number,
){
  const step=4 // L2: 4 world px / mip px (256 / 64 = 4)
  const worldWidth=WORLD_WIDTH
  const wrapX=(x:number)=>modulo(x,worldWidth)
  const trees=collectMidTrees(site.sample as BankSample,site.seed,left,top,side*step,side*step,2,{
    includeShrubs:true,
  })
  // mipColor가 정오 기준으로 ~0.92배 조명을 곱하므로 알베도를 소폭 올려 L3·L1 밝기와 맞춘다.
  const albedoBoost=1.08

  for(const tree of trees){
    const glyph=chooseMiniTreeGlyph(tree,2)
    const pal=MINI_TREE_PALETTES[tree.palette]
    let dx=tree.worldX-wrapX(left)
    if(dx>worldWidth/2)dx-=worldWidth
    else if(dx<-worldWidth/2)dx+=worldWidth
    const rootX=Math.floor(dx/step)
    const rootY=Math.floor((tree.worldY-top)/step)
    const flipShape=tree.flip&&(tree.species==='coniferCluster'||tree.species==='canopy'||tree.species==='acacia')
    const {width:gw,height:gh,ax,ay,pixels}=glyph
    const startX=rootX-(flipShape?gw-1-ax:ax)
    const startY=rootY-ay

    for(let gy=0;gy<gh;gy++){
      const dy=startY+gy
      if(dy<0||dy>=side)continue
      for(let gx=0;gx<gw;gx++){
        const dxPx=startX+gx
        if(dxPx<0||dxPx>=side)continue
        const sx=flipShape?gw-1-gx:gx
        const code=pixels[gy*gw+sx]
        if(code===PIXEL_NONE)continue
        const o=(dy*side+dxPx)*4
        if(code===PIXEL_SHADOW){
          // 수면(aux.r > 0)에는 접지 그림자를 찍지 않고, 육지에는 완만한 접지 차폐(aux.g)만 보탠다.
          if(auxData[o]>0)continue
          auxData[o+1]=Math.min(255,Math.max(auxData[o+1],Math.round(auxData[o+1]*.6+85)))
          colorData[o]=Math.round(colorData[o]*.88)
          colorData[o+1]=Math.round(colorData[o+1]*.88)
          colorData[o+2]=Math.round(colorData[o+2]*.90)
          continue
        }
        const rgb=code===PIXEL_HIGHLIGHT?pal.h:code===PIXEL_MID?pal.m:code===PIXEL_DARK?pal.d:pal.t
        colorData[o]=Math.min(255,Math.round(rgb[0]*albedoBoost))
        colorData[o+1]=Math.min(255,Math.round(rgb[1]*albedoBoost))
        colorData[o+2]=Math.min(255,Math.round(rgb[2]*albedoBoost))
        colorData[o+3]=255
        // 나무 수관 픽셀은 수면이 아닌 수목 마스크로 덮어 mipColor가 foliageLit·동적 그림자를 정확히 먹게 한다.
        auxData[o]=0
        auxData[o+1]=code===PIXEL_DARK||code===PIXEL_TRUNK?118:code===PIXEL_MID?72:36
        auxData[o+2]=255
      }
    }
  }
  return trees.length
}
