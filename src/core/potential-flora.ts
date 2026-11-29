import { seasonAt,type ContinentalAtlas } from './continental.ts'
import { elevationMeters } from './abiotic-terrain.ts'
import { connectedHabitats } from './connected-habitats.ts'
import { lithologies,surfaceExposure } from './geologic-history.ts'
import { surfaceCover } from './habitat-surface.ts'
import { landBalance } from './balance.ts'
import { regionCell,regionRow,type regionPatch } from './region.ts'
import { gridNeighbors,mod } from './sphere.ts'

const unit=(x:number)=>Math.min(1,Math.max(0,x))
function rise(x:number,lo:number,hi:number){const t=unit((x-lo)/(hi-lo));return t*t*(3-2*t)}
function guild(id:string,name:string,color:[number,number,number],forms:string){return {id,name,color,forms}}
// 모두 가상 행성의 생활형 후보이다. 지의류·해조류는 지표와 해저 피복 비교를 위해 함께 둔다.
export const floraGuilds=[
  guild('tropical','열대 습윤 상록림',[65,115,83],'넓은 잎 상록 교목, 하층 양치류'),
  guild('temperate','온대 혼합림',[107,137,91],'낙엽 활엽 교목, 그늘 관목'),
  guild('boreal','냉대 침엽림',[82,114,101],'상록 침엽 교목, 월귤형 낮은 관목'),
  guild('savanna','계절 건조 개방림',[173,151,88],'성긴 교목, 포기형 벼과 풀'),
  guild('meadow','중습 초지',[152,160,98],'벼과 풀, 여러해살이 광엽 초본'),
  guild('scrub','건조 관목지',[177,142,104],'낮은 목본, 건생 다년초'),
  guild('sand','모래땅 초본',[205,178,123],'모래를 붙드는 포기풀, 땅속줄기 초본'),
  guild('gravel','자갈지 낮은 식생',[161,141,116],'돌 사이 성긴 초본, 낮은 관목'),
  guild('crevice','암반 균열 식생',[148,142,130],'균열 초본, 이끼·지의류 피복'),
  guild('carbonate','탄산염 암반 식생',[165,165,134],'석회질 틈의 초본, 얕은 토심의 관목'),
  guild('lava','용암 노출지 식생',[135,120,108],'암반 피복, 틈새 양치·초본'),
  guild('tundra','툰드라 식생',[152,157,136],'포복 왜성 관목, 사초·이끼'),
  guild('alpine','고산 초본',[167,173,125],'방석형 초본, 사면의 낮은 풀'),
  guild('wetland','내륙 습지 초본',[113,151,117],'사초 다발, 갈대형 정수 초본'),
  guild('riparian','담수변 관목림',[104,148,114],'물가 관목, 습윤 하층 초본'),
  guild('saltmarsh','염습지 초본',[141,164,129],'낮은 염생초, 염습지형 포기풀'),
  guild('dune','해안 사구 초본',[199,181,131],'사구 전면의 땅속줄기 풀'),
  guild('mangrove','맹그로브형 조간림',[80,128,102],'염수에 견디는 기근·지주근 교목'),
  guild('freshwater','담수 수초',[104,155,147],'얕은 호저의 침수·부엽 식물'),
  guild('seagrass','연안 해초',[80,147,139],'유연한 띠 모양 잎과 땅속줄기'),
  guild('seaweed','암반 부착 해조',[80,132,127],'얕은 암반에 붙는 대형 조류'),
  guild('bog','습윤 저지 이끼층',[135,151,121],'지속 습윤지의 이끼·사초'),
  guild('bare','저피복·식생 공백',[143,140,132],'노출 기질·얼음·어두운 수저'),
  guild('salineflat','내륙 염생 저지',[180,159,135],'염류 집적지의 성긴 염생초, 낮은 다육 관목'),
] as const

export type FloraSite={
  domain:number;elevationM:number;annualC:number;warmC:number;coldC:number;rain:number;moisture:number;
  exposure:number;coverM:number;rockName:string;fresh:number;coast:number;drainage:number;depthM:number;
  aspectWarmth:number;sand:number;gravel:number;tide:number;snow:number;slope:number;wind:number;
  fracture:number;carbonate:number;lava:number;glacial:number;rockBed:number;ponding:number;salineBasin:number
}
type Patch=ReturnType<typeof regionPatch>
export type FloraDetail={patch:Patch;index:number}

