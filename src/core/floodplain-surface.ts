import type { ContinentalAtlas } from './continental.ts'
import { floodSlots,floodVolumesAt,type FloodSamples,type FloodObservation } from './floodplain-observation.ts'
import { bankSpan,reachBed,sectionFootprint } from './bank-profile.ts'
import { channelAnchor,nearestImage,regionPatch,visitChannelArc } from './region.ts'
import { spillHeights } from './floodplain.ts'
import { elevationMeters } from './abiotic-terrain.ts'

/** 면적 적분과 주소는 관측 창의 픽셀 크기에 의존하지 않는다. */
export const floodDensity=48
type Grid={left:number;top:number;width:number;density:number}
const clamp=(v:number)=>Math.max(0,Math.min(1,v))
function footprint(a:ContinentalAtlas,cell:number,crest:number,retention:number){
  const density=floodDensity,start=channelAnchor(a,cell),active=crest>0&&a.rivers.active[cell]&&a.downstream[cell]>=0
  let west=start.x,east=west,north=start.y,south=north
  if(active){
    visitChannelArc(a,cell,{...start,flip:1},(x,y)=>{west=Math.min(west,x);east=Math.max(east,x);north=Math.min(north,y);south=Math.max(south,y)})
    west-=bankSpan;east+=bankSpan;north-=bankSpan;south+=bankSpan
  }else{
    west=cell%a.width;north=Math.floor(cell/a.width);east=west+1;south=north+1
  }
  const left=Math.floor(west*density),top=Math.floor(north*density)
  const width=Math.ceil(east*density)-left,height=Math.ceil(south*density)-top,n=width*height
  const p=regionPatch(a,left,top,width,height,false,density,true),b=p.bank!
  const area=new Float64Array(n),floor=new Float64Array(n).fill(Infinity),basin=new Float64Array(n)
  const obstacle=new Float64Array(n).fill(Infinity),source=new Uint8Array(n),outer=new Uint8Array(n)
  const latStep=Math.PI/(a.height*density),lonStep=2*Math.PI/(a.width*density)
  const mid=active?reachBed(a,cell).middle:undefined
  const narrow=mid?sectionFootprint(mid,crest):[0,0],wide=mid?sectionFootprint(mid,1.2):[0,0]
  const side=wide[0]-narrow[0]>wide[1]-narrow[1]?0:1,sign=side===0?-1:1
  let weightArea=0,pocketSill=Infinity
  for(let y=0;y<height;y++){
    const lat=Math.PI/2-(top+y)*latStep
    const rowArea=6371000**2*lonStep*Math.abs(Math.sin(lat)-Math.sin(lat-latStep))
    for(let x=0;x<width;x++){
      const j=y*width+x
      const permanent=p.waterKind[j]===1||p.waterKind[j]===2
      area[j]=rowArea
      if(!active){
        if(permanent||(p.owner[j]>=0&&Number.isFinite(b.access[j])))continue
        outer[j]=1;floor[j]=elevationMeters(p.height[j]);basin[j]=1
        continue
      }
      const owner=p.owner[j]
      if(!Number.isFinite(b.access[j])||owner<0)continue
      if(owner!==cell){
        if((a.downstream[owner]===cell||a.downstream[cell]===owner)&&b.access[j]<=crest){
          obstacle[j]=b.access[j];source[j]=1
        }
        continue
      }
      obstacle[j]=Math.max(b.floor[j],b.access[j])
      if(b.access[j]<=crest){source[j]=1;continue}
      // 잠긴 단구도 실제 하도 재고의 자리다. 표시할 때 상시수 위의 추가 수주만 이 저장소에 귀속한다.
      floor[j]=b.floor[j];outer[j]=1
      if(!(retention>0&&wide[side]>narrow[side]))continue
      // 넓은 쪽 퇴적 단구에서 제방 뒤로 굽어 들어간 배후 요지. 저류량은 행성 단면이 제공한다.
      const u=(b.along[j]-.5)/.44,across=(sign*b.lateral[j]-narrow[side])/(wide[side]-narrow[side])
      const v=(across-(.60+.1*Math.sin(u*Math.PI)))/.50
      const bowl=clamp(1-u*u-v*v)
      if(bowl){basin[j]=bowl*bowl;weightArea+=area[j]*basin[j];pocketSill=Math.min(pocketSill,obstacle[j])}
    }
  }
  if(active&&retention>0&&!weightArea){
    // 인접 수체 또는 합류가 단구를 잘랐으면 실제 남은 둑 중 가장 낮은 안부를 찾는다.
    let low=-1
    for(let j=0;j<n;j++)if(outer[j]&&(low<0||obstacle[j]<obstacle[low]))low=j
    if(low>=0){
      const cx=low%width,cy=Math.floor(low/width)
      for(let y=Math.max(0,cy-3);y<Math.min(height,cy+4);y++)for(let x=Math.max(0,cx-3);x<Math.min(width,cx+4);x++){
        const j=y*width+x,w=clamp(1-((x-cx)**2+(y-cy)**2)/10)
        if(!outer[j]||!w)continue
        basin[j]=w;weightArea+=area[j]*w;pocketSill=Math.min(pocketSill,obstacle[j])
      }
    }
  }
  if(weightArea>0)for(let j=0;j<n;j++)if(basin[j]>0)floor[j]=pocketSill-retention*basin[j]/weightArea
  // 통과 높이와 저장 바닥을 별도로 둔다. 저지를 깎아도 제방의 월류턱은 남는다.
  const spill=active?spillHeights(width,obstacle,source).spillM:obstacle
  const all:number[]=[],bank:number[]=[],pocket:number[]=[]
  for(let j=0;j<n;j++)if(outer[j]){
    if(basin[j]>0)pocket.push(j)
    // 합류부의 다른 하도 소유권 때문에 잘린 단면은 원래 수리 단면이 계산한 횡단 경로의 턱을 사용한다.
    if(active&&!Number.isFinite(spill[j]))spill[j]=obstacle[j]
    if(Number.isFinite(spill[j])){all.push(j);if(!basin[j])bank.push(j)}
  }
  all.sort((i,j)=>spill[i]-spill[j]);bank.sort((i,j)=>spill[i]-spill[j]);pocket.sort((i,j)=>floor[i]-floor[j])
  return {cell,left,top,width,height,area,floor,spill,outer,basin,all,bank,pocket,active,
    center:{x:(left+width/2)/density,y:(top+height/2)/density}}
}
export type FloodFootprint=ReturnType<typeof footprint>
const shapes=new WeakMap<ContinentalAtlas,Map<number,{crest:number;retention:number;shape:FloodFootprint}>>()
export function floodFootprint(a:ContinentalAtlas,cell:number,crest:number,retention:number){
  let cache=shapes.get(a)
  if(!cache){cache=new Map();shapes.set(a,cache)}
  const old=cache.get(cell)
  if(old&&old.crest===crest&&old.retention===retention)return old.shape
  const shape=footprint(a,cell,crest,retention)
  if(cache.size>=32)cache.delete(cache.keys().next().value!)
  cache.set(cell,{shape,crest,retention});return shape
}

