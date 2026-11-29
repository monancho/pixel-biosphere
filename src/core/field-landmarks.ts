import type {ContinentalAtlas} from './continental.ts'
import {FIELD_CELL, FIELD_STEP, fieldWorld} from './field-world.ts'
import {floraGuilds, floraScores, potentialFlora, potentialFloraAt, type FloraSite} from './potential-flora.ts'
import {regionPatch} from './region.ts'
import {gridNeighbors, mod} from './sphere.ts'

type Point={x:number;y:number}
type Candidate=Point & {score:number}
const unit=(v:number)=>Math.min(1,Math.max(0,v))
const tidal=(g:number)=>g===15||g===17
const aquatic=(g:number)=>g>=18&&g<=20
const marine=(g:number)=>g===19||g===20
const envs=[
 ['danum'],['olympic','patagonia'],['taiga'],['satara'],['meadow','rainier','fynbos'],['mojave'],['inlandsand'],
 ['mojave','svalbard'],['rocky','karst','lava'],['karst'],['lava'],['svalbard'],['rainier'],['upo'],['olympic','taiga','danum'],
 ['saltmarsh'],['foredune'],['mangrove'],['upo'],['seagrass'],['kelp'],['bog'],['snow','rocky','lava','svalbard'],['saltflat'],
]
const waterShare:Record<number,number>={13:.20,14:.21,15:.27,16:.17,17:.35,18:.70,19:.86,20:.78,21:.09}

function fitness(s:FloraSite,scores:ArrayLike<number>,guild:number) {
 const domain=marine(guild)?2:guild===18?1:0
 if(s.domain!==domain)return 0
 const v=scores[guild]
 let peak=0
 for(let k=0;k<scores.length;k++)peak=Math.max(peak,scores[k])
 return v*(.52+.48*v/Math.max(.01,peak))
}

function index(a:ContinentalAtlas){
 const map=potentialFlora(a), lists=Array.from({length:floraGuilds.length},()=>[] as {id:number;score:number}[])
 const shores:{id:number;score:number;wet:number;rock:number;sand:number}[]=[]
 for(let id=0;id<a.water.length;id++){
   const {site,scores}=potentialFloraAt(a,id)
   for(let g=0;g<lists.length;g++)if(scores[g]>.055){
     const value=fitness(site,scores,g)
     if(value>0)lists[g].push({id,score:value})
   }
   if(a.marine[id])continue
   let coastal=false
   gridNeighbors(id,a.width,a.height,n=>{if(a.marine[n])coastal=true},true)
   if(coastal)shores.push({id,score:unit((site.coldC-4)/15)*(.48+.52*site.moisture),
     wet:site.moisture,rock:site.rockBed,sand:site.sand})
 }
 const separated=(items:{id:number;score:number}[],limit:number)=>{
   const ids:number[]=[]
   for(const {id} of items.sort((u,v)=>v.score-u.score||u.id-v.id)){
     const x=id%a.width,y=Math.floor(id/a.width)
     if(ids.some(j=>{const dx=Math.abs(x-j%a.width);return Math.min(dx,a.width-dx)<3&&Math.abs(y-Math.floor(j/a.width))<3}))continue
     ids.push(id);if(ids.length===limit)break
   }
   return ids
 }
 const options=lists.map((list,g)=>{
   const ids=separated(list,g===16||g===23?12:tidal(g)||marine(g)?7:4)
   const best=map.bestSites[g]
   if(best>=0){
     const at=ids.indexOf(best);if(at>=0)ids.splice(at,1)
     ids.unshift(best)
   }
   if(tidal(g)||marine(g)||g===16){
     const coast=shores.map(p=>({id:p.id,score:g===17?p.score:g===15?p.wet*(1-.48*p.score)*(1-.5*p.sand):
       g===20?p.rock:g===16?p.sand:p.sand*(1-p.rock)}))
     for(const id of separated(coast,12))if(!ids.includes(id))ids.push(id)
   }
   return ids
 })
 return {options,world:fieldWorld(a),resolved:new Map<number,Point>()}
}
const cache=new WeakMap<ContinentalAtlas,ReturnType<typeof index>>()

