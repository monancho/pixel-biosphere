import { existsSync,mkdirSync,mkdtempSync,renameSync,writeFileSync,appendFileSync } from 'node:fs'
import { dirname,join,resolve } from 'node:path'
import { DAYS_PER_YEAR,EARTH_PLANET } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { lithologies } from '../src/core/geologic-history.ts'
import { PlanetModel } from '../src/core/planet-model.ts'
import { transect } from '../src/core/abiotic-terrain.ts'
import { cellAngles } from '../src/core/sphere.ts'
import { waterSample } from '../src/core/water-reading.ts'

const [seed,destination]=process.argv.slice(2)
if(!seed||!destination)throw Error('사용법: node scripts/export-abiotic-year.mjs 행성시드 새출력폴더')
const target=resolve(destination)
if(existsSync(target))throw Error('출력할 새 폴더를 지정해 주세요.')
mkdirSync(dirname(target),{recursive:true})
const folder=mkdtempSync(join(dirname(target),'.abiotic-year-'))
const a=continentalAtlas({...EARTH_PLANET,seed}),m=new PlanetModel(a),t=m.terrain
const n=a.width*a.height,sites=transect(a,t)
const siteIds=new Map()
for(const [name,cell] of Object.entries(sites)){
  const names=siteIds.get(cell)??[];names.push(name);siteIds.set(cell,names)
}
const fmt=(v,places=3)=>Number.isFinite(v)?String(Number(v.toFixed(places))):''
const mean=(sum,count,places=3)=>count?fmt(sum/count,places):''
const labels=['month','cell','air_c_mean','air_c_min','air_c_max','air_rh_pct','rain_mm','snowfall_mm','snowcover_days','frost_days','soil_days','soil_pct','ground_mm','sea_days','sea_surface_c','sea_ice_fraction','liquid_days','salt_g_kg','brine_days','bed_change_mm_end','water_kind_end','outlet_end']
const fields=['temp','min','max','humidity','rain','snow','covered','frost','land','soil','ground','sea','sst','ice','liquid','salt','brine']
const monthSize=30,bins=Object.fromEntries(fields.map(k=>[k,new Float64Array(n)]))
const header=labels.join(',')+'\n',all=join(folder,'월별-전격자.csv'),picked=join(folder,'월별-기준지점.csv')
writeFileSync(all,header);writeFileSync(picked,'site,'+header)
const subdaily=join(folder,'월말-기준지점-3시간.csv')
writeFileSync(subdaily,'site,cell,day,hour,air_c,cloud_fraction,direct_w_m2,diffuse_w_m2,visibility_km,water_kind,depth_m,tide_m,salt_g_kg,sea_surface_c,ice_fraction,swell_m\n')
const grid=['cell,lon_deg,lat_deg,bedrock_type,regolith_m,permeability_index,elevation_m,slope_deg,downhill_deg,coast_km,water_kind_initial,outlet_initial']
for(let i=0;i<n;i++){
  const {lon,lat}=cellAngles(i,a.width,a.height)
  grid.push([i,fmt(lon*180/Math.PI,6),fmt(lat*180/Math.PI,6),lithologies[a.geology.lithology[i]].name,fmt(a.geology.coverDepthM[i],5),fmt(a.geology.permeability[i],5),fmt(t.elevation[i]),fmt(t.slope[i]),fmt(t.aspect[i]),fmt(t.coastKm[i]),a.water[i],a.outlet[i]].join(','))
}
writeFileSync(join(folder,'형성-격자.csv'),grid.join('\n')+'\n')
const maxResidual={water:0,salt:0,sediment:0};let monthlyRows=0
for(let day=1;day<=DAYS_PER_YEAR;day++){
  if((day-1)%monthSize===0){for(const v of Object.values(bins))v.fill(0);bins.min.fill(Infinity);bins.max.fill(-Infinity)}
  const monthEnd=day%monthSize===0,f=m.step(monthEnd),s=m.state
  maxResidual.water=Math.max(maxResidual.water,Math.abs(f.budget.waterResidual))
  maxResidual.salt=Math.max(maxResidual.salt,Math.abs(f.budget.saltResidual))
  maxResidual.sediment=Math.max(maxResidual.sediment,Math.abs(f.planet.sedimentResidual))
  const coast=s.thermal.coast.marine,route=s.route
  for(let i=0;i<n;i++){
    const temperature=f.temperature[i]
    bins.temp[i]+=temperature;bins.min[i]=Math.min(bins.min[i],temperature);bins.max[i]=Math.max(bins.max[i],temperature)
    bins.frost[i]+=Number(temperature<0);bins.humidity[i]+=f.humidity[i];bins.rain[i]+=f.rain[i];bins.snow[i]+=f.snowfall[i]
    if(!coast[i]&&route.water[i]!==2){
      bins.land[i]++;bins.soil[i]+=f.soil[i];bins.ground[i]+=f.ground[i]
      bins.covered[i]+=Number(f.snow[i]>=1)
    }
    if(coast[i]){bins.sea[i]++;bins.sst[i]+=s.sst[i];bins.ice[i]+=s.ice[i]}
    const liquid=s.channel[i]+s.tidalStore[i]
    if((coast[i]||route.water[i]===2||route.rivers.active[i]||s.tidalStore[i]>0)&&liquid/t.area[i]>1e-8){
      const salt=(s.salt[i]+s.tidalSalt[i])/liquid
      bins.liquid[i]++;bins.salt[i]+=salt;bins.brine[i]+=Number(salt>44)
    }
  }
  if(day%monthSize)continue
  const p=f.planet,stationsAtlas=p.routing??a,instant=[]
  for(const [label,i] of Object.entries(sites)){
    const marine=!!(stationsAtlas.marine??a.marine)[i],kind=marine?1:stationsAtlas.water[i]
    const water=marine||kind===2||stationsAtlas.rivers.active[i]||p.grains.tidalConnected[i]
    for(const [k,h] of p.hours.entries()){
      const hour=3*k,air=p.atmosphereHours[k],ocean=p.oceanHours[k],value=waterSample(f,i,hour)
      instant.push([label,i,day,hour,fmt(h.surfaceAir[i]),fmt(h.cloud[i],5),fmt(air.directHorizontal[i]),fmt(air.diffuseHorizontal[i]),
        fmt(air.visibilityM[i]/1000),kind,water?fmt(p.sections[k].depth[i],5):'',marine||p.grains.tidalConnected[i]?fmt(h.tide[i],5):'',
        water&&value.valid?fmt(value.salinity,5):'',marine?fmt(h.seaTemp[i]):'',marine?fmt(ocean.iceCover[i],5):'',marine?fmt(ocean.swellHeight[i],5):''].join(','))
    }
  }
  appendFileSync(subdaily,instant.join('\n')+'\n')
  const rows=[],stations=[]
  for(let i=0;i<n;i++){
    const row=[day/monthSize,i,mean(bins.temp[i],monthSize),fmt(bins.min[i]),fmt(bins.max[i]),mean(bins.humidity[i],monthSize),
      fmt(bins.rain[i]),fmt(bins.snow[i]),bins.covered[i],bins.frost[i],bins.land[i],mean(bins.soil[i],bins.land[i]),mean(bins.ground[i],bins.land[i]),
      bins.sea[i],mean(bins.sst[i],bins.sea[i]),mean(bins.ice[i],bins.sea[i],5),bins.liquid[i],mean(bins.salt[i],bins.liquid[i],5),
      bins.brine[i],fmt(f.planet.bedChange[i]*1000),coast[i]?1:route.water[i],route.outlet[i]].join(',')
    rows.push(row)
    for(const name of siteIds.get(i)??[])stations.push(name+','+row)
  }
  appendFileSync(all,rows.join('\n')+'\n');appendFileSync(picked,stations.join('\n')+'\n');monthlyRows+=rows.length
  console.log(seed+' · '+day+' / '+DAYS_PER_YEAR+'일')
}
const manifest={seed,terrainVersion:a.settings.terrainVersion,width:a.width,height:a.height,seaRatio:a.settings.seaRatio,baseTemp:a.settings.baseTemp,
  days:DAYS_PER_YEAR,monthDays:monthSize,monthlyRows,sites,maxAbsoluteDailyBudgetResidual:maxResidual,
  rules:{grid:'cell = y × width + x, 경위도는 격자 중심, 고도는 평균 해면 기준 m. 해안 거리는 형성 당시 해안까지 격자 호를 합한 km.',
  waterKind:'0 육지, 1 바다, 2 호수, 3 하천. outlet은 하류를 따라간 최종 격자 주소.',
  time:'자연 강우로 돌린 첫 360일. 기온·습도·토양수분·지하수·해수온·해빙·염분은 일 마감 표본의 월 통계. 기온 최저·최고는 일 마감 온도 30개의 범위. 비·눈은 30일 누계 수량 mm.',
  valid:'토양·지하수와 적설일은 육지·하천, 해수온·해빙은 해양일, 염분은 액체가 있는 수역에서만 집계. 해당 일수 0이면 평균은 빈 필드. 해빙은 면적비 0–1.',
  counts:'snowcover_days는 육지 적설 수량이 1 mm 이상인 일수, frost_days는 일 마감 기온이 0°C 미만인 일수. brine_days는 액체 물 kg당 소금 44 g 초과 일수.',
  subdaily:'월말마다 기준지점의 0~24시 아홉 원표본. direct/diffuse는 수평면 단파복사 W/m², 시정은 km, 수심·너울은 m, tide는 바다에서 평균면 기준 조위, 조간대에서 조석에 의한 추가 수심 m. 유효 수역에만 염분을 기록한다. 월말 12일의 조석 표본으로 연중 침수 지속시간을 단정할 수 없다.',
  limits:'지하수는 면적당 저장 수량 mm, 토양 수분은 모형 저장용량 대비 %, 암석 투수성은 상대 지수. 한 해의 모형 관측이며 장기 기후평년과 토양 화학·생물 관측은 별도 자료가 필요하다.'}}
writeFileSync(join(folder,'설명.json'),JSON.stringify(manifest,null,2)+'\n')
renameSync(folder,target)
