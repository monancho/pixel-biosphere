import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { EARTH_PLANET } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { PlanetModel } from '../src/core/planet-model.ts'

const [file,...seeds]=process.argv.slice(2)
if(!file||!seeds.length)throw Error('새 출력 파일과 검사할 시드가 필요합니다.')
const samples=[]
for(const seed of seeds){
  const a=continentalAtlas({...EARTH_PLANET,width:64,height:32,seed})
  const model=new PlanetModel(a,{soilFeedback:true,sandFeedback:true})
  const opening=model.inventory(),soil=model.soilFeedback
  const worst={water:0,salt:0,solid:0,soilMm:0},n=a.water.length
  for(let day=1;day<=360;day++){
    const f=model.step()
    worst.water=Math.max(worst.water,Math.abs(f.budget.waterResidual)/opening.water)
    worst.salt=Math.max(worst.salt,Math.abs(f.budget.saltResidual)/opening.salt)
    worst.solid=Math.max(worst.solid,Math.abs(f.planet.sedimentResidual)/opening.sediment)
    worst.soilMm=Math.max(worst.soilMm,soil.maxResidualMm)
    assert.equal(model.sandFeedback.day,day)
    for(let i=0;i<n;i++){
      assert.ok(soil.upperMm[i]>=-1e-10&&soil.upperMm[i]<=soil.upperCapacityMm[i]+1e-10)
      assert.ok(soil.lowerMm[i]>=-1e-10&&soil.lowerMm[i]<=soil.lowerCapacityMm[i]+1e-10)
      assert.ok(model.state.grains.minerals.bed[i*3+1]>=0&&Number.isFinite(model.sandFeedback.windBedChangeM[i]))
    }
  }
  assert.ok(worst.water<1e-10&&worst.salt<1e-10&&worst.solid<1e-10&&worst.soilMm<1e-8)
  assert.ok(model.sandFeedback.cumulativeMovedM3>0)
  samples.push({seed,width:a.width,height:a.height,days:model.state.day,worst,movedM3:model.sandFeedback.cumulativeMovedM3})
}
writeFileSync(file,JSON.stringify(samples,null,2),{flag:'wx'})
