import assert from 'node:assert/strict'
import {test} from 'node:test'
import {foliageLamp,grassGrowth,shadeTissue} from '../src/ui/field-foliage.ts'

test('빛을 등진 잎의 투과와 앞광택은 조직과 바람 법선에 따르고 목질부는 역광을 투과시키지 않는다',()=>{
  const out=new Float32Array(3)
  const evaluate=(z:number,leaf:number,bend:number,power=1,sky=1,cover=0)=>{
    const light={x:.48,y:.46,z,power,ambient:sky}
    shadeTissue(out,foliageLamp(light,false,bend),.4,.47,.78,leaf,.84,cover)
    return Array.from(out)
  }
  assert(evaluate(-.75,1,0)[1]>0)
  assert.equal(evaluate(-.75,.10,0)[1],0)
  assert(evaluate(.75,1,0)[2]>evaluate(.75,.10,0)[2])
  assert.notDeepEqual(evaluate(.75,1,-1),evaluate(.75,1,1))
  assert(evaluate(-.75,1,0,1,1,.88)[1]<evaluate(-.75,1,0)[1])
  assert.deepEqual(evaluate(-.75,1,1,0,.3),evaluate(.75,1,-1,0,.3))
  assert.deepEqual(evaluate(-.75,1,1,0,0),[0,0,0])
})

test('고정된 한 포기의 초록잎·마른 줄기는 기후에 따라 연속하여 키와 색, 보이는 잎을 바꾼다',()=>{
  const local=(phase:number,dryness=0,persistence=.71)=>grassGrowth({phase,strength:1,dryness},persistence)
  assert(local(.25).height>local(0).height&&local(0).height>local(.75).height)
  assert(local(.25).visible&&!local(.75).visible)
  assert(local(.75,0,.05).visible&&local(.75,0,.05).height>local(.75).height)
  assert(local(.5).r>local(.25).r)
  assert(local(.25,.9).r>local(.25).r&&local(.25,.9).height<local(.25).height)
  assert.deepEqual(local(.25),local(1.25))
  assert.deepEqual(grassGrowth({phase:.75,strength:0,dryness:0},.71),grassGrowth(undefined,.71))
})