/** 턱 높이 사이에서 면적×수심을 역산한다. 새로 열린 저지는 이용 가능한 체적만큼 낮은 곳부터 채운다. */
function fill(s:FloodFootprint,ids:number[],threshold:Float64Array,volume:number,out:Float64Array){
  if(!(volume>0)||!ids.length)return
  let start=0,level=threshold[ids[0]],activeArea=0,available=volume,partial=-Infinity
  while(start<ids.length){
    const h=threshold[ids[start]],rise=activeArea*(h-level)
    if(activeArea>0&&available<rise){level+=available/activeArea;available=0;break}
    available-=rise;level=h
    let end=start,jump=0,extra=0,lowest=h
    while(end<ids.length&&threshold[ids[end]]===h){
      const j=ids[end++];jump+=s.area[j]*Math.max(0,h-s.floor[j]);extra+=s.area[j];lowest=Math.min(lowest,s.floor[j])
    }
    if(available<jump){
      let lo=lowest,hi=h
      for(let n=0;n<48;n++){
        const mid=(lo+hi)/2
        let v=0;for(let q=start;q<end;q++){const j=ids[q];v+=s.area[j]*Math.max(0,mid-s.floor[j])}
        if(v>available)hi=mid;else lo=mid
      }
      partial=(lo+hi)/2;available=0;break
    }
    available-=jump;activeArea+=extra;start=end
  }
  if(available>0&&activeArea>0)level+=available/activeArea
  for(const j of ids){
    if(threshold[j]<level)out[j]=Math.max(0,level-s.floor[j])
    else if(threshold[j]===level)out[j]=Math.max(0,(Number.isFinite(partial)?partial:level)-s.floor[j])
    else break
  }
}

