import test from 'node:test'
import assert from 'node:assert/strict'
import { NEW_PLANET } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { cellAngles } from '../src/core/sphere.ts'
import { globeBufferWidth,pickGlobe } from '../src/ui/globe.ts'
import { globeDetail,globePixels } from '../src/ui/globe-surface.ts'

test('표시 밀도와 드래그 중 해상도가 바뀌어도 같은 위치에서 같은 행성 칸을 선택한다',()=>{
  const cols=257,rows=129,focus=17000,camera=cellAngles(focus,cols,rows)
  assert(globeBufferWidth(873,1)>2*544)
  assert(globeBufferWidth(354,3)>1000)
  assert.equal(globeBufferWidth(1800,3),2048)
  for(const w of [globeBufferWidth(873,1),globeBufferWidth(354,3),globeBufferWidth(873,2,true)]){
    const h=w*304/544
    for(const zoom of [1,3]){
      assert.equal(pickGlobe(w/2,h/2,w,h,zoom,camera,cols,rows),focus)
      assert.equal(pickGlobe(w*.56,h*.32,w,h,zoom,camera,cols,rows),pickGlobe(544*.56,304*.32,544,304,zoom,camera,cols,rows))
    }
  }
})

test('해안선과 픽셀 기복을 구면 이음새 양쪽에서 실제 지형 표본 사이에 그린다',()=>{
  const a=continentalAtlas({...NEW_PLANET,width:33,height:17}),d=globeDetail(a)
  const z=new Float32Array(a.water.length),marine=Uint8Array.from(z,(_,i)=>i%a.width<9?1:0)
  const steps=a.steps.map(s=>({...s,elevation:z,marine}))
  const mock={...a,steps,water:marine},image=globePixels(mock,d,8,'relief','year',false,null)
  assert(d.width>a.width*4&&d.height>a.height*4)
  const isSea=(x:number,y:number)=>{const p=4*(y*d.width+x);return image[p+2]>image[p]+5}
  const crossings=new Set<number>(),landShades=new Set<number>()
  for(let y=3;y<d.height-3;y+=3){
    assert(isSea(Math.floor(d.width/8),y))
    assert(!isSea(Math.floor(d.width/2),y))
    let first=0
    while(first<d.width/2&&isSea(first,y)===isSea(0,y))first++
    if(first>d.width/8)crossings.add(first)
    for(let x=Math.floor(d.width*.51);x<d.width*.53;x++)landShades.add(image[4*(y*d.width+x)])
  }
  assert(crossings.size>=2);assert(landShades.size>=3)
  assert.deepEqual(globePixels(mock,d,8,'relief','year',false,null),image)
})
