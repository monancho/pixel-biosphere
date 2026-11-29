import test from 'node:test'
import assert from 'node:assert/strict'
import { EARTH_PLANET,PHYSICAL_PLANET } from '../src/core/balance.ts'
import { createWorld } from '../src/core/engine.ts'
import { encodeSnapshot,decodeSnapshot } from '../src/core/snapshot.ts'
import { encodeSettings,decodeSettings } from '../src/core/share.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { PlanetModel } from '../src/core/planet-model.ts'
import { PlanetArchive } from '../src/core/planet-replay.ts'
import { salinityReading,surfaceVelocity,waterSample } from '../src/core/water-reading.ts'
import { orbitalSurface } from '../src/ui/orbital-surface.ts'
import { globeDetail,globePixels } from '../src/ui/globe-surface.ts'

test('PB8·PB9는 자기 규칙과 관측 시각으로 저장·공유되고 같은 파일로 복원된다',()=>{
  for(const rule of [PHYSICAL_PLANET,EARTH_PLANET]){
    const world=createWorld({...rule,width:64,height:32}),code=encodeSettings(world.settings)
    assert.equal(decodeSettings(code).terrainVersion,rule.terrainVersion)
    const stored=encodeSnapshot(world,15.375)
    let observed=0
    const restored=decodeSnapshot(stored,d=>{observed=d})
    assert.equal(observed,15.375)
    assert.equal(restored.settings.terrainVersion,rule.terrainVersion)
    assert.equal(encodeSnapshot(restored,observed),stored)
  }
})

test('같은 시각의 수면 관측은 담수와 액체 부족, 농축 염수를 구별한다',()=>{
  const a=continentalAtlas({...PHYSICAL_PLANET,width:32,height:16}),frame=new PlanetModel(a).step(true)
  const h=frame.planet!.hours
  h[1].liquid![0]=0;h[1].salinity[0]=0
  h[2].liquid![0]=1;h[2].salinity[0]=0
  h[3].liquid![0]=1;h[3].salinity[0]=87
  assert.match(salinityReading(frame,0,3),/측정 불가/)
  assert.equal(salinityReading(frame,0,6),'0.000 g/kg')
  assert.equal(waterSample(frame,0,7.5).salinity,43.5)
  assert.match(salinityReading(frame,0,9),/87\.000.*농축/)
})

test('해안과 호수 재질 마스크는 팔레트나 명암에 의존하지 않는다',()=>{
  const a=continentalAtlas({...PHYSICAL_PLANET,width:32,height:16})
  const detail=globeDetail(a),mask=new Uint8Array(detail.width*detail.height),normals=new Int8Array(mask.length*2)
  const pixels=globePixels(a,detail,8,'relief','year',false,null,normals,mask)
  assert.ok(mask.includes(0)&&mask.includes(1))
  const frame=new PlanetModel(a).step(true)
  class BufferImage{
    data:Uint8ClampedArray
    width:number; height:number
    constructor(width:number,height:number){this.width=width;this.height=height;this.data=new Uint8ClampedArray(width*height*4)}
  }
  const previous=globalThis.ImageData
  try{
    Object.assign(globalThis,{ImageData:BufferImage})
    for(let i=0;i<mask.length;i++)pixels.set([124,79,51,255],i*4)
    const color={width:detail.width,height:detail.height,data:pixels} as ImageData
    function render(waterKind:Uint8Array){
      let captured=new Uint8ClampedArray()
      const ctx={putImageData(image:ImageData){captured=new Uint8ClampedArray(image.data)},fillRect(){}}
      const canvas={clientWidth:320,width:0,height:0,getContext:()=>ctx} as unknown as HTMLCanvasElement
      orbitalSurface(canvas,a,frame,{waterKind,color,normals},{lon:0,lat:0},1,0,12,true,false)
      return captured
    }
    const land=render(new Uint8Array(mask.length)),sea=render(new Uint8Array(mask.length).fill(1)),mixed=render(mask)
    assert.notDeepEqual(land,sea)
    assert.notDeepEqual(land,mixed)
    assert.notDeepEqual(sea,mixed)
  }finally{if(previous)globalThis.ImageData=previous;else Reflect.deleteProperty(globalThis,'ImageData')}
})

test('수심과 바람을 고정하고 통과 유량만 두 배로 주면 표면 이동 속도도 두 배가 된다',()=>{
  const a=continentalAtlas({...PHYSICAL_PLANET,width:64,height:32}),f=new PlanetModel(a).step(true)
  const i=a.rivers.active.findIndex((v,k)=>v>0&&!a.marine[k]&&a.downstream[k]>=0)
  assert.ok(i>=0)
  const p=f.planet!,s=p.sections!
  s[0].depth[i]=.4;p.hours[0].liquid![i]=500;s[0].flow![i]=0;s[1].flow![i]=.1
  const first=surfaceVelocity(a,f,3)(i,.4)
  s[1].flow![i]=.2
  const second=surfaceVelocity(a,f,3)(i,.4)
  assert.ok(first>0&&second<4)
  assert.ok(Math.abs(second/first-2)<1e-6)
  s[1].flow![i]=0;assert.equal(surfaceVelocity(a,f,3)(i,.4),0)
})

test('45일 체크포인트 앞뒤를 왕복해도 두 수층·너울·안개·샘의 관측값이 일치한다',()=>{
  const a=continentalAtlas({...EARTH_PLANET,width:32,height:16}),archive=new PlanetArchive(a)
  function visit(day:number){
    let f=archive.start(day)
    while(!f||f.day!==day)f=archive.advance(archive.model.state.day+1===day)
    const p=f.planet!
    return [p.oceanHours![4].deepSalinity,p.oceanHours![4].swellEast,p.atmosphereHours![4].fog,p.groundwater!.spring].map(x=>Array.from(x))
  }
  const first=visit(47);visit(29);assert.deepEqual(visit(47),first)
})
