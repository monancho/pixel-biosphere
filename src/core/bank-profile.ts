import type { ContinentalAtlas } from './continental.ts'
import { channelAnchor,nearestImage,regionCell,regionNoise,riverRadius } from './region.ts'
import { mod,TAU } from './sphere.ts'

/** 가로 눈금은 대륙 격자 길이, 세로 눈금은 m이다. */
export const bankSpan=.55
export const bankCount=41
const step=2*bankSpan/(bankCount-1)
const limit=(x:number,l:number,h:number)=>Math.min(h,Math.max(l,x))
const lerp=(a:number,b:number,t:number)=>a+(b-a)*t
const meters=(z:number)=>z*(z>=0?4800:5500)
export type BankSection={floor:Float64Array;access:Float64Array;datum:number;radius:number;sideChannel?:number}
export type ReachBed={start:BankSection;middle:BankSection;end:BankSection}
/** 가운데 표본은 가장 깊은 물길이다. 둑 뒤의 낮은 바닥도 그 사이 턱을 넘어야 연결된다. */
export function connectionHeights(floor:Float64Array){
  const c=floor.length>>1,result=floor.slice()
  for(const direction of [-1,1])for(let j=c+direction;j>=0&&j<floor.length;j+=direction)result[j]=Math.max(result[j-direction],floor[j])
  return result
}
function terrainSample(a:ContinentalAtlas,x:number,y:number){
  const col=Math.floor(x-.5),row=Math.floor(y-.5),fx=x-.5-col,fy=y-.5-row
  let height=0,rock=0,soil=0
  for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++){
    const j=regionCell(a,col+dx,row+dy),w=(dx?fx:1-fx)*(dy?fy:1-fy)
    height+=w*meters(a.elevation[j]);soil+=w*a.sediment[j]
    rock+=w*((a.province[j]===0||a.province[j]===2?.68:.28)+.32*a.uplift[j])
  }
  return {height,rock,soil}
}
function station(a:ContinentalAtlas,x:number,y:number,dirX:number,dirY:number,datum:number,r:number){
  const len=Math.hypot(dirX,dirY)||1,nx=-dirY/len,ny=dirX/len
  const mid=terrainSample(a,x,y),floor=new Float64Array(bankCount),c=bankCount>>1
  for(const side of [-1,1]){
    const px=x+side*nx*.74,py=y+side*ny*.74,s=terrainSample(a,px,py)
    const lat=(.5-py/a.height)*Math.PI,lon=(mod(px,a.width)/a.width-.5)*TAU
    const grain=regionNoise(Math.cos(lat)*Math.cos(lon)*a.width*.25,Math.sin(lat)*a.width*.25,Math.cos(lat)*Math.sin(lon)*a.width*.25,a.detailSeed+693)
    const slope=(s.height-mid.height)/160
    const confinement=limit(.37+.33*Math.tanh(slope)+.40*(s.rock-.45)-.32*(s.soil-.4)+grain*.66,.04,.96)
    const foot=r*(.25+.80*(1-confinement))
    const shelf=r*(.25+1.18*(1-confinement))
    const rise=.045+.52*confinement**2
    for(let j=1;j<=c;j++){
      const distance=j*step
      let z:number
      if(distance<=foot)z=rise*(distance/foot)**1.75
      else if(distance<=foot+shelf)z=rise+(distance-foot)/shelf*(.09+.62*confinement)
      else {const outside=(distance-foot-shelf)/r;z=rise+.09+.62*confinement+outside*(1.15+4.8*confinement)+outside**2*.7}
      floor[c+side*j]=z
    }
  }
  return {floor,access:connectionHeights(floor),datum,radius:r}
}
const caches=new WeakMap<ContinentalAtlas,{nodes:Map<number,BankSection>;reaches:Map<number,ReachBed>}>()
function cache(a:ContinentalAtlas){
  let found=caches.get(a)
  if(!found){found={nodes:new Map(),reaches:new Map()};caches.set(a,found)}
  return found
}
export function nodeBed(a:ContinentalAtlas,i:number){
  const store=cache(a).nodes,prior=store.get(i);if(prior)return prior
  const p=channelAnchor(a,i),prev=a.rivers.primary[i],next=a.downstream[i]
  const from=prev<0?p:nearestImage(a,channelAnchor(a,prev),p),to=next<0?p:nearestImage(a,channelAnchor(a,next),p)
  const radius=riverRadius(a,i,1)
  const reference=a.rivers.bankReferenceM?.[i]??meters(a.rivers.head[i])
  const datum=a.marine[i]?Math.max(-1.4,meters(a.elevation[i])):a.water[i]===2?meters(a.spill[i]):reference-(.12+radius*.8)
  const result=station(a,p.x,p.y,to.x-from.x,to.y-from.y,datum,radius);store.set(i,result);return result
}
export function reachBed(a:ContinentalAtlas,i:number):ReachBed{
  const store=cache(a).reaches,prior=store.get(i);if(prior)return prior
  const j=a.downstream[i],p=channelAnchor(a,i),q=nearestImage(a,channelAnchor(a,j),p)
  const start=nodeBed(a,i),end=nodeBed(a,j)
  const middle:BankSection=station(a,(p.x+q.x)/2,(p.y+q.y)/2,q.x-p.x,q.y-p.y,(start.datum+end.datum)/2,(start.radius+end.radius)/2)
  if((a.settings.terrainVersion??0)>=8&&a.water[i]!==2){
    const fall=Math.max(0,start.datum-end.datum)
    const alluvium=a.sediment[i]+(a.province[i]===1?.18:0)
    if(alluvium>.34&&fall<120&&a.runoff[i]>5){
      // 한 구간의 중앙에서 갈라지고 양 끝에서는 원래 단면을 공유한다.
      const side=a.sediment[i]>a.sediment[j]?1:-1,mid=bankCount>>1
      const offset=Math.max(3,Math.min(11,Math.round(middle.radius*1.35/step)))
      for(let n=1;n<mid;n++){
        const k=mid+side*n,v=(n-offset)/Math.max(1,offset*.52)
        const second=.028+.105*v*v
        middle.floor[k]=Math.min(middle.floor[k],second)
        if(n<offset)middle.floor[k]+=.21*Math.sin(Math.PI*n/offset)**2
      }
      middle.sideChannel=side*offset;middle.access=connectionHeights(middle.floor)
      for(let n=offset;n>0&&middle.floor[mid+side*n]<.17;n--){
        const k=mid+side*n;middle.access[k]=Math.max(.06,middle.floor[k])
      }
      for(let n=offset+1;n<mid;n++){
        const k=mid+side*n;middle.access[k]=Math.max(middle.access[k-side],middle.floor[k])
      }
    }
  }
  const r={start,middle,end};store.set(i,r);return r
}
export function bankValue(s:BankSection,lateral:number,field:'floor'|'access'='floor'){
  const pos=limit((lateral+bankSpan)/step,0,bankCount-1),j=Math.floor(pos),v=s[field]
  return lerp(v[j],v[Math.min(bankCount-1,j+1)],pos-j)
}
/** 실측 단면에 해당하는 시작·중앙·끝을 통과하며 여울과 곁물길의 끝을 둥글게 잇는다. */
export function sectionBlend(along:number){
  const half=along<.5?0:.5
  const t=2*(along-half)
  return half+.5*t*t*(3-2*t)
}
export function reachValue(b:ReachBed,along:number,lateral:number,field:'floor'|'access'='floor'){
  const a=along<=.5?b.start:b.middle,end=along<=.5?b.middle:b.end
  const value=lerp(bankValue(a,lateral,field),bankValue(end,lateral,field),along<=.5?2*along:2*along-1)
  if(!b.middle.sideChannel||along<=0||along>=1||along===.5)return value
  const fraction=2*Math.min(along,1-along),offset=b.middle.sideChannel*step
  const transverse=lateral-offset*fraction
  const influence=Math.max(0,1-Math.abs(transverse)/(step*1.7))
  if(influence===0)return value
  const common=along<.5?b.start:b.end
  const trough=lerp(bankValue(common,transverse,field),bankValue(b.middle,transverse+offset,field),fraction)
  return lerp(value,Math.min(value,trough),influence)
}
const referenceBanks=new WeakMap<BankSection,number[]>()
function bankEdges(s:BankSection){
  let edges=referenceBanks.get(s)
  if(!edges){edges=sectionFootprint(s,.35);referenceBanks.set(s,edges)}
  return edges
}
/** 세 기준 단면 모두에서 평수로와 샛물골을 감싸는 강둑의 최대 반폭. */
export function outerBankWidth(b:ReachBed){
  return Math.max(...bankEdges(b.start),...bankEdges(b.middle),...bankEdges(b.end))
}
/** 양쪽의 같은 높이 강둑과 샛물골 축을 각각 대응시켜 넓은 단구가 중앙 단면에서만 솟는 현상을 막는다. */
export function channelTerrain(b:ReachBed,along:number,lateral:number,field:'floor'|'access'='floor'){
  const station=sectionBlend(along),arm=b.middle.sideChannel
  const across=Math.abs(lateral)
  if(station===0||station===1||station===.5||across>=bankSpan)return reachValue(b,station,lateral,field)
  const common=station<.5?b.start:b.end,fraction=2*Math.min(station,1-station)
  const side=lateral<0?0:1,sign=lateral<0?-1:1
  const from=Math.max(step/2,bankEdges(common)[side]),to=Math.max(step/2,bankEdges(b.middle)[side])
  const bank=lerp(from,to,fraction)
  const map=(edge:number)=>across<=bank?across*edge/bank:edge+(across-bank)*(bankSpan-edge)/(bankSpan-bank)
  const first=map(from)
  let last=map(to)
  if(arm&&sign===Math.sign(arm)&&across<bank){
    const offset=Math.abs(arm)*step,axis=offset*fraction
    if(offset<to&&axis<bank)last=across<=axis?across/fraction:offset+(across-axis)*(to-offset)/(bank-axis)
  }
  return lerp(bankValue(common,sign*first,field),bankValue(b.middle,sign*last,field),fraction)
}
export function wetSpans(s:BankSection,stage:number){
  const spans:{left:number;right:number;weight:number}[]=[]
  for(let j=1;j<s.access.length;j++){
    const a=s.access[j-1],b=s.access[j]
    if(stage<=Math.min(a,b))continue
    const crossing=limit((stage-a)/(b-a||1),0,1)
    const x=(j-1)*step-bankSpan,left=x+step*(stage>=a?0:crossing),right=x+step*(stage>=b?1:crossing)
    if(right<=left)continue
    const depth=Math.max(0,stage-bankValue(s,(left+right)/2))
    const last=spans.at(-1),weight=(right-left)*depth**(5/3)
    if(last&&Math.abs(last.right-left)<1e-10){last.right=right;last.weight+=weight}
    else spans.push({left,right,weight})
  }
  return spans
}
export function sideShare(s:BankSection,stage:number){
  if(!s.sideChannel)return 0
  const spans=wetSpans(s,stage)
  if(spans.length<2)return 0
  const total=spans.reduce((sum,v)=>sum+v.weight,0)
  const flank=spans.filter(v=>v.left>0||v.right<0).reduce((sum,v)=>sum+v.weight,0)
  return total>0?flank/total:0
}
export function sectionFootprint(s:BankSection,stage:number){
  if(s.sideChannel){
    const spans=wetSpans(s,stage)
    return spans.length?[-spans[0].left,spans[spans.length-1].right]:[0,0]
  }
  const c=bankCount>>1,result=[0,0]
  if(stage<=0)return result
  for(const [k,side] of [-1,1].entries())for(let j=1;j<=c;j++){
    const lo=s.access[c+side*(j-1)],hi=s.access[c+side*j]
    if(stage<=hi){result[k]=(j-1+limit((stage-lo)/(hi-lo||1),0,1))*step;break}
    result[k]=bankSpan
  }
  return result
}
/** 단면 양쪽에서 잠긴 사다리꼴과 삼각형의 면적을 합한다. */
export function sectionArea(s:BankSection,stage:number){
  let area=0
  for(let j=1;j<bankCount;j++){
    if(stage<=Math.min(s.access[j-1],s.access[j]))continue
    const a=stage-s.floor[j-1],b=stage-s.floor[j]
    if(a<=0&&b<=0)continue
    if(a>=0&&b>=0)area+=(a+b)*.5*step
    else{const d=Math.max(a,b);area+=step*.5*d*d/Math.abs(a-b)}
  }
  return area
}
