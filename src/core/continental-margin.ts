import type { Settings } from './types.ts'
import type { buildCrust } from './tectonics.ts'
import { angles, cellAngles, cellAt, direction, gridNeighbors, normalized } from './sphere.ts'
import { lithologies } from './geologic-history.ts'

const unit=(x:number)=>Math.min(1,Math.max(0,x))
const smooth=(x:number)=>{const t=unit(x);return t*t*(3-2*t)}
const coastNames=['모래 해변','자갈 해변','조간대 갯벌','암벽 해안'] as const
type Crust=ReturnType<typeof buildCrust>

/** 육지로 막히기 전까지 바람이 해면 위를 지나오는 거리. 격자 간격을 km로 환산한다. */
function openWaterFetch(i:number,land:number,marine:Uint8Array,w:number,h:number){
  const a=cellAngles(i,w,h),b=cellAngles(land,w,h)
  const sea=direction(a.lon,a.lat),dry=direction(b.lon,b.lat)
  const coast=normalized(sea[0]+dry[0],sea[1]+dry[1],sea[2]+dry[2]),{lat,lon}=angles(coast)
  const east=direction(lon+Math.PI/2,0),north=direction(lon,lat+Math.PI/2),step=Math.min(35,20015/h*.45)
  let exposed=0
  for(let k=0;k<12;k++){
    const angle=k*Math.PI/6,ax=Math.cos(angle),ay=Math.sin(angle)
    const tx=east[0]*ax+north[0]*ay,ty=east[1]*ax+north[1]*ay,tz=east[2]*ax+north[2]*ay
    let length=0
    for(let d=step;d<=360+step/2;d+=step){
      const c=Math.cos(d/6371),s=Math.sin(d/6371),p=angles([c*coast[0]+s*tx,c*coast[1]+s*ty,c*coast[2]+s*tz])
      if(!marine[cellAt(p.lon,p.lat,w,h)])break
      length=Math.min(d,360)
    }
    exposed+=length/360
  }
  return exposed/12
}

export function marginDepth(distanceKm:number,shelfKm:number,abyssM:number){
  const shelf=unit(distanceKm/shelfKm)
  const slopeWidth=70+.32*shelfKm
  const upper=145*shelf*(.52+.48*shelf)
  return upper+(abyssM-145)*smooth((distanceKm-shelfKm)/slopeWidth)
}

export function coastalShares(rock:number,gravel:number,mud:number){
  return [Math.max(0,1-rock-gravel-mud),gravel,mud,rock]
}

/** 유출 격자 합을 기준 256×128 격자의 유역 면적당 양으로 환산한다. */
export function coastalSupplyIndex(runoff:number,cells:number){
  return unit(Math.log1p(runoff*32768/cells)/3.5)
}

export type ContinentalMargin=ReturnType<typeof buildContinentalMargin>

