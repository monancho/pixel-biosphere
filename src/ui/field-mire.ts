import type {FieldBiome} from './field-types.ts'

// 물에 잠기지 않은 습지의 미세 지형. 배수가 나쁜 저지에서 이탄이 쌓인 둔덕과
// 물이 모이는 골·웅덩이 자국이 수십 픽셀 간격으로 번갈아 놓인다.
// 지면과 식생이 같은 세계 좌표 함수를 읽어 창을 옮겨도 골이 이어진다.

const unit=(n:number)=>Math.min(1,Math.max(0,n))
const smooth=(t:number)=>t*t*(3-2*t)
const rise=(x:number,a:number,b:number)=>smooth(unit((x-a)/(b-a)))
const mod=(x:number,size:number)=>(x%size+size)%size

function hash(x:number,y:number,seed:number){
  let n=Math.imul(x^seed,1597334677)^Math.imul(y,3812015801)
  n=Math.imul(n^n>>>16,2246822519)
  n=Math.imul(n^n>>>13,3266489917)
  return ((n^n>>>16)>>>0)/4294967296
}

type SampleGrad={v:number;dx:number;dy:number}
type MireBiome=Pick<FieldBiome,'site'|'riverBank'|'biomeBlend'|'env'>
function gridValue(period:number,cell:number,seed:number,stretch:number){
  const cols=Math.max(1,Math.round(period/cell)),sx=cols/period,sy=stretch/cell
  return (x:number,y:number)=>{
    const gx=x*sx,gy=y*sy
    const ix=Math.floor(gx),iy=Math.floor(gy),j=mod(ix,cols),k=(j+1)%cols
    const u=smooth(gx-ix),v=smooth(gy-iy)
    const a=hash(j,iy,seed),b=hash(k,iy,seed),c=hash(j,iy+1,seed),d=hash(k,iy+1,seed)
    return a+(b-a)*u+(c-a+(a-b+d-c)*u)*v
  }
}
function gridGrad(period:number,cell:number,seed:number,stretch:number){
  const cols=Math.max(1,Math.round(period/cell)),sx=cols/period,sy=stretch/cell
  let lastX=NaN,lastY=NaN,a=0,ab=0,ac=0,ad=0
  return (x:number,y:number,out:SampleGrad,needGrad:boolean)=>{
    const gx=x*sx,gy=y*sy
    const ix=Math.floor(gx),iy=Math.floor(gy)
    const fx=gx-ix,fy=gy-iy
    const u=fx*fx*(3-2*fx),v=fy*fy*(3-2*fy)
    if(ix!==lastX||iy!==lastY){
      const j=mod(ix,cols),k=(j+1)%cols
      a=hash(j,iy,seed)
      const b=hash(k,iy,seed),c=hash(j,iy+1,seed),d=hash(k,iy+1,seed)
      ab=b-a;ac=c-a;ad=a-b+d-c
      lastX=ix;lastY=iy
    }
    out.v=a+ab*u+(ac+ad*u)*v
    if(needGrad){
      out.dx=(ab+ad*v)*(6*fx*(1-fx)*sx)
      out.dy=(ac+ad*u)*(6*fy*(1-fy)*sy)
    }
  }
}

/** 표본의 물고임·수분·배수와 습지 서식지 비중으로 정한 미세지형의 세기(0이면 일반 지면). */
export function mireShare(b:MireBiome){
  const s=b.site
  const hydro=rise(.62*s.ponding+.38*s.moisture-.35*s.drainage-.6*s.slope-.25*s.exposure*s.rockBed,.34,.54)
    *rise(s.ponding,.48,.66)*(1-rise(s.salineBasin,.4,.7))
  if(hydro<=0)return 0
  let wetland=0,forest=0
  if(b.biomeBlend.length){
    for(const e of b.biomeBlend){
      if(e.env==='bog'||e.env==='upo')wetland+=e.weight
      else if(e.env==='olympic'||e.env==='taiga'||e.env==='patagonia'||e.env==='danum')forest+=e.weight
    }
  }else if(b.env==='bog'||b.env==='upo')wetland=1
  else if(b.env==='olympic'||b.env==='taiga'||b.env==='patagonia'||b.env==='danum')forest=1
  const bank=b.riverBank?rise(b.riverBank.stable,.35,.85):1
  return hydro*rise(wetland-.22*forest,.44,.64)*bank
}
/** 젖은 골이 차지하는 면적 비율. 물이 더 고이는 곳일수록 골이 넓다. */
export function mireHollowShare(s:FieldBiome['site']){
  const index=.62*s.ponding+.38*s.moisture-.35*s.drainage
  return .26+.36*rise(index,.45,.90)
}

export type MireCell={share:number;hollow:number;damp:number;core:number;hummock:number;height:number;slopeX:number;slopeY:number}