function nearBest(a:ContinentalAtlas,guild:number,ids:number[]){
 const shoreline=tidal(guild)||marine(guild)||guild===16
 const fine=shoreline||guild===23
 const candidates:Candidate[]=[],resolution=fine?16:12,half=resolution+1,size=half*2+1,stride=fine?1:2
 for(const id of ids){
   const x0=(id%a.width+.5)*resolution-half,y0=(Math.floor(id/a.width)+.5)*resolution-half
   const patch=regionPatch(a,x0,y0,size,size,false,resolution,true)
   const sites:Candidate[]=[]
   for(let yy=2;yy<size-2;yy+=stride)for(let xx=2;xx<size-2;xx+=stride){
     const i=yy*size+xx,gx=x0+xx+.5,gy=y0+yy+.5
     if(gy<0||gy>=a.height*resolution)continue
     const {site,scores}=potentialFloraAt(a,id,{patch,index:i})
     let score=fitness(site,scores,guild)
     if(score<=0)continue
     if(shoreline){
       let sea=0
       for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++)if(patch.waterKind[(yy+dy)*size+xx+dx]===1)sea++
       const border=sea>0&&sea<25
       if(marine(guild))score*=.15+.85*unit((13-site.depthM)/7)
       score+=border?Math.min(.3,score+.03):0
     }
     sites.push({x:Math.round(gx*FIELD_CELL/resolution),y:Math.round(gy*FIELD_CELL/resolution),score})
   }
   let retained=0
   for(const p of sites.sort((u,v)=>v.score-u.score)){
     if(candidates.some(q=>Math.abs(p.x-q.x)+Math.abs(p.y-q.y)<205))continue
     candidates.push(p)
     if(++retained>=3)break
   }
 }
 return candidates.sort((u,v)=>v.score-u.score)
}

// 큰 격자로 찾은 후보를 실제 표시 크기에서 다시 확인한다. 물/숲의 평균이 특정 군락을 가리는 경우도 판정한다.
export function fieldLandmark(a:ContinentalAtlas,guild:number):Point{
 if(!Number.isInteger(guild)||guild<0||guild>=floraGuilds.length)throw new RangeError('식물군 번호가 범위를 벗어났습니다.')
 let data=cache.get(a)
 if(!data){data=index(a);cache.set(a,data)}
 const memo=data.resolved.get(guild);if(memo)return memo
 const {world}=data,ids=data.options[guild], cell=ids[0]??0
 const center={x:(cell%a.width+.5)*FIELD_CELL,y:(Math.floor(cell/a.width)+.5)*FIELD_CELL}
 const candidates=nearBest(a,guild,ids)
 let best={...center,score:-Infinity}
 const scores=new Float32Array(floraGuilds.length)
 function view(p:Point){
   let sum=0,wet=0,habitat=0,canopy=0,actualCenter=0,centerDominance=1
   const dense=tidal(guild)||marine(guild),cols=dense?5:2,rows=dense?3:2,points=(2*cols+1)*(2*rows+1)
   for(let dy=-rows;dy<=rows;dy++)for(let dx=-cols;dx<=cols;dx++){
     const x=p.x+dx*(dense?28:FIELD_STEP*4),y=p.y+dy*(dense?31:FIELD_STEP*3)
     const b=world.sample(x,y),s=b.site,v=fitness(s,floraScores(s,scores),guild)
     const substrate=guild===20?s.rockBed:guild===19?1-.6*s.rockBed:1
     const visible=aquatic(guild)?.35+.65*unit((.80-b.depth)/.30):1
     const suitability=v*substrate*visible
     let painted=0
     for(const e of b.biomeBlend){
       if(envs[guild].includes(e.env))painted+=e.weight
       if(['olympic','taiga','danum','patagonia'].includes(e.env))canopy+=e.weight
     }
     const growable=aquatic(guild)?b.depth>.018&&b.depth<.69:tidal(guild)?b.depth<.16:b.depth<.006
     const wt=(dx===0&&dy===0)?1.4:1
     sum+=wt*suitability*(.44+.56*painted)
     habitat+=growable?wt*painted:0
     wet+=Number(b.depth>.01)
     if(!dx&&!dy){
       actualCenter=suitability*(.42+.58*painted)
       if(guild===16||guild===23)centerDominance=.64+.36*Math.min(1,painted/Math.max(.01,b.biomeBlend[0].weight))
     }
   }
   const shore=waterShare[guild],fraction=wet/points
   const context=shore===undefined?1:.55+.45*unit(1-Math.abs(fraction-shore)/(aquatic(guild)?.62:.41))
   const openness=guild===15?1-.85*canopy/points:1
   return centerDominance*context*openness*(.62*sum/(points+.4)+.11*actualCenter+.27*habitat/(points+.4))
 }
 // 서로 다른 후보 주변만 상세 탐색한다. 경도와 극지의 관측창도 실제 카메라 범위에 둔다.
 const restrict=(p:Point)=>({x:mod(Math.round(p.x),world.width),y:Math.min(world.height-116,Math.max(116,Math.round(p.y)))})
 for(const p of [center,...candidates.slice(0,waterShare[guild]!==undefined||guild===23?25:8)]){
   const q=restrict(p),score=view(q)
   if(score>best.score)best={...q,score}
 }
 const around={...best}
 for(const dy of [-64,0,64])for(const dx of [-80,0,80]){
   if(!dx&&!dy)continue
   const q=restrict({x:around.x+dx,y:around.y+dy}),score=view(q)
   if(score>best.score)best={...q,score}
 }
 const point={x:best.x,y:best.y};data.resolved.set(guild,point);return point
}
