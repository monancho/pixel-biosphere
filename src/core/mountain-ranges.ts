import { randomSource,seedHash } from './random.ts'
import { cellAngles,cross,direction,dot,normalized,type Vec3 } from './sphere.ts'

const radiusKm=6371
const unit=(x:number)=>Math.min(1,Math.max(0,x))
function smooth(x:number){const t=unit(x);return t*t*(3-2*t)}
function shoulder(x:number){return smooth(1-Math.abs(x))}
const mix=(a:number,b:number,t:number)=>a+(b-a)*t
type MovingPlate={pos:Vec3;axis:Vec3;speed:number}
type Summit={km:number;offset:number;height:number;width:number;spurSide:number;spurLength:number}
type Belt={
  midpoint:Vec3;tangent:Vec3;normal:Vec3;start:number;length:number;interval:number
  convergence:number;summits:Summit[]
}

/** 두 판의 등거리 대원에서 양쪽 판이 실제로 이웃한 구간만 남긴다. */
function boundary(plates:MovingPlate[],a:number,b:number){
  const left=plates[a].pos,right=plates[b].pos
  const normal=normalized(right[0]-left[0],right[1]-left[1],right[2]-left[2])
  const midpoint=normalized(right[0]+left[0],right[1]+left[1],right[2]+left[2])
  const tangent=cross(normal,midpoint)
  let start=Infinity,end=-Infinity
  for(let k=0;k<plates.length;k++){
    if(k===a||k===b)continue
    const other=plates[k].pos
    const intersection=cross(normal,[other[0]-left[0],other[1]-left[1],other[2]-left[2]])
    let vertex=normalized(...intersection)
    if(dot(vertex,midpoint)<0)vertex=[-vertex[0],-vertex[1],-vertex[2]]
    const nearest=dot(vertex,left)
    if(plates.some(plate=>dot(vertex,plate.pos)>nearest+1e-9))continue
    const km=radiusKm*Math.atan2(dot(vertex,tangent),dot(vertex,midpoint))
    start=Math.min(start,km);end=Math.max(end,km)
  }
  return end-start>300?{normal,midpoint,tangent,start,length:end-start}:undefined
}

export function convergentBelts(plates:MovingPlate[],seed:string){
  const belts:Belt[]=[]
  for(let a=0;a<plates.length;a++)for(let b=a+1;b<plates.length;b++){
    const edge=boundary(plates,a,b)
    if(!edge)continue
    const angle=(edge.start+edge.length*.5)/radiusKm,c=Math.cos(angle),s=Math.sin(angle)
    const center:Vec3=[c*edge.midpoint[0]+s*edge.tangent[0],c*edge.midpoint[1]+s*edge.tangent[1],c*edge.midpoint[2]+s*edge.tangent[2]]
    const va=cross(plates[a].axis,center),vb=cross(plates[b].axis,center)
    const closing=dot(va,edge.normal)*plates[a].speed-dot(vb,edge.normal)*plates[b].speed
    if(closing<=0)continue
    const rng=randomSource({rngState:seedHash('조산/'+seed+'/'+a+'/'+b)})
    const segments=Math.max(2,Math.round(edge.length/(540+280*rng())))
    const interval=edge.length/segments
    const summits=Array.from({length:segments+1},(_,i)=>({
      km:i===segments?edge.length:interval*(i+(i>0?(rng()-.5)*.30:0)),
      offset:(rng()-.5)*280,height:.67+.33*rng(),width:180+160*rng(),
      spurSide:rng()<.5?-1:1,spurLength:320+320*rng()
    }))
    belts.push({...edge,convergence:smooth(closing/.08),interval,summits})
  }
  return belts
}

