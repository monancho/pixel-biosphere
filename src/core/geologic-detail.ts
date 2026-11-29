import type { ContinentalAtlas } from './continental.ts'
import { cellAngles,direction,dot,mod,normalized,TAU,type Vec3 } from './sphere.ts'
import { structuralFrame,structuralSection } from './geologic-history.ts'
import { detailHash,regionNoise } from './detail-noise.ts'
import { mountainDetailM } from './mountain-ranges.ts'

const radiusKm=6371
const unit=(x:number)=>Math.max(0,Math.min(1,x))
function smooth(x:number){const t=unit(x);return t*t*(3-2*t)}
/** 역사적 빙하가 지난 골의 평평한 바닥, 가파른 옆벽, 둥글게 이어지는 어깨. */
export function troughWall(distanceKm:number,halfWidthKm:number){
  return smooth((Math.abs(distanceKm)/halfWidthKm-.16)/.84)
}
/** 부호가 다른 두 지괴가 단층에서 만난다. 변위의 영향은 양쪽으로 한 번씩 감쇠한다. */
export function faultShoulder(distanceKm:number){
  const x=distanceKm/54
  return x*Math.exp(-.5*x*x)
}
function scarp(distanceKm:number){
  return Math.tanh(distanceKm/6)*Math.exp(-Math.abs(distanceKm)/48)
}
const cache=new WeakMap<ContinentalAtlas,ReturnType<typeof makeField>>()
export function geologicDetail(a:ContinentalAtlas){
  if(!a.geology)return undefined
  let field=cache.get(a)
  if(!field){field=makeField(a,a.geology);cache.set(a,field)}
  return field
}
export function detailWeights(pixelKm:number){
  // 최소 두 표본보다 짧은 파형은 제거하고 충분히 분해된 파형만 100% 남긴다.
  const pass=(wavelength:number)=>smooth((.5-pixelKm/wavelength)/.28)
  return {ridge:pass(28),block:pass(92),scarp:pass(18),trough:pass(39),spurs:pass(12),
    hollow:pass(78),tributary:pass(26),bench:pass(30)}
}
type Weights=ReturnType<typeof detailWeights>
/** 사면 아래로 갈수록 깊고 넓어지는 골. 지곡의 유무·길이·합류 높이는 사면마다 다르다. */
function hollow(down:number,side:number,bend:number,left:number,right:number){
  const width=.21+.16*smooth((down+.9)/1.6)
  const axis=bend*down*down/(1+Math.abs(down))
  const main=smooth(1-Math.abs(side-axis)/width)*smooth((down+1.22)/.87)
  let cut=main
  for(let sign=-1;sign<=1;sign+=2){
    const arm=sign<0?left:right
    if(!arm)continue
    const headward=sign*(.12+.21*arm)-down
    if(headward<=0||headward>=arm)continue
    const reach=headward/arm,branch=axis+sign*headward*(.30+.24*arm+.18*reach)
    const neck=smooth(reach/.35)*smooth((1-reach)/.64)
    cut+=(1-cut)*.72*neck*smooth(1-Math.abs(side-branch)/(.19-.065*reach))
  }
  return cut*smooth((1.65-down)/.72)
}

