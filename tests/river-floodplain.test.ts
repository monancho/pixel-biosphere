import assert from 'node:assert/strict'
import test from 'node:test'
import { EARTH_PLANET } from '../src/core/balance.ts'
import { channelStorage,storageLevels,volumeAt } from '../src/core/channel-storage.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { PlanetModel } from '../src/core/planet-model.ts'
import { beginFloodplainDay,configureFloodplain,exchangeFloodplain } from '../src/core/river-floodplain.ts'
import { tagErosion } from '../src/core/sediment.ts'

const atlas=continentalAtlas({...EARTH_PLANET,width:64,height:32})
function reach(){
  const m=new PlanetModel(atlas,{floodplainFeedback:true}),s=m.state,p=m.floodplainFeedback!,g=s.grains!
  const i=p.cells.find(j=>p.retention[j]>.1&&atlas.downstream[j]>=0&&!atlas.marine[atlas.downstream[j]])!
  assert.ok(Number.isInteger(i))
  return {m,s,p,g,i}
}
function close(a:number,b:number,tolerance=1e-9){
  assert.ok(Math.abs(a-b)<=tolerance*Math.max(1,Math.abs(a),Math.abs(b)),`기대 ${b}, 관측 ${a}`)
}

test('두 저장소의 단면은 공통 만수위까지 일치하고 범람 용적은 한 번만 계산한다',()=>{
  const {p,g,i}=reach()
  let prior=-1
  for(const h of storageLevels){
    const total=volumeAt(p.full,g.area[i],i,h),channel=volumeAt(g.curves,g.area[i],i,h)
    if(h<=p.crestM[i])close(channel,total)
    const outside=total-channel
    assert.ok(outside>=prior-1e-10)
    prior=outside
  }
  assert.ok(prior>1)
  const off=new PlanetModel(atlas),disabled=new PlanetModel(atlas,{floodplainFeedback:false})
  assert.equal(off.floodplainFeedback,undefined)
  assert.deepEqual(off.step(true),disabled.step(true))
})

test('같은 양만 본류에서 빼고 감수 때 되돌리며 고립된 물·염분·입도·표지를 보존한다',()=>{
  const {s,p,g,i}=reach()
  s.channel[i]=volumeAt(p.full,g.area[i],i,1.2);s.salt[i]=7*s.channel[i]
  tagErosion(g,i,1)
  const j=3*i
  g.minerals.mobile.set([30,20,10],j);g.trace!.stores.mobile.set([4,2,1],j)
  const start=s.channel[i],beginSalt=s.salt[i]
  for(let t=0;t<8;t++)exchangeFloodplain(p,atlas,g,s)
  assert.ok(p.entered[i]>p.retention[i]&&p.entered[i]<start)
  close(s.channel[i]+p.water[i],start);close(s.salt[i]+p.salt[i],beginSalt)
  for(const [c,v] of [30,20,10].entries())close(g.minerals.mobile[j+c]+p.mobile[j+c],v)
  for(const [c,v] of [4,2,1].entries())close(g.trace!.stores.mobile[j+c]+p.tagged![j+c],v)
  const held=p.retention[i],initialFlood=p.water[i],initialSalt=p.salt[i]
  beginFloodplainDay(p)
  // 본류의 수면을 매 구간 하상까지 내리는 감수 경계다.
  for(let t=0;t<200;t++){
    s.channel[i]=s.salt[i]=0;g.minerals.mobile.fill(0,j,j+3);g.trace!.stores.mobile.fill(0,j,j+3)
    exchangeFloodplain(p,atlas,g,s)
  }
  close(p.water[i],held);close(p.isolated[i],held);close(p.returned[i],initialFlood-held)
  close(p.salt[i],held*7);close(p.saltIn[i]-p.saltOut[i],p.salt[i]-initialSalt)
  for(const [c,v] of [4,2,1].entries())close(p.tagged![j+c],held*v/start)
  const unchanged=p.water[i]
  exchangeFloodplain(p,atlas,g,s);close(p.water[i],unchanged)
  s.channel[i]=start;s.salt[i]=0
  exchangeFloodplain(p,atlas,g,s)
  assert.ok(p.water[i]>held&&p.isolated[i]===0&&p.salt[i]/p.water[i]<7)
})