function beltRelief(belt:Belt,p:Vec3){
  const along=radiusKm*Math.atan2(dot(p,belt.tangent),dot(p,belt.midpoint))-belt.start
  if(along<=0||along>=belt.length)return 0
  let index=Math.min(belt.summits.length-2,Math.floor(along/belt.interval))
  if(along<belt.summits[index].km)index--
  else if(along>belt.summits[index+1].km)index++
  const left=belt.summits[index],right=belt.summits[index+1]
  const t=(along-left.km)/(right.km-left.km)
  const across=radiusKm*dot(p,belt.normal)-mix(left.offset,right.offset,smooth(t))
  const width=mix(left.width,right.width,smooth(t))
  // 봉우리 사이의 안부에서도 주능선은 이어지고, 양옆에는 능선과 비스듬히 합류하는 지맥이 붙는다.
  const pass=Math.sin(Math.PI*t)**2
  const main=shoulder(across/width)*mix(left.height,right.height,smooth(t))*(1-.57*pass)
  const side=(summit:Summit,km:number)=>{
    const down=across*summit.spurSide/summit.spurLength
    if(down<=0||down>=1)return 0
    const branchDistance=km-summit.spurSide*down*belt.interval*(.26+.16*down)
    const branchWidth=Math.min(summit.width*(.72-.25*down),.26*belt.interval)
    return shoulder(branchDistance/branchWidth)*smooth(down/.23)*smooth((1-down)/.7)
  }
  const branch=side(left,along-left.km)+side(right,along-right.km)
  const flank=Math.abs(across)/width
  const basin=shoulder((flank-1.22)/.70)*pass
  const taper=smooth(Math.min(along,belt.length-along)/Math.min(460,belt.length*.34))
  return belt.convergence*taper*(1470*main+710*branch+325*shoulder(flank/2.7)-230*basin)
}

type MountainRanges={
  belts:Belt[]; offsets:Uint32Array; beltIds:Uint8Array; strength:Float32Array; reliefM:Float64Array
}

function reliefAt(ranges:Omit<MountainRanges,'beltIds'> & {beltIds:ArrayLike<number>},cell:number,p:Vec3){
  let metres=0
  for(let j=ranges.offsets[cell];j<ranges.offsets[cell+1];j++)
    metres+=beltRelief(ranges.belts[ranges.beltIds[j]],p)
  const relief=metres>1550?1550+350*(-Math.expm1(-(metres-1550)/350)):metres
  return ranges.strength[cell]*relief
}

/** 워커에서 받은 산맥 자료로 격자 사이의 추가 기복만 복원한다. */
export function mountainDetailM(ranges:MountainRanges,cell:number,p:Vec3){
  if(ranges.offsets[cell]===ranges.offsets[cell+1])return 0
  return reliefAt(ranges,cell,p)-ranges.reliefM[cell]
}

/** 거친 격자의 융기량이 결정된 뒤 배수망을 만들고, 같은 산줄기 자료를 확대 화면으로 전송한다. */
export function applyMountainRanges(belts:Belt[],width:number,height:number,elevation:Float32Array,
  marine:Uint8Array,uplift:Float32Array){
  const n=elevation.length,reliefM=new Float64Array(n),strength=new Float32Array(n)
  const offsets=new Uint32Array(n+1),beltIds:number[]=[]
  const margin=2*Math.PI*radiusKm/height
  const ranges={belts,offsets,beltIds,strength,reliefM}
  for(let i=0;i<n;i++){
    offsets[i+1]=beltIds.length
    if(marine[i]||elevation[i]<=0)continue
    const {lon,lat}=cellAngles(i,width,height),p=direction(lon,lat)
    for(let j=0;j<belts.length;j++){
      const b=belts[j]
      if(dot(p,b.midpoint)<0||Math.abs(dot(p,b.normal))*radiusKm>1080+margin)continue
      const along=radiusKm*Math.atan2(dot(p,b.tangent),dot(p,b.midpoint))-b.start
      if(along> -margin&&along<b.length+margin)beltIds.push(j)
    }
    offsets[i+1]=beltIds.length
    strength[i]=smooth(elevation[i]*4800/600)*smooth(uplift[i]/.8)
    reliefM[i]=reliefAt(ranges,i,p)
    elevation[i]+=reliefM[i]/4800
  }
  return {...ranges,beltIds:Uint8Array.from(beltIds)}
}