export function mireField(worldWidth:number,seed:number){
  const swell=gridGrad(worldWidth,53,seed+1201,1.25),hump=gridGrad(worldWidth,27,seed+1213,1.45)
  const crumb=gridGrad(worldWidth,10,seed+1229,1.2),vein=gridGrad(worldWidth,83,seed+1237,1.15)
  const veinBend=gridGrad(worldWidth,37,seed+1249,1.1),lobe=gridValue(worldWidth,5,seed+1259,1.3)
  const g0:SampleGrad={v:0,dx:0,dy:0},g1:SampleGrad={v:0,dx:0,dy:0}
  const g2:SampleGrad={v:0,dx:0,dy:0},gb:SampleGrad={v:0,dx:0,dy:0},gv:SampleGrad={v:0,dx:0,dy:0}
  // 낮은 띠는 굽은 물길처럼 이어지고, 둔덕은 끊긴 덩어리로 남는다.
  const heightGrad=(x:number,y:number,needGrad:boolean)=>{
    swell(x,y,g0,needGrad);hump(x,y,g1,needGrad);crumb(x,y,g2,needGrad);veinBend(x,y,gb,needGrad)
    vein(x+19*gb.v,y,gv,needGrad)
    const centered=2*gv.v-1,runnel=1-Math.abs(centered)
    const v=.50*g0.v+.33*g1.v+.17*g2.v-.30*runnel*runnel*runnel
    if(!needGrad)return v
    const dr=-.90*runnel*runnel*(centered>=0?-2:2)
    const dvx=gv.dx*(1+19*gb.dx),dvy=gv.dx*19*gb.dy+gv.dy
    // 중앙차분 h(x+1)-h(x-1) ≈ 2*dh/dx와 같은 척도를 유지한다.
    g0.dx=2*(.50*g0.dx+.33*g1.dx+.17*g2.dx+dr*dvx)
    g0.dy=2*(.50*g0.dy+.33*g1.dy+.17*g2.dy+dr*dvy)
    return v
  }
  // 높이 분포의 분위수는 실제 습지 표본을 처음 만날 때 한 번만 측정한다.
  let probe:number[]|undefined,spread=1
  const ensureProbe=()=>{
    if(probe)return
    probe=[]
    for(let i=0;i<4096;i++)probe.push(heightGrad(hash(i,1,seed+1301)*worldWidth,hash(i,2,seed+1307)*40000,false))
    probe.sort((a,b)=>a-b)
    spread=probe[Math.floor(.85*probe.length)]-probe[Math.floor(.15*probe.length)]
  }
  const quantile=(q:number)=>probe![Math.min(probe!.length-1,Math.max(0,Math.floor(q*probe!.length)))]
  const cell:MireCell={share:0,hollow:0,damp:0,core:0,hummock:0,height:0,slopeX:0,slopeY:0}
  /** gradient=false이면 기울기를 계산하지 않는다(식생 배치용). */
  return (x:number,y:number,b:MireBiome,gradient=true):MireCell=>{
    const share=mireShare(b)
    cell.share=share
    if(share<=0){cell.hollow=cell.damp=cell.core=cell.hummock=cell.height=cell.slopeX=cell.slopeY=0;return cell}
    ensureProbe()
    // 가장자리는 4~5픽셀 크기의 물이끼·흙 덩어리로 들쭉날쭉하게 끊는다.
    const z=heightGrad(x,y,gradient)+.11*spread*(lobe(x,y)-.5),edge=quantile(mireHollowShare(b.site)),soft=.035*spread
    cell.height=(z-edge)/spread
    cell.hollow=share*(1-rise(z,edge-soft,edge+.4*soft))
    // 골 바깥의 좁은 젖은 흙 띠. 물이끼 없이 흙만 어두워져 골과 둔덕 사이를 잇는다.
    cell.damp=share*(1-rise(z,edge,edge+.18*spread))
    cell.core=share*(1-rise(z,edge-.68*spread,edge-.20*spread))
    cell.hummock=share*rise(z,edge+.26*spread,edge+.80*spread)
    if(gradient){
      cell.slopeX=share*g0.dx/spread
      cell.slopeY=share*g0.dy/spread
    }else cell.slopeX=cell.slopeY=0
    return cell
  }
}

const fields=new Map<string,ReturnType<typeof mireField>>()
/** 같은 행성의 지면 타일과 식생이 한 함수를 공유한다. */
export function sharedMire(worldWidth:number,seed:number){
  const key=worldWidth+'/'+seed
  let field=fields.get(key)
  if(!field){
    if(fields.size>=8)fields.delete(fields.keys().next().value!)
    field=mireField(worldWidth,seed);fields.set(key,field)
  }
  return field
}