// 비교용 적합도다. 문헌의 종별 내성 한계나 실제 생장 확률을 뜻하지 않는다.
export function floraScores(s:FloraSite,out=new Float32Array(floraGuilds.length)){
  out.fill(0)
  if(s.domain){
    const light=1-rise(s.depthM,s.domain===1?1:4,s.domain===1?8:32)
    const liquid=rise(s.warmC,-1,8),productive=light*liquid
    if(s.domain===1)out[18]=productive*(1-.45*s.rockBed)*(1-.80*s.salineBasin)
    else{
      out[19]=productive*(1-s.rockBed)*(.55+.45*s.sand)
      out[20]=productive*s.rockBed
    }
    out[22]=1-productive+productive*(.15+(s.domain===1?.60*s.salineBasin:0))
    return out
  }
  const summer=rise(s.warmC,0,13),trees=rise(s.warmC,6,13)
  const mild=rise(s.annualC,-1,12),tropic=rise(s.coldC,9,18)
  const alpine=rise(s.elevationM,900,2800),cold=1-rise(s.warmC,6,16)
  const roots=rise(s.coverM,.015,.50),rock=s.exposure,dry=1-rise(s.moisture,.22,.58)
  const wet=rise(s.moisture,.35,.78),saturated=s.ponding
  const meadow=1-.73*rise(s.moisture,.39,.74)*roots
  const open=summer*(1-.87*s.snow)*(1-.92*s.tide)
  const woody=trees*(1-.96*s.snow)*(1-.96*s.tide)*(.15+.85*roots)*(1-.73*saturated)*(1-.20*s.wind*s.slope)
  const forest=woody*rise(s.moisture,.22,.57)
  out[0]=forest*tropic*rise(s.rain,.44,.70)
  out[1]=forest*mild*(1-tropic*.98)
  out[2]=forest*(1-rise(s.annualC,5,12))
  out[3]=woody*rise(s.annualC,10,22)*rise(s.moisture,.13,.37)*(1-rise(s.rain,.41,.66))
  out[4]=open*(.30+.70*roots)*rise(s.moisture,.16,.42)*meadow*(1-.68*saturated)
  out[5]=open*dry*(.30+.70*rise(s.coverM,.012,.25))*(1-.75*s.salineBasin)*(1-.36*rise(s.sand,.55,.88))
  out[6]=open*dry*s.sand*(.30+.70*rise(s.coverM,.04,.30))*(1-.55*s.coast)
  out[7]=open*dry*rise(s.gravel,.12,.66)*(.60+.40*rock)
  const fissure=rock*(.25+.75*s.fracture)*(.27+.73*summer)*(1-.94*s.snow)
  out[8]=fissure
  out[9]=fissure*s.carbonate*1.45
  out[10]=rock*s.lava*(.30+.70*wet)*(.18+.82*summer)*(1-s.snow)
  out[11]=(1-alpine)*cold*(1-s.snow)*(.37+.63*wet)*(.35+.65*rise(s.warmC,-2,7))
  out[12]=alpine*(1-rise(s.warmC,10,19))*(1-s.snow)*(.27+.73*rise(s.warmC,-3,7))*(.55+.45*wet)
  out[13]=open*saturated*(.30+.70*roots)*(1-.85*s.salineBasin)
  out[14]=trees*s.fresh*wet*(.28+.72*roots)*(1-.90*s.tide)*(1-.75*s.salineBasin)
  out[15]=summer*s.tide*(.35+.65*wet)*(1-.7*s.sand)
  out[16]=open*s.coast*rise(s.sand,.15,.75)*(1-saturated)*(.65+.35*s.drainage)
  out[17]=s.tide*tropic*(1-.8*s.sand)*(1-.85*rock)
  out[21]=open*saturated*(1-s.drainage)*wet*(1-.9*s.salineBasin)*(1-.7*tropic)
  const bare=Math.max(s.snow,rock*(1-.62*s.fracture)*(.75+.25*dry),dry*(1-.75*roots)*.73,
    s.gravel*s.slope*.65,s.salineBasin*(1-wet),1-rise(s.warmC,-5,4))
  out[22]=unit(bare)
  out[23]=open*s.salineBasin*(.28+.72*rise(s.moisture,.07,.34))
  for(let k=0;k<out.length;k++)out[k]=unit(out[k])
  return out
}

export function floraColor(scores:ArrayLike<number>,domain=0):[number,number,number]{
  let r=0,g=0,b=0,total=0
  for(let k=0;k<scores.length;k++){
    const w=scores[k]**3
    const c=k===22&&domain?(domain===2?[49,88,111]:[91,137,151]):floraGuilds[k].color
    total+=w;r+=w*c[0];g+=w*c[1];b+=w*c[2]
  }
  return total?[Math.round(r/total),Math.round(g/total),Math.round(b/total)]:floraGuilds[22].color
}

