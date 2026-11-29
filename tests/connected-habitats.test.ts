import assert from 'node:assert/strict'
import test from 'node:test'
import { ALPINE_PLANET } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { connectedHabitats,edgeNeighbors,waterDomain } from '../src/core/connected-habitats.ts'

test('같은 구면 지점의 환경 후보·연결 영역과 하천 주소가 방문 순서와 경도 이음매에서 일치한다',()=>{
  const a=continentalAtlas({...ALPINE_PLANET,width:64,height:32}),g=connectedHabitats(a)
  const another=connectedHabitats(structuredClone(a))
  assert.deepEqual(another,g)
  const separate=new Set<number>()
  for(let i=a.water.length-1;i>=0;i--){
    assert(g.first[i]>=g.second[i]&&g.first[i]>0&&g.first[i]+g.second[i]<=1.000001)
    if(waterDomain(a,i)===0)separate.add(g.component[i])
    const up=g.upstream[i]
    if(up>=0)assert.equal(a.downstream[up],i)
    edgeNeighbors(i,a.width,a.height,j=>assert.equal(g.component[i]===g.component[j],waterDomain(a,i)===waterDomain(a,j)))
  }
  assert(separate.size>1)
})
test('짝수·홀수 폭의 양극과 경도 경계에서 육지 연결은 양방향이다',()=>{
  for(const w of [33,64]){
    const h=20
    for(const i of [0,w-1,(h-1)*w,h*w-1]){
      let across=false
      edgeNeighbors(i,w,h,j=>{
        const reverse:number[]=[];edgeNeighbors(j,w,h,k=>reverse.push(k))
        assert(reverse.includes(i))
        if(Math.abs(i%w-j%w)===w-1)across=true
      })
      assert(across)
    }
  }
})
