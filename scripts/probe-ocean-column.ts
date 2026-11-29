import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { EARTH_PLANET } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { transect } from '../src/core/abiotic-terrain.ts'
import { PlanetModel } from '../src/core/planet-model.ts'
import { advanceSwell,breakingFraction,oceanHour,readOceanHour,waveBuffers } from '../src/core/ocean-column.ts'
import { cellAngles,cellAt } from '../src/core/sphere.ts'

const [destination,seed='솔바람',widthText='256']=process.argv.slice(2)
if(!destination)throw Error('측정 결과를 쓸 JSON 경로가 필요합니다.')
const width=Number(widthText),atlas=continentalAtlas({...EARTH_PLANET,seed,width,height:width/2})
const run=new PlanetModel(atlas),control=new PlanetModel(atlas),t=run.terrain
const cell=transect(atlas,t)['하구']
assert(cell>=0&&atlas.marine[cell],'바다와 연결된 하구가 필요합니다.')
// 외부에서 더한 담수의 양은 처음 저장량의 25%로 두고 두 실험에 같은 대기를 가한다.
const addedWater=run.state.channel[cell]*.25
run.state.channel[cell]+=addedWater
const stable=[run,control].map(model=>model.step(true,{wind:{east:0,north:0}}))
const records=stable.map(frame=>frame.planet!.hours.map((hour,k)=>{
  const sample=frame.planet!.oceanHours![k]
  return {hour:k*3,upperSalt:hour.salinity[cell],lowerSalt:sample.deepSalinity[cell],upperTemp:hour.seaTemp[cell],lowerTemp:sample.deepTemperature[cell],upperDepth:sample.surfaceDepth[cell],lowerDepth:sample.deepDepth[cell]}
}))
assert(records[0][0].upperSalt<records[1][0].upperSalt)
assert.equal(records[0][0].lowerSalt,records[1][0].lowerSalt)
const deltaAtDayEnd=records[0][8].lowerSalt-records[1][8].lowerSalt
assert(deltaAtDayEnd<0)

// 고정된 외해 12초 너울만 투입한다. 바람 및 해류는 0으로 유지한다.
const state=new PlanetModel(atlas).state.ocean!,height=atlas.height,n=atlas.marine.length
let source=-1
for(let i=Math.floor(height*.45)*width;i<Math.ceil(height*.55)*width;i++){
  const j=t.east[i]
  if(atlas.marine[i]&&atlas.marine[j]&&[t.east[j],t.north[j],t.south[j]].every(neighbor=>atlas.marine[neighbor])){source=i;break}
}
assert(source>=0)
const target=t.east[source],winds=new Float32Array(n),ice=new Float64Array(n),scratch=waveBuffers(n)
state.wave[4*source]=4;state.periodMoment[4*source]=4*12
const wave=[]
for(let step=0;step<=8;step++){
  const sample=oceanHour(n)
  readOceanHour(sample,target,state,t.area[target],1000,20,0,0)
  wave.push({hour:3*step,sourceHeight:Math.sqrt(state.wave[4*source]),targetHeight:sample.swellHeight[target],period:sample.swellPeriod[target],east:sample.swellEast[target],driftE:sample.driftEast[target],breakingAtHalfMetre:breakingFraction(sample.swellHeight[target],.5),breakingAtTenMetres:breakingFraction(sample.swellHeight[target],10)})
  if(step<8)advanceSwell(state,t,atlas.marine,winds,winds,ice,width,height,scratch)
}
assert(wave[1].targetHeight>0&&wave[1].period>11.99&&wave[1].period<12.01&&wave[1].east===1)
assert(wave[1].breakingAtHalfMetre>wave[1].breakingAtTenMetres)
const cross=new PlanetModel(atlas),velocity={east:0,north:4}
cross.state.ocean!.wave[4*source]=4;cross.state.ocean!.periodMoment[4*source]=48
const crossing=cross.step(true,{wind:velocity}),hours=crossing.planet!.oceanHours!
const sourcePosition=cellAngles(target,width,height)
let {lat,lon}=sourcePosition,eastM=0,northM=0
const trajectory=[{hour:0,eastM,northM,lat,lon,cell:target}],earthRadiusM=6371000
for(let k=0;k<8;k++){
  // 3시간 모델 유속을 시간 선형 보간해 10분마다 구면 위의 입자 위치를 적분한다.
  for(let sub=0;sub<18;sub++){
    const i=cellAt(lon,lat,width,height),w=(sub+.5)/18
    const dx=600*((1-w)*hours[k].driftEast[i]+w*hours[k+1].driftEast[i])
    const dy=600*((1-w)*hours[k].driftNorth[i]+w*hours[k+1].driftNorth[i])
    lon+=dx/(earthRadiusM*Math.cos(lat));lat+=dy/earthRadiusM;eastM+=dx;northM+=dy
  }
  trajectory.push({hour:(k+1)*3,eastM,northM,lat,lon,cell:cellAt(lon,lat,width,height)})
}
const k=1,observed=hours[k],fixed={hour:k*3,cell:target,geometricDepthM:t.depth[target],windE:crossing.east[target],windN:crossing.north[target],
  waveE:observed.swellEast[target],waveN:observed.swellNorth[target],heightM:observed.swellHeight[target],periodS:observed.swellPeriod[target],
  currentE:crossing.planet!.currentEast[target],currentN:crossing.planet!.currentNorth[target],driftE:observed.driftEast[target],driftN:observed.driftNorth[target]}
assert(fixed.waveE>.9&&fixed.windE===0&&fixed.windN===4&&trajectory[8].northM>0)
writeFileSync(destination,JSON.stringify({seed,width,height,day:1,cell,addedWater,forcing:{east:0,north:0},freshwater:records[0],control:records[1],lowerSalinityResponse24h:deltaAtDayEnd,ledger:stable[0].planet!.oceanLedger,waterBudget:stable[0].budget,energyResidual:stable[0].planet!.energy!.localResidual,remoteSwell:{source,target,sourceHeightM:2,sourcePeriodS:12,wave},crossWind:{fixed,trajectory}},null,2)+'\n')