const fieldCache=new WeakMap<ContinentalAtlas,ReturnType<typeof formationFields>>()
function formationFields(a:ContinentalAtlas){
  const n=a.water.length,field=()=>new Float32Array(n),z=field(),amp=field(),fresh=field(),hollow=field()
  const east=field(),north=field(),sand=field(),gravel=field(),rockBed=field(),coast=field()
  const cover=surfaceCover(a),domain=cover.representative,w=a.width,h=a.height
  for(let i=0;i<n;i++)z[i]=elevationMeters(a.elevation[i])
  for(let i=0;i<n;i++){
    const row=Math.floor(i/w),x=i%w,latitude=Math.abs(1-2*(row+.5)/h)
    amp[i]=seasonAt(latitude,latitude,a.coast[i],w,0,0,true).temperature
    const kmY=20015/h,kmX=40030/w*Math.max(.025,Math.cos(latitude*Math.PI/2))
    const e=z[regionCell(a,x+1,row)],west=z[regionCell(a,x-1,row)]
    const no=z[regionCell(a,x,row-1)],s=z[regionCell(a,x,row+1)]
    // 동·북으로의 표고 증가량(m/km). 면적이 좁은 고위도에서 경도 간격을 보정한다.
    east[i]=(e-west)/(2*kmX);north[i]=(no-s)/(2*kmY)
    hollow[i]=Math.tanh(((e+west+no+s)/4-z[i])/160)
    const waterHead=(j:number)=>domain[j]===1?elevationMeters(a.spill[cover.lakeSource?.[j]??j]):elevationMeters(a.rivers.head[j])
    let access=domain[i]===1||a.rivers.active[i]&&!domain[i]?1:0,shoreCount=0,stones=0,clasts=0,sandShare=0
    function read(j:number){
      if(domain[j]===1||(a.rivers.active[j]&&domain[j]===0)){
        const above=Math.max(0,z[i]-waterHead(j))
        access=Math.max(access,(j===i?1:.48)*Math.exp(-above/100))
      }
      if(domain[j]===2&&a.margin){
        const m=a.margin;shoreCount++;stones+=m.rock[j];clasts+=m.gravel[j]
        sandShare+=Math.max(0,1-m.rock[j]-m.mud[j]-m.gravel[j])
      }
    }
    if(a.marine[i])read(i)
    else gridNeighbors(i,w,h,read,a.spherical)
    const mineral=lithologies[a.geology?.lithology[i]??0]
    coast[i]=a.marine[i]?1:(shoreCount?Math.exp(-Math.abs(z[i])/55):0)
    const seaside=shoreCount?coast[i]:0
    fresh[i]=access
    const coarse=unit(mineral.gravel+.1*unit(a.uplift[i])-.13*unit(a.sediment[i]))
    const grains=unit(1-mineral.fines-coarse)
    sand[i]=grains*(1-seaside)+(shoreCount?sandShare/shoreCount*seaside:0)
    gravel[i]=coarse*(1-seaside)+(shoreCount?clasts/shoreCount*seaside:0)
    rockBed[i]=surfaceExposure(a.geology?.coverDepthM[i]??.4)*(1-seaside)+(shoreCount?stones/shoreCount*seaside:0)
  }
  return {z,amp,east,north,hollow,fresh,coast,sand,gravel,rockBed,cover}
}
function fields(a:ContinentalAtlas){
  let f=fieldCache.get(a)
  if(!f){f=formationFields(a);fieldCache.set(a,f)}
  return f
}