/** 기준 조위에서 생성한 해저. 육상 유역 유출량은 해안의 장기 토사 공급을 나타내는 대리값이다. */
export function buildContinentalMargin(s:Settings,crust:Crust,runoff:Float64Array){
  const {width:w,height:h}=s,n=w*h,{marine,elevation,geology}=crust
  const field=()=>new Float32Array(n)
  const km=new Float64Array(n).fill(Infinity),origin=new Int32Array(n).fill(-1)
  const shoreward=new Int32Array(n).fill(-1)
  const seaward=field(),shelfKm=field(),rock=field(),gravel=field(),mud=field(),canyonM=field(),fetch=field(),activity=field(),supply=field()
  const land=new Int32Array(n).fill(-1),xyz=new Float64Array(3*n)
  for(let i=0;i<n;i++){
    const {lat,lon}=cellAngles(i,w,h)
    xyz.set(direction(lon,lat),3*i)
  }
  function distance(i:number,j:number){
    const a=i*3,b=j*3
    return 12742*Math.asin(Math.min(1,.5*Math.hypot(xyz[a]-xyz[b],xyz[a+1]-xyz[b+1],xyz[a+2]-xyz[b+2])))
  }
  const queue:number[]=[],pending=new Uint8Array(n),coasts:number[]=[]
  for(let i=0;i<n;i++)if(marine[i]){
    let relief=0,load=0,coarse=0,sediment=0,fracture=0,count=0
    gridNeighbors(i,w,h,j=>{
      if(marine[j])return
      const d=distance(i,j)
      if(d*.5<km[i]){km[i]=d*.5;land[i]=j}
      relief+=Math.max(0,elevation[j])*4800/Math.max(1,d)
      load+=Math.max(0,runoff[j]);sediment+=crust.sediment[j]
      if(geology){coarse+=lithologies[geology.lithology[j]].gravel;fracture+=geology.fracture[j]}
      count++
    },true)
    if(!count)continue
    const exposed=openWaterFetch(i,land[i],marine,w,h)
    const ledge=smooth(relief/count/3.5),loose=unit(sediment/count/2.7)
    const loadIndex=coastalSupplyIndex(load,n)
    const active=unit(.46*crust.uplift[i]+.64*fracture/count+.28*ledge)
    const bedrock=unit(.83*ledge+.47*active+.33*exposed-.40*loose-.18*loadIndex)
    const fines=unit(1.20-1.90*exposed+.38*loadIndex+.20*loose-.68*ledge)*(1-bedrock)
    const clasts=unit(.03+.92*coarse/count+.61*ledge+.45*exposed-.34*loose)*(1-bedrock-fines)
    fetch[i]=exposed;activity[i]=active;supply[i]=loadIndex;rock[i]=bedrock;mud[i]=fines;gravel[i]=clasts
    shelfKm[i]=30+190*(1-active)**2+90*loose+85*loadIndex
    origin[i]=i;queue.push(i);pending[i]=1;coasts.push(i)
  }
  // 해협 너머로 육지를 가로질러 전파하지 않고, 구면 이웃 간 거리를 누적한다.
  for(let k=0;k<queue.length;k++){
    const i=queue[k];pending[i]=0
    gridNeighbors(i,w,h,j=>{
      if(!marine[j]||land[j]>=0||km[j]<=km[i])return
      const next=km[i]+distance(i,j)
      if(next>=km[j]-1e-6)return
      km[j]=next;origin[j]=origin[i];shoreward[j]=i
      if(!pending[j]){pending[j]=1;queue.push(j)}
    },true)
  }
  for(let i=0;i<n;i++)if(marine[i]&&origin[i]>=0){
    const c=origin[i]
    seaward[i]=km[i]
    if(c!==i){shelfKm[i]=shelfKm[c];activity[i]=activity[c];supply[i]=supply[c];rock[i]=rock[c];mud[i]=mud[c];gravel[i]=gravel[c];fetch[i]=fetch[c]}
  }
  // 서로 다른 만에서 자란 대륙붕이 외해에서 만나는 자리에 급격한 폭 경계가 생기지 않게 한다.
  for(let pass=0;pass<2;pass++){
    const previous=shelfKm.slice()
    for(let i=0;i<n;i++)if(marine[i]&&land[i]<0){
      let sum=previous[i]*3,weight=3
      gridNeighbors(i,w,h,j=>{if(marine[j]){sum+=previous[j];weight++}},true)
      shelfKm[i]=sum/weight
    }
  }
  const sourceBed=elevation.slice(),waterDepth=field()
  for(let i=0;i<n;i++)if(marine[i]&&origin[i]>=0){
    const inherited=Math.max(.15,-sourceBed[i]*5500),abyss=1300+.70*inherited
    const regional=marginDepth(km[i],shelfKm[i],abyss)
    const original=smooth((km[i]-shelfKm[i]-120)/490)
    waterDepth[i]=Math.max(.15,regional*(1-original)+inherited*original)
  }
  // 큰 토사 유입과 좁고 급한 대륙사면이 겹치는 하구에서만 연결된 해저 골을 낸다.
  for(const start of coasts){
    if(supply[start]<.34||activity[start]<.23)continue
    let i=start
    for(let step=0;step<2*h;step++){
      const reach=km[i]/shelfKm[i]
      const cut=(50+265*activity[start])*supply[start]*smooth(reach/.65)*(1-smooth((reach-1.2)/1.2))
      canyonM[i]=Math.max(canyonM[i],cut)
      if(reach>=2.4)break
      let best=-1,grade=0
      gridNeighbors(i,w,h,j=>{
        if(!marine[j]||km[j]<=km[i]||waterDepth[j]<=waterDepth[i])return
        const g=(waterDepth[j]-waterDepth[i])/Math.max(1,distance(i,j))
        if(g>grade){grade=g;best=j}
      },true)
      if(best<0)break
      i=best
    }
  }
  const sites:Record<string,number>={}
  const scores=[-Infinity,-Infinity,-Infinity,-Infinity]
  for(const i of coasts){
    const shares=coastalShares(rock[i],gravel[i],mud[i])
    for(let k=0;k<4;k++)if(shares[k]>.32&&shares[k]>scores[k]&&shares[k]>=Math.max(...shares)){
      scores[k]=shares[k];sites[coastNames[k]]=i
    }
  }
  let slopeScore=0,canyonScore=0
  for(let i=0;i<n;i++)if(marine[i]&&origin[i]>=0){
    elevation[i]=-(waterDepth[i]+canyonM[i])/5500
    const slope=(1-Math.abs(km[i]-shelfKm[i]-70)/70)*(1+activity[i])
    if(slope>slopeScore){slopeScore=slope;sites['대륙사면']=i}
    if(canyonM[i]>canyonScore&&canyonM[i]>30){canyonScore=canyonM[i];sites['해저 협곡']=i}
  }
  return {seaward,shelfKm,land,origin,shoreward,rock,gravel,mud,canyonM,fetch,sites}
}

/** 조위 부근의 단면을 조정한다. 외해와 육상 격자 중심, 호수 분수령의 원래 높이는 고정한다. */
export function foreshoreBed(relief:number,rock:number,mud:number,gravel:number,interior:number,regionalGrade:number){
  const range=24+65*mud+18*rock
  const normalized=Math.abs(relief)/range
  if(normalized>=1)return relief
  // 양의 단조 유리함수로 조간대 부근만 완만하거나 급하게 하고 바깥 끝의 도함수는 1로 잇는다.
  const sand=Math.max(0,1-rock-mud-gravel)
  const targetGrade=.35*mud+8*sand+20*gravel+38*rock
  const ratio=Math.min(65,Math.max(.10,targetGrade/Math.max(.1,regionalGrade)))
  const slope=1+interior*(ratio-1)
  const left=1-normalized
  return relief/(1+(1/Math.max(.10,slope)-1)*left*left)
}

export function coastMaterial(rock:number,gravel:number,mud:number,grain:number,chip:number){
  const sand=Math.max(0,1-rock-gravel-mud)
  const pebble=(chip>.17?13:chip<-.16?-11:0)*gravel
  const texture=grain*(9*sand+16*gravel+6*mud+13*rock)+pebble
  return [187*sand+147*gravel+127*mud+105*rock+texture,
    172*sand+144*gravel+126*mud+109*rock+texture,
    137*sand+132*gravel+108*mud+105*rock+texture*.86]
}