test('배수망에서 사라진 내륙 하곡은 물을 남기고 호수가 실제로 닿을 때 보유물 전부를 넘긴다',()=>{
  const {p,s,g,i}=reach()
  s.channel[i]=volumeAt(p.full,g.area[i],i,2);s.salt[i]=3*s.channel[i]
  g.minerals.mobile.set([2,3,4],3*i)
  tagErosion(g,i,1);g.trace!.stores.mobile.set([.2,.3,.4],3*i)
  exchangeFloodplain(p,atlas,g,s)
  const stored=p.water[i],salt=p.salt[i],grains=p.mobile.slice(3*i,3*i+3),tag=p.tagged!.slice(3*i,3*i+3)
  assert.ok(stored>0&&grains[0]>0)
  const dry={...atlas,rivers:{...atlas.rivers,active:atlas.rivers.active.slice()}}
  dry.rivers.active[i]=0
  g.curves=channelStorage(dry,g.area);configureFloodplain(p,dry,g);exchangeFloodplain(p,dry,g,s)
  close(p.isolated[i],stored);close(p.water[i],stored);close(p.salt[i],salt)
  const lake={...dry,water:dry.water.slice()};lake.water[i]=2
  const before=s.channel[i],beforeSalt=s.salt[i],beforeMobile=g.minerals.mobile.slice(3*i,3*i+3),beforeTag=g.trace!.stores.mobile.slice(3*i,3*i+3)
  g.curves=channelStorage(lake,g.area);configureFloodplain(p,lake,g);exchangeFloodplain(p,lake,g,s)
  assert.equal(p.water[i],0);assert.equal(p.isolated[i],0);assert.equal(p.salt[i],0)
  close(s.channel[i]-before,stored);close(s.salt[i]-beforeSalt,salt)
  for(let c=0;c<3;c++){close(g.minerals.mobile[3*i+c]-beforeMobile[c],grains[c]);close(g.trace!.stores.mobile[3*i+c]-beforeTag[c],tag[c])}
})

test('3시간 강제 강우의 유량·저류 피드백을 같은 단면 대조와 구분하고 행성 물질 수지를 닫는다',()=>{
  const {m,s,p,i}=reach(),control=new PlanetModel(atlas,{floodplainFeedback:true})
  control.floodplainFeedback!.exchangeEnabled=false
  s.salt[i]=s.channel[i]*3;control.state.salt[i]=s.salt[i]
  const initial=m.inventory(),through=[0,0],cells=new Set([i])
  let slots=0,largestDifference=0,entered=0,returned=0
  for(let day=1;day<=16;day++){
    const forcing={precipitationScale:0,rain:day===1?{cell:i,mm:180}:undefined}
    const before=p.water[i],preSalt=p.salt[i],preMobile=p.mobile.slice(3*i,3*i+3)
    const gauge=(run:number)=>({cells,sample(_i:number,_h:number,q:number){through[run]+=q}})
    const f=m.step(true,forcing,gauge(0),hour=>{assert.equal(hour,++slots%8*3||24)})
    control.step(false,forcing,gauge(1))
    close(p.water[i]-before,p.entered[i]-p.returned[i]);close(p.salt[i]-preSalt,p.saltIn[i]-p.saltOut[i])
    for(let c=0;c<3;c++)close(p.mobile[3*i+c]-preMobile[c],p.grainsIn[3*i+c]-p.grainsOut[3*i+c])
    close(f.planet!.saltLedger!.floodplain![i],p.saltOut[i]-p.saltIn[i]);close(f.planet!.saltLedger!.residual[i],0)
    for(const [res,stock] of [[f.budget.waterResidual,initial.water],[f.budget.saltResidual,initial.salt],[f.planet!.sedimentResidual,initial.sediment]])
      assert.ok(Math.abs(res/stock)<1e-10)
    largestDifference=Math.max(largestDifference,Math.abs(through[0]-through[1]));entered+=p.entered[i];returned+=p.returned[i]
  }
  assert.equal(slots,16*8);assert.ok(entered>0&&returned>0&&largestDifference>0)
  assert.ok(control.floodplainFeedback!.water.every(v=>v===0))
  m.reset();assert.ok(m.floodplainFeedback!.water.every(v=>v===0))
})