// 세계 격자 중심과 세부 표본은 동일한 기후장을 읽는다. 물 경계는 지역 수면 판정을 따른다.
function siteAt(a:ContinentalAtlas,i:number,detail?:FloraDetail){
  const f=fields(a),geo=a.geology,p=detail?.patch,q=detail?.index??0
  const gx=p?(p.grid.left+q%p.grid.width+.5)/p.grid.density:i%a.width+.5
  const gy=p?(p.grid.top+Math.floor(q/p.grid.width)+.5)/p.grid.density:Math.floor(i/a.width)+.5
  const cell=p?regionCell(a,gx,gy):i
  const ids:number[]=[],weights:number[]=[]
  if(p){
    const y=Math.floor(gy-.5),fy=gy-.5-y
    for(let dy=0;dy<2;dy++){
      const row=regionRow(a,y+dy),xx=gx-.5+row.shift,b=Math.floor(xx),fx=xx-b
      for(let dx=0;dx<2;dx++){
        ids.push(row.y*a.width+mod(b+dx,a.width));weights.push((dx?fx:1-fx)*(dy?fy:1-fy))
      }
    }
  }
  const blend=(v:ArrayLike<number>)=>p?weights[0]*v[ids[0]]+weights[1]*v[ids[1]]+weights[2]*v[ids[2]]+weights[3]*v[ids[3]]:v[cell]
  const kind=p?.waterKind[q],domain=kind===undefined?f.cover.representative[cell]:kind===1?2:kind===0?0:1
  const z=p?elevationMeters(p.height[q]):f.z[cell],coarseZ=blend(f.z)
  const annualC=blend(a.temperature)+(Math.max(0,coarseZ)-Math.max(0,z))*landBalance.mountainCooling/4800
  const rain=blend(a.rain),amplitude=blend(f.amp),latitude=Math.sin(Math.PI*(.5-gy/a.height))
  const gxKm=40030/a.width*Math.max(.025,Math.abs(Math.cos(Math.PI*(.5-gy/a.height))))
  const northSign=p&&regionRow(a,Math.floor(gy)).shift!==0?-1:1
  const east=p?p.normalEast[q]*4800/gxKm:blend(f.east),north=p?northSign*p.normalNorth[q]*4800*a.height/20015:blend(f.north)
  const grade=Math.hypot(east,north),slope=rise(grade,1,33)
  const aspectWarmth=north/(grade+1)*latitude*slope
  const warmC=annualC+amplitude+2*aspectWarmth,coldC=annualC-amplitude
  const hollow=unit(.46+.45*blend(f.hollow)+(p?.32*Math.tanh((coarseZ-z)/80):0))
  const wind=unit(.43+.37*slope+.55*(.46-hollow))
  const originalCover=geo?blend(geo.coverDepthM):.40
  const coverM=originalCover*(p?Math.exp(.52*(hollow-.46)-.68*(slope-rise(Math.hypot(blend(f.east),blend(f.north)),1,33))):1)
  const exposure=surfaceExposure(coverM),permeability=geo?blend(geo.permeability):.35
  const fracture=geo?blend(geo.fracture):.15
  const rock=geo?.lithology[cell]??0,rockName=lithologies[rock].name
  const carbonate=p?weights.reduce((v,w,k)=>v+w*Number(geo?.lithology[ids[k]]===2),0):Number(rock===2)
  const lava=p?weights.reduce((v,w,k)=>v+w*unit(a.lava[ids[k]])*Number(geo?.lithology[ids[k]]===1),0):unit(a.lava[cell])*Number(rock===1)
  const glacial=geo?rise(blend(geo.glacialErosionM),4,52):0
  const drainage=unit(.08+.58*permeability+.34*slope+.22*(1-hollow))
  let fresh=blend(f.fresh),coast=blend(f.coast)
  if(p){
    // 한 수로 옆의 낮은 둔치와 같은 거리에 솟은 단구의 물 접근성이 갈린다.
    const near=p.proximity[q]/p.grid.density,landAbove=Math.max(0,z-elevationMeters(p.stage[q]))
    const stream=p.owner[q]>=0?Math.exp(-Math.max(0,near)*12-landAbove/12):0
    const lake=p.bank?.neighbor[q]??-1
    const lakeRim=lake>=0&&!a.marine[lake]?Math.exp(-Math.max(0,z-elevationMeters(a.spill[lake]))/5):0
    fresh=unit(Math.max(.48*fresh,stream,lakeRim))
    if(Math.abs(p.shoreLevel[q])<900)coast=Math.exp(-Math.abs(p.shoreLevel[q])/25)
    else if(domain===0)coast*=Math.exp(-Math.max(0,z)/40)
  }
  const sand=blend(f.sand),gravel=blend(f.gravel),rockBed=blend(f.rockBed)
  // 폐쇄호 저부가 깊어도 염류가 모일 수 있는 물가의 기준 높이는 호면이다.
  const outlet=a.outlet[cell]
  const salineBasin=domain!==2&&outlet>=0&&a.closed[outlet]?
    (1-rise(rain,.14,.36))*rise(warmC,0,11)*(.35+.65*hollow)*Math.exp(-Math.max(0,z-elevationMeters(a.spill[outlet]))/25):0
  const tide=coast*(1-rise(Math.abs(z),1,7))*(1-.8*rockBed)
  const moisture=unit(.87*rain+.26*fresh+.20*(hollow-.42)+.21*(.45-drainage)-.11*rise(warmC,18,35))
  const ponding=unit((.90*fresh+.72*rise(hollow,.51,.86)*rise(rain,.29,.66))*(1-.75*slope)*(1-.52*drainage))
  const snow=(1-rise(warmC,-3,6))*rise(rain,.055,.35)
  const waterCell=p?.bank?.neighbor[q]??-1
  let depthM=domain===2?Math.max(0,-(p?.bank&&waterCell>=0?p.bank.waterbed[q]:z)):0
  if(domain===1){
    const source=waterCell>=0?waterCell:f.cover.lakeSource?.[cell]??-1
    if(kind===3)depthM=Math.max(0,-(p!.bank?.floor[q]??0)+.22)
    else if(source>=0)depthM=Math.max(0,elevationMeters(a.spill[source])-(waterCell>=0?p!.bank!.waterbed[q]:z))
    else depthM=Math.max(0,elevationMeters(a.spill[cell])-z)
  }
  const site:FloraSite={domain,elevationM:z,annualC,warmC,coldC,rain,moisture,exposure,coverM,rockName,fresh,coast,
    drainage,depthM,aspectWarmth,sand,gravel,tide,snow,slope,wind,fracture,carbonate,lava,glacial,rockBed,ponding,salineBasin}
  let regionCellId=cell
  if(p&&f.cover.representative[cell]!==domain){
    let largest=-1
    for(let k=0;k<4;k++)if(f.cover.representative[ids[k]]===domain&&weights[k]>largest){regionCellId=ids[k];largest=weights[k]}
  }
  return {site,region:connectedHabitats(a).component[regionCellId]}
}

