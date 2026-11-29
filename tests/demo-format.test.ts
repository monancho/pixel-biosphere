import assert from 'node:assert/strict'
import {test} from 'node:test'
import {compatibleDemo,compress,demoSites,makeManifest,pack,uncompress,unpack,unpackRegion} from '../src/engine/demo-format.ts'
import {WORLD_LAYOUT} from '../src/engine/grid.ts'

test('데모는 같은 형식·코드·시드·지형 키만 읽는다',()=>{
  const code='same-revision',base={...makeManifest({'atlas.bin':10}),code}
  assert.equal(compatibleDemo(base,code),true)
  for(const entry of [{format:0},{code:'older-revision'},{seed:'은모래'},{layout:WORLD_LAYOUT+'-2'},{region:'older'}]){
    assert.equal(compatibleDemo({...base,...entry},code),false)
  }
  assert.equal(demoSites.length,10)
  assert.equal(new Set(demoSites.map(site=>site.name)).size,demoSites.length)
})

test('데모 자료의 압축과 분할은 입력 바이트를 보존한다',async()=>{
  const values=[Uint8Array.of(3,222,1),Uint8Array.of(2,0,0),Uint8Array.of(255,9,4)]
  const encoded=pack(values)
  const raw=await uncompress((await compress(encoded)).stream())
  assert.deepEqual(unpack(raw,3).map(value=>new Uint8Array(value)),values)
  assert.throws(()=>unpack(raw.slice(0,-1),3))
  assert.throws(()=>unpack(raw,2))
  const region=unpackRegion(raw)
  assert.deepEqual(new Uint8Array(await region.detail.arrayBuffer()),values[1])
})