export function reconstructFlood(s:FloodFootprint,connectedM3:number,isolatedM3:number){
  const depth=new Float64Array(s.floor.length),kind=new Uint8Array(depth.length)
  if(connectedM3>0){
    const ids=isolatedM3>0?s.bank:s.all
    fill(s,ids,s.spill,connectedM3,depth)
    for(const j of ids)if(depth[j]>0)kind[j]=1
  }
  if(isolatedM3>0){
    fill(s,s.pocket,s.floor,isolatedM3,depth)
    for(const j of s.pocket)if(depth[j]>0)kind[j]=2
  }
  return {depth,kind}
}

export function floodSurface(a:ContinentalAtlas,book:FloodObservation,hour:number){
  const address=floodSlots(book),pos=Math.max(0,Math.min(8,hour/3)),k=Math.floor(pos)
  function draw(slot:number,cell:number){
    const {connectedM3:connected,isolatedM3:isolated}=floodVolumesAt(book,cell,hour)
    const visits:{q:number;p:number;strength:number}[]=[]
    function history(samples:FloodSamples,cellSlot:number,from:number,to:number,offset:number){
      for(let h=from;h<=to;h++){
        const key=h*samples.cells.length+cellSlot,q=samples.connectedM3[key],p=samples.isolatedM3[key]
        const strength=1-(pos-h+offset)/8
        if(strength<=0||(!q&&!p)||(q===connected&&p===isolated))continue
        const prev=visits.at(-1)
        if(prev&&prev.q===q&&prev.p===p)prev.strength=strength
        else visits.push({q,p,strength})
      }
    }
    if(book.previous){
      const prevSlot=floodSlots(book.previous).get(cell)
      if(prevSlot!==undefined)history(book.previous,prevSlot,k+1,7,8)
    }
    history(book,slot,0,k,0)
    if(!(connected>0||isolated>0||visits.length))return null
    const shape=floodFootprint(a,cell,book.crestM[slot],book.retentionM3[slot]),water=reconstructFlood(shape,connected,isolated)
    // 최근 24시간의 실제 동시 재고만 재생한다. 물러난 자리의 흔적은 물 재고와 분리한다.
    const mark=new Float32Array(shape.floor.length)
    const trace=(q:number,p:number,strength:number)=>{
      if(!(q>0||p>0)||!strength)return
      const previous=reconstructFlood(shape,q,p)
      for(let j=0;j<mark.length;j++)if(previous.depth[j]>0&&!water.kind[j])mark[j]=Math.max(mark[j],strength*clamp(previous.depth[j]/.06))
    }
    for(const {q,p,strength} of visits)trace(q,p,strength)
    return {shape,water,mark}
  }
  const cache=new Map<number,ReturnType<typeof draw>>()
  function at(cell:number,grid:Grid,j:number){
    const slot=address.get(cell)
    if(slot===undefined)return
    if(!cache.has(cell))cache.set(cell,draw(slot,cell))
    const render=cache.get(cell)
    if(!render)return
    const {shape,water,mark}=render
    let x=(grid.left+j%grid.width+.5)/grid.density,y=(grid.top+Math.floor(j/grid.width)+.5)/grid.density
    if(Math.abs(x-shape.center.x)>a.width/2||y<0||y>=a.height||shape.top<0||shape.top+shape.height>a.height*floodDensity){
      const q=nearestImage(a,{x,y},shape.center);x=q.x;y=q.y
    }
    const col=Math.floor(x*floodDensity)-shape.left,row=Math.floor(y*floodDensity)-shape.top
    if(col<0||row<0||col>=shape.width||row>=shape.height)return
    const i=row*shape.width+col
    if(shape.outer[i])return {depth:water.depth[i],kind:water.kind[i],mark:mark[i],floor:shape.floor[i],active:shape.active}
  }
  return {at,crest:(i:number)=>{const k=address.get(i);return k===undefined?0:book.crestM[k]}}
}