function landform(s:FloraSite){
  if(s.domain===2)return s.depthM>35?'빛이 적은 해저':s.rockBed>.5?'얕은 암반 해안':'얕은 연안 수저'
  if(s.domain===1)return s.depthM>8?'깊은 담수 수저':'얕은 담수 물가'
  if(s.snow>.65)return '지속 적설 가능지'
  if(s.tide>.38)return '조간대 저지'
  if(s.coast>.48&&s.sand>.46)return '모래 해안·사구 후보'
  if(s.lava>.34&&s.exposure>.40)return '용암질 노출지'
  if(s.carbonate>.5&&s.exposure>.55&&s.fracture>.25)return '탄산염 균열지·카르스트 후보'
  if(s.glacial>.45&&s.exposure>.45)return '빙식 암면'
  if(s.salineBasin>.20)return '건조한 폐쇄분지'
  if(s.ponding>.56)return '물 고임 저지·습지'
  if(s.warmC<11&&s.elevationM<1200)return '한랭 저지'
  if(s.elevationM>1700)return s.exposure>.63?'고산 암릉':'산지 사면'
  if(s.slope>.68&&s.exposure>.63)return '급사면·노출 암반'
  if(s.moisture<.30)return s.exposure>.66?'건조 암반':s.sand>.50?'내륙 모래지':'건조 자갈·관목지'
  if(s.fresh>.55)return '내륙 담수변'
  return s.slope>.30?'내륙 구릉':'내륙 평야·완사면'
}

export function potentialFloraAt(a:ContinentalAtlas,i:number,detail?:FloraDetail){
  const {site,region}=siteAt(a,i,detail)
  return {site,region,terrain:landform(site),scores:floraScores(site)}
}
const cache=new WeakMap<ContinentalAtlas,ReturnType<typeof createMap>>()
function createMap(a:ContinentalAtlas){
  const n=a.water.length,colors=new Uint8ClampedArray(n*3),primary=new Uint8Array(n)
  const bestSites=new Int32Array(floraGuilds.length).fill(-1),best=new Float32Array(floraGuilds.length).fill(.20)
  let strongBareLand=-1,bestBareLand=.50
  const scores=new Float32Array(floraGuilds.length)
  for(let i=0;i<n;i++){
    const {site}=siteAt(a,i)
    floraScores(site,scores)
    let first=0
    for(let k=0;k<scores.length;k++){
      if(scores[k]>scores[first])first=k
      if(scores[k]>best[k]){bestSites[k]=i;best[k]=scores[k]}
    }
    if(site.domain===0&&scores[22]>bestBareLand){strongBareLand=i;bestBareLand=scores[22]}
    primary[i]=first
    colors.set(floraColor(scores,site.domain),3*i)
  }
  // 심해까지 포함하는 범례에서 육상의 암릉·빙설도 바로 탐색할 수 있는 대표를 택한다.
  if(strongBareLand>=0)bestSites[22]=strongBareLand
  return {colors,primary,bestSites}
}
export function potentialFlora(a:ContinentalAtlas){
  let result=cache.get(a)
  if(!result){result=createMap(a);cache.set(a,result)}
  return result
}
