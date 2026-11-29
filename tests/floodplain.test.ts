import test from 'node:test'
import assert from 'node:assert/strict'
import { EARTH_PLANET } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { makeFloodplainTerrain,makeFloodplainState,stepFloodplain,floodplainSites,makeReachFloodplain } from '../src/core/floodplain.ts'

function plot(width:number,floors:number[],areas=floors.map(()=>1)){
  const channel=new Uint8Array(floors.length)
  channel[0]=1
  return makeFloodplainTerrain(width,floors.length/width,Float64Array.from(floors),channel,Float64Array.from(areas))
}
const near=(a:number,b:number,tol=1e-9)=>assert(Math.abs(a-b)<=tol,`${a} ≠ ${b}`)

test('본류에서 넘을 수 있는 턱까지 물을 보낸다. 낮아도 막힌 땅과 모서리만 닿은 땅은 마르다',()=>{
  // USGS SIR 2010–5177 도판 4의 시더강 좌안 홍수벽이 막은 범람과 동일한 연결 조건을 검사한다.
  // https://pubs.usgs.gov/sir/2010/5177/pdf/sir20105177_plate4.pdf · 범람 넓이 실측 보정은 별도다.
  const t=plot(3,[0,1,.2, 1,.1,.3, Infinity,Infinity,Infinity]),s=makeFloodplainState(t)
  assert.deepEqual(Array.from(t.spillM),[0,1,1,1,1,1,Infinity,Infinity,Infinity])
  const before=stepFloodplain(t,s,.8)
  assert.equal(before.connectedAreaM2,0);assert.equal(before.pondAreaM2,0)
  const atSill=stepFloodplain(t,s,1);assert.equal(atSill.wetAreaM2,1)
  const peak=stepFloodplain(t,s,1.2);assert.equal(peak.connectedAreaM2,5)
  const fall=stepFloodplain(t,s,.8)
  assert.equal(fall.connectedAreaM2,0);assert.equal(fall.pondAreaM2,3)
  assert.deepEqual(Array.from(s.kind),[1,0,3,0,3,3,0,0,0])
  near(s.depthM[4],.9);near(fall.storageM3,3.2);near(fall.residualM3,0)
  const repeat=stepFloodplain(t,s,.8);near(repeat.inflowM3+repeat.outflowM3,0)
  const next=stepFloodplain(t,s,1.2);near(next.storageM3,peak.storageM3)
})
test('둑을 돌아가는 실제 연결로가 있으면 낮은 고개부터 넘는다',()=>{
  const t=plot(3,[0,5,.1, .4,.6,.2]),s=makeFloodplainState(t)
  near(t.spillM[2],.6)
  const flood=stepFloodplain(t,s,.7)
  assert.equal(flood.wetAreaM2,5);assert.equal(s.kind[2],2);assert.equal(s.kind[1],0)
  const low=stepFloodplain(t,s,.5)
  assert.equal(low.pondAreaM2,2);near(s.depthM[2],.5)
})
test('유한 유입량과 실제 셀 면적에 맞게 가장 깊은 저지부터 채운다',()=>{
  const t=plot(4,[0,1,-1,.5],[2,1,3,2]),s=makeFloodplainState(t)
  const partial=stepFloodplain(t,s,1.5,2.6)
  near(partial.stageM,1);near(partial.inflowM3,2.6);near(partial.storageM3,2.6)
  assert(partial.exchangeLimited);near(partial.requestedStageM,1.5);near(partial.unmetM3,10.4)
  near(s.depthM[2],.2);near(s.depthM[3],0);near(partial.residualM3,0)
  const hold=stepFloodplain(t,s,1.5,0);near(hold.inflowM3,0);near(hold.storageM3,2.6)
  const full=stepFloodplain(t,s,1.5,20);near(full.stageM,1.5);near(full.storageM3,13)
  const fall=stepFloodplain(t,s,0);near(fall.storageM3,7);near(fall.outflowM3,6)
  assert.equal(fall.pondAreaM2,5)
})
test('감수·재상승의 순교환이 관측된 통과량을 넘지 않으며 수위 지연과 미충족 체적이 남는다',()=>{
  const t=plot(4,[0,1,-1,.5],[2,1,3,2]),s=makeFloodplainState(t)
  const full=stepFloodplain(t,s,1.5)
  const slow=stepFloodplain(t,s,.1,.8)
  assert(slow.exchangeLimited);near(slow.stageM,1.4);near(slow.requestedStageM,.1)
  near(slow.storageM3,full.storageM3-.8);near(slow.outflowM3,.8)
  near(slow.connectedAreaM2,6);near(slow.pondAreaM2,0);near(slow.unmetM3,5)
  const held=s.depthM.slice(),staticFrame=stepFloodplain(t,s,0,0)
  near(staticFrame.storageM3,slow.storageM3);near(staticFrame.outflowM3,0)
  held.forEach((v,i)=>near(v,s.depthM[i]))
  const lower=stepFloodplain(t,s,.1,4.6)
  assert(lower.exchangeLimited);near(lower.pondAreaM2,5);near(lower.stageM,.3)
  near(lower.storageM3,7.6);near(lower.residualM3,0)
  const rise=stepFloodplain(t,s,2,2.2)
  assert(rise.exchangeLimited);near(rise.stageM,1.1);near(rise.storageM3,9.8)
  near(rise.inflowM3,2.2);near(rise.outflowM3,0);near(rise.residualM3,0)
  const drained=stepFloodplain(t,s,.1,Infinity)
  assert(!drained.exchangeLimited);near(drained.stageM,.1);near(drained.storageM3,7.2)
})
test('서로 다른 시드의 좁고 넓은 하곡에서 동일 수위의 면적과 감수 뒤 웅덩이가 다르다',()=>{
  for(const seed of ['솔바람','물푸레']){
    const a=continentalAtlas({...EARTH_PLANET,seed,width:96,height:48}),sites=floodplainSites(a)
    assert.equal(Object.keys(sites).length,2);assert.equal(new Set(Object.values(sites)).size,2)
    const peakFractions:number[]=[]
    for(const key of ['좁은 하곡','넓은 하곡']){
      const t=makeReachFloodplain(a,sites[key]),s=makeFloodplainState(t)
      const low=stepFloodplain(t,s,.1),peak=stepFloodplain(t,s,1.2),fall=stepFloodplain(t,s,.1)
      assert.equal(low.pondAreaM2,0);assert(peak.connectedAreaM2>0);assert.equal(peak.pondAreaM2,0)
      assert(peak.storageM3>fall.storageM3);assert(Math.abs(fall.residualM3)<peak.storageM3*1e-11)
      peakFractions.push(peak.connectedAreaM2/t.landAreaM2)
      if(key==='넓은 하곡'){
        assert(fall.pondAreaM2>0);assert(fall.storageM3>low.storageM3)
        const other=makeReachFloodplain(a,sites[key]);assert.deepEqual(t.bedM,other.bedM)
      }
    }
    assert(peakFractions[1]>peakFractions[0])
  }
})
