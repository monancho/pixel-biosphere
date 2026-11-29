import assert from 'node:assert/strict'
import {test} from 'node:test'
import {ALPINE_PLANET} from '../src/core/balance.ts'
import {continentalAtlas} from '../src/core/continental.ts'
import type {BankSampler} from '../src/core/field-bank.ts'
import {fieldWorld} from '../src/core/field-world.ts'

const atlas=continentalAtlas({...ALPINE_PLANET,seed:'솔바람'})

test('물선용 단면 표본은 퇴적 전 전체 표본과 같은 하천 단면을 돌려준다',()=>{
  const light:BankSampler=fieldWorld(atlas).sample,full:BankSampler=fieldWorld(atlas).sample
  let banks=0
  // 굽이 안쪽 자갈톱과 마른 자갈 띠가 함께 있는 솔바람 여울. 표본 순서가 다른 두 세계를 비교한다.
  for(let y=27100;y<27300;y+=5)for(let x=86600;x>86350;x-=5){
    const a=light.bankSection!(x,y),b=full.baseBankSample!(x,y).riverBank
    assert.equal(JSON.stringify(a),JSON.stringify(b))
    if(a)banks++
  }
  assert(banks>500)
})

test('기후 캐시를 여러 번 비운 뒤에도 같은 지점의 표본이 처음과 같다',()=>{
  const world=fieldWorld(atlas),fresh=fieldWorld(atlas)
  const points=[[86476,27148],[86610,27236],[86420,27300]]
  const first=points.map(([x,y])=>JSON.stringify(world.sample(x,y)))
  // 64px 타일마다 한 점씩 600개 타일을 지나 192개 타일 상한을 세 번 넘긴다.
  for(let t=0;t<600;t++)world.sample(90000+64*t,30000+64*(t%3))
  points.forEach(([x,y],i)=>{
    assert.equal(JSON.stringify(world.sample(x,y)),first[i])
    assert.equal(JSON.stringify(fresh.sample(x,y)),first[i])
  })
})