/** 저항이 다른 층의 접촉부. 한 면이 지층 방향으로 이어지다가 양 끝과 사면 아래에서 사라진다. */
function ledge(along:number,across:number){
  const wall=smooth((across+.057)/.114)-.5
  return wall*smooth((1.16-Math.abs(along))/.56)*smooth((1.06-Math.abs(across))/.65)
}
function makeField(a:ContinentalAtlas,g:NonNullable<ContinentalAtlas['geology']>){
  const {width:w,height:h}=a,n=w*h
  const bed=structuralFrame(a.settings.seed)
  const plates=a.steps[a.steps.length-1].plates.map(p=>direction((p.x-.5)*TAU,(.5-p.y)*Math.PI))
  const bases:Float64Array[] = Array.from({length:8},()=>new Float64Array(n))
  const [bedPhase,dipRate,glacierEast,glacierNorth,normalX,normalY,normalZ,slipCenter]=bases
  const foldBase=new Float64Array(n),blockBase=new Float64Array(n),scarpBase=new Float64Array(n)
  const centerWarp=new Float64Array(n),centerGrain=new Float64Array(n),exposure=new Float64Array(n)
  const slopes=(a.settings.terrainVersion??0)>=9
  const fallEast=new Float64Array(n),fallNorth=new Float64Array(n),incision=new Float64Array(n),benchHeight=new Float64Array(n)
  const offsetSide=new Float32Array(n),offsetDown=new Float32Array(n),invLength=new Float32Array(n),curvature=new Float32Array(n)
  const leftArm=new Float32Array(n),rightArm=new Float32Array(n),mainBase=new Float64Array(n),branchBase=new Float64Array(n)
  const cellKm=Math.PI*radiusKm/h
  const lengthKm=Math.max(58,cellKm*.70)
  const cosLon=new Float64Array(w),sinLon=new Float64Array(w),cosLat=new Float64Array(h),sinLat=new Float64Array(h)
  for(let x=0;x<w;x++){const lon=TAU*((x+.5)/w-.5);cosLon[x]=Math.cos(lon);sinLon[x]=Math.sin(lon)}
  for(let y=0;y<h;y++){const lat=Math.PI*(.5-(y+.5)/h);cosLat[y]=Math.cos(lat);sinLat[y]=Math.sin(lat)}
  function grid(x:number,y:number){const row=mod(y,2*h);return (row<h?row:2*h-1-row)*w+mod(Math.floor(x+(row<h?0:w/2)),w)}
  function folds(across:number,along:number,i:number){
    // 층의 진행 방향은 유지하고 습곡 간격은 구조 위상에 따라 길어졌다 짧아진다.
    const phase=(bedPhase[i]+dipRate[i]*across)/39
    const u=TAU*phase+1.28*Math.sin(1.72*phase)+.76*Math.sin(along/34+bedPhase[i]/63)
    const ridge=Math.cos(u)
    return ridge+.27*(2*ridge*ridge-1)
  }
  const noise=(x:number,y:number,z:number,km:number,salt:number)=>regionNoise(x*(radiusKm/km),y*(radiusKm/km),z*(radiusKm/km),a.detailSeed+salt)
  function bendKm(x:number,y:number,z:number){return 35*noise(x,y,z,54,2103)+12*noise(x,y,z,24,117)}
  function erodibility(x:number,y:number,z:number){return noise(x,y,z,14,930)+.45*noise(x,y,z,7.5,721)}
  for(let i=0;i<n;i++){
    if(a.marine[i])continue
    const x=i%w,y=Math.floor(i/w),{lon,lat}=cellAngles(i,w,h),p=direction(lon,lat)
    const structure=structuralSection(bed,lon,lat)
    bedPhase[i]=radiusKm/11*structure.phase
    const bend=3.7*dot(p,bed.bend)+bed.phase,curve=.19*3.7*Math.cos(bend)
    const grad:Vec3=[bed.normal[0]+curve*bed.bend[0],bed.normal[1]+curve*bed.bend[1],bed.normal[2]+curve*bed.bend[2]]
    dipRate[i]=Math.sqrt(Math.max(0,dot(grad,grad)-dot(p,grad)**2))
    const z=a.steps[a.steps.length-1].elevation
    const cos=Math.max(.11,cosLat[y]),ex=Math.min(Math.floor(w/8),Math.max(1,Math.round(1/cos)))
    const ew=ex*cos*TAU/w,ns=Math.PI/h
    const dxx=(z[grid(x-ex,y)]+z[grid(x+ex,y)]-2*z[i])/(ew*ew)
    const dyy=(z[grid(x,y-1)]+z[grid(x,y+1)]-2*z[i])/(ns*ns)
    const dxy=(z[grid(x+ex,y-1)]-z[grid(x+ex,y+1)]-z[grid(x-ex,y-1)]+z[grid(x-ex,y+1)])/(4*ew*ns)
    // 대륙 골의 최대 양의 곡률에 수직으로 옛 빙하 골을 놓는다.
    const across=.5*Math.atan2(2*dxy,dxx-dyy)
    glacierEast[i]=Math.cos(across);glacierNorth[i]=Math.sin(across)
    let first=0,second=1,z1=-2,z2=-2
    for(let j=0;j<plates.length;j++){
      const v=dot(p,plates[j])
      if(v>z1){second=first;z2=z1;first=j;z1=v}else if(v>z2){z2=v;second=j}
    }
    const low=plates[Math.min(first,second)],high=plates[Math.max(first,second)]
    const fault=normalized(high[0]-low[0],high[1]-low[1],high[2]-low[2])
    normalX[i]=fault[0];normalY[i]=fault[1];normalZ[i]=fault[2]
    slipCenter[i]=radiusKm*dot(fault,p)
    centerWarp[i]=bendKm(...p);centerGrain[i]=erodibility(...p)
    exposure[i]=.62+.38*Math.exp(-g.coverDepthM[i]/.35)
    // 한칸 호수의 기슭까지는 저장량에서 구한 호저가 사면으로 이어진다. 그 접점에는 다른 골을 파지 않는다.
    let meetsLake=false
    for(let j=-1;slopes&&j<=1&&!meetsLake;j++){
      for(let k=-1;k<=1;k++)if(a.water[grid(x+k,y+j)]===2){meetsLake=true;break}
    }
    if(slopes&&!meetsLake){
      const eastM=(z[grid(x+ex,y)]-z[grid(x-ex,y)])*2400, northM=(z[grid(x,y-1)]-z[grid(x,y+1)])*2400
      const eastGrade=eastM/(ew*radiusKm),northGrade=northM/(ns*radiusKm),grade=Math.hypot(eastGrade,northGrade)
      if(grade>0){fallEast[i]=-eastGrade/grade;fallNorth[i]=-northGrade/grade}
      // 사면에 발달할 수 있는 골 깊이는 주변의 실제 기복과 표토 노출에 비례한다.
      incision[i]=Math.min(490,grade*lengthKm*.48)*exposure[i]*smooth(z[i]*4800/420)
      const random=(key:number)=>detailHash(x,y,key,a.detailSeed)
      offsetSide[i]=1.36*(random(1)-.5);offsetDown[i]=1.28*(random(2)-.5)
      invLength[i]=1/(lengthKm*(.68+.79*random(3)))
      curvature[i]=.78*(random(4)-.5)
      const arm=(q:number)=>q>.58?.58+.94*(q-.58)/.42:0
      leftArm[i]=arm(random(5));rightArm[i]=arm(random(6))
      mainBase[i]=hollow(offsetDown[i],offsetSide[i],curvature[i],0,0)
      branchBase[i]=hollow(offsetDown[i],offsetSide[i],curvature[i],leftArm[i],rightArm[i])
      const rock=g.lithology[i]
      // 층이 잘 드러나는 사암과 탄산염암의 절벽 턱. 이암에서는 단차가 낮아진다.
      const resistant=rock===4?1:rock===2?.78:rock===5?.30:0
      benchHeight[i]=Math.min(160,grade*lengthKm*.19)*resistant*exposure[i]
    }
    foldBase[i]=folds(centerWarp[i]*.5,0,i)
    blockBase[i]=faultShoulder(slipCenter[i]+centerWarp[i]);scarpBase[i]=scarp(slipCenter[i]+centerWarp[i])
  }
  function contribution(i:number,x:number,y:number,px:number,py:number,pz:number,d:Weights,warp:number,grain:number){
    if(a.marine[i])return 0
    const radial=px*cosLon[x]+pz*sinLon[x]
    const east=radiusKm*(-px*sinLon[x]+pz*cosLon[x]),north=radiusKm*(-radial*sinLat[y]+py*cosLat[y])
    const along=east*g.strikeEast[i]+north*g.strikeNorth[i],across=north*g.strikeEast[i]-east*g.strikeNorth[i]
    let height=0
    if(a.mountainRanges&&d.block>0)height+=d.block*mountainDetailM(a.mountainRanges,i,[px,py,pz])
    const intensity=.12+.88*smooth((warp+10)/25)
    const fold=Math.abs(g.foldReliefM[i])
    if(d.ridge>0)height+=intensity*d.ridge*1.25*fold*(folds(across+.5*warp,along,i)-foldBase[i])
    const offset=Math.abs(g.faultOffsetM[i])
    if(offset>.05){
      const dist=radiusKm*(px*normalX[i]+py*normalY[i]+pz*normalZ[i])+warp+2.3*Math.sin(along/23)
      height+=offset*(d.block*1.9*(faultShoulder(dist)-blockBase[i])+intensity*d.scarp*2.6*(scarp(dist)-scarpBase[i]))
    }
    if(g.glacialErosionM[i]>.05&&d.trough>0){
      const cross=east*glacierEast[i]+north*glacierNorth[i],length=-east*glacierNorth[i]+north*glacierEast[i]
      const distance=cross-3.4*Math.sin(length/17)-2*Math.sin(length/46)-.55*(warp-centerWarp[i])
      // 골 중심의 관측 고도를 기준으로 양옆 벽이 올라가다가 인접한 분수령으로 완만해진다.
      const width=4.8+.034*g.glacialErosionM[i],wall=troughWall(distance,width)
      const flank=.53+.47*Math.exp(-Math.abs(distance)/(width*4))
      const tributary=distance-.47*length-4*Math.sin(length/13)
      const branch=1-.44*(1-troughWall(tributary,width*.64))*smooth((65-Math.abs(length-20))/23)
      height+=d.trough*7.4*g.glacialErosionM[i]*wall*flank*branch
    }
    if(incision[i]>.05&&d.hollow>0){
      const down=(east*fallEast[i]+north*fallNorth[i])*invLength[i]+offsetDown[i]
      const side=(north*fallEast[i]-east*fallNorth[i]+.63*(warp-centerWarp[i]))*invLength[i]+offsetSide[i]
      const main=hollow(down,side,curvature[i],0,0)
      // 거친 행성 표본에서는 넓은 골만 읽는다. 가까워지면 같은 골에 지곡이 열린다.
      let cut=main-mainBase[i]
      if(d.tributary>0&&(leftArm[i]||rightArm[i]))
        cut+=d.tributary*(hollow(down,side,curvature[i],leftArm[i],rightArm[i])-main-branchBase[i]+mainBase[i])
      height-=d.hollow*incision[i]*cut
    }
    if(benchHeight[i]>.05&&d.bench>0){
      const phase=offsetSide[i],dip=.64+.85*g.dipDegrees[i]/55
      const contact=dip*(across+.40*(warp-centerWarp[i]))/lengthKm+phase
      const face=ledge(along/lengthKm,contact)-ledge(0,phase)
      height+=d.bench*benchHeight[i]*face
    }
    // 서로 다른 노출·절리 간격으로 생기는 사면의 작은 지맥은 구조대에서만 나타난다.
    height+=d.spurs*exposure[i]*(.8*fold+1.15*offset+2*g.glacialErosionM[i])*(grain-centerGrain[i])
    return height
  }
  return function reliefM(gx:number,gy:number,px:number,py:number,pz:number,d:Weights){
    const by=Math.floor(gy-.5),fy=smooth(gy-.5-by)
    // 극점에서는 수렴하는 경도 주소의 차이를 0으로 보낸다.
    const polar=smooth(Math.hypot(px,pz)*h*2/Math.PI)
    const warp=bendKm(px,py,pz),grain=d.spurs>0?erodibility(px,py,pz):0
    let result=0
    for(let j=0;j<2;j++){
      const row=mod(by+j,2*h),y=row<h?row:2*h-1-row,addr=gx-.5+(row<h?0:w/2)
      const bx=Math.floor(addr),fx=smooth(addr-bx),wy=j?fy:1-fy
      for(let k=0;k<2;k++){
        const x=mod(bx+k,w),weight=(k?fx:1-fx)*wy
        if(weight>0)result+=weight*contribution(y*w+x,x,y,px,py,pz,d,warp,grain)
      }
    }
    return polar*result
  }
}

export function landDetailWeight(waterFraction:number,baseHeight:number){
  return smooth((.40-waterFraction)/.34)*smooth(baseHeight*4800/220)
}
