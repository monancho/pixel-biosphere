import assert from 'node:assert/strict'
import test from 'node:test'
import { continentalAtlas } from '../src/core/continental.ts'
import { EARTH_PLANET } from '../src/core/balance.ts'
import { feedbackExperiment } from '../src/core/feedback-experiment.ts'
import { PlanetModel } from '../src/core/planet-model.ts'
const atlas=continentalAtlas({...EARTH_PLANET,width:64,height:32})
test('동일 강우 네 조건의 유출과 실제 하상 변화를 분리하고 하곡 통과 체적을 기록한다',()=>{
  const work=feedbackExperiment(atlas)
  let part=work.next()
  while(!part.done)part=work.next()
  const r=part.value
  assert.equal(r.runs.length,4)
  const baseline=r.runs[0].rows[13],soil=r.runs[1].rows[13],both=r.runs[3].rows[13]
  assert.notEqual(baseline.sourceMm,soil.sourceMm)
  assert.notEqual(soil.sourceMm,both.sourceMm)
  assert.equal(soil.windBedMm,0)
  assert.ok(r.runs[3].rows.some(row=>row.windVolumeM3>0))
  assert.ok(Object.keys(r.stages).length>0)
  for(const k of Object.keys(r.stages)){
    assert.equal(r.throughM3[+k].length,18)
    assert.ok(r.throughM3[+k].every(v=>v>=0&&Number.isFinite(v)))
  }
  for(const run of r.runs)assert.ok(Math.max(run.maxWaterRelative,run.maxSaltRelative,run.maxSolidRelative)<1e-10)
})
test('토양과 모래를 함께 연결한 행성의 초기화가 다음 날 하상을 재현한다',()=>{
  const model=new PlanetModel(atlas,{soilFeedback:true,sandFeedback:true})
  function day(){const f=model.step(false,{wind:{east:14,north:2}});return [f.planet!.bedChange.slice(),model.sandFeedback!.windBedChangeM.slice(),f.flow.slice()]}
  const first=day();day();model.reset()
  assert.deepEqual(day(),first)
  model.state.grains!.fixed=true
  day()
  model.state.grains!.fixed=false
  day()
  assert.equal(model.sandFeedback!.day,model.state.day)
})
