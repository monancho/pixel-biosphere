import assert from 'node:assert/strict'
import { test } from 'node:test'
import { riverChannels } from '../src/ui/river-channels.ts'

test('여덟 방향은 실제 하류와 상류의 반대쪽에 연결되고 대각선 폭은 양옆 칸으로 이어진다', () => {
  const width=33,height=17,from=8*width+16
  const offsets=[[0,-1],[1,-1],[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1]]
  for(const [direction,[dx,dy]] of offsets.entries()){
    const water=new Uint8Array(width*height),downstream=new Int32Array(water.length).fill(-1)
    const to=from+dy*width+dx
    water[from]=water[to]=3;downstream[from]=to
    const links=riverChannels(width,water,downstream)
    assert.equal(links[from],1<<direction)
    assert.equal(links[to],1<<((direction+4)%8))
    if(dx&&dy){
      assert.ok(links[from+dx]>=256)
      assert.ok(links[from+dy*width]>=256)
    }
    assert.equal(links.filter(Boolean).length,dx&&dy?4:2)
  }
})

test('경도 경계를 건너 합류해도 서로 배수되지 않는 평행 하천과 남북 끝은 연결하지 않는다',()=>{
  const width=33,height=17,water=new Uint8Array(width*height),downstream=new Int32Array(water.length).fill(-1)
  const a=width-1,join=width,b=width+1,pole=(height-1)*width
  for(const i of [a,join,b,pole,0])water[i]=3
  downstream[a]=join;downstream[b]=join;downstream[join]=2*width
  water[2*width]=1;downstream[0]=pole
  const links=riverChannels(width,water,downstream)
  assert.equal(links[a],1<<3)
  assert.equal(links[join],(1<<7)|(1<<2)|(1<<4))
  assert.equal(links[b],1<<6)
  assert.equal(links[pole],0)
  assert.equal(links[0]&255,0)
  assert.equal(links[2*width],0)
})
