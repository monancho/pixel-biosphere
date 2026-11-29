import assert from 'node:assert/strict'
import {test} from 'node:test'
import {ALPINE_PLANET} from '../src/core/balance.ts'
import {continentalAtlas} from '../src/core/continental.ts'
import {fieldWorld} from '../src/core/field-world.ts'
import {highlandShare,outcropField} from '../src/ui/field-outcrop.ts'
import type {FieldBiome,FieldSite} from '../src/ui/field-types.ts'

// 남쪽(화면 아래)으로 3.2 m/px 오르는 평면 사면. 층서 위상은 0이라 단단한 층은 등고선(동서)을 따른다.
const base={site:{elevationM:3600,exposure:.8,rockBed:.7,snow:0} as FieldBiome['site'],
  env:'rocky',biomeBlend:[{env:'rocky',weight:1}],water:'dry',depth:0} as unknown as FieldBiome
function slope(height=(x:number,y:number)=>3000+3.2*y+14*Math.sin(x/53),along=(x:number)=>x){
  const sample=(x:number,y:number)=>({...base,elevation:height(x,y)})
  return {seed:7,env:'rocky',water:'dry',site:base.site,originX:0,originY:0,worldWidth:4096,worldHeight:4096,
    wrapX:(x:number)=>((x%4096)+4096)%4096,sample,strata:(x:number)=>({phase:0,along:along(x),strikeX:1,strikeY:0})} as unknown as FieldSite
}
function faces(f:NonNullable<ReturnType<typeof outcropField>>,x0:number,y0:number,W:number,H:number){
  const face=new Float32Array(W*H)
  for(let y=0;y<H;y++)for(let x=0;x<W;x++)face[y*W+x]=f.at(x0+x,y0+y).face
  return face
}

test('암면과 낙석은 세계 좌표만으로 정해져 조회 순서·창과 무관하다',()=>{
  const a=outcropField(slope())!,b=outcropField(slope())!
  const points:[number,number][]=[]
  for(let y=1200;y<1300;y+=3)for(let x=500;x<700;x+=5)points.push([x,y])
  const forward=points.map(([x,y])=>{const o=a.at(x,y);return [o.face,o.talus,o.shadow,o.joint]})
  const backward=[...points].reverse().map(([x,y])=>{const o=b.at(x,y);return [o.face,o.talus,o.shadow,o.joint]}).reverse()
  assert.deepEqual(forward,backward)
  assert.ok(forward.some(v=>v[0]>.5),'시험 사면에 암벽이 있어야 한다')
})

test('수평 층은 등고선을 따라 길게 이어지고 낙석은 그 아래쪽에 쌓인다',()=>{
  const f=outcropField(slope())!
  const W=240,H=160,x0=800,y0=1600,face=new Float32Array(W*H),talus=new Float32Array(W*H)
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){const o=f.at(x0+x,y0+y);face[y*W+x]=o.face;talus[y*W+x]=o.talus}
  let alongX=0,alongY=0
  for(let y=0;y<H-1;y++)for(let x=0;x<W-1;x++){
    alongX+=Math.abs(face[y*W+x+1]-face[y*W+x]);alongY+=Math.abs(face[(y+1)*W+x]-face[y*W+x])
  }
  assert.ok(alongX*1.5<alongY,`암벽이 동서로 이어져야 한다: ${alongX.toFixed(0)} / ${alongY.toFixed(0)}`)
  // 사면 아래는 북쪽(y 감소)이다. 암벽 바로 위·아래 6px의 낙석을 비교한다.
  let below=0,above=0
  for(let y=8;y<H-8;y++)for(let x=0;x<W;x++)if(face[y*W+x]>.8&&face[(y-1)*W+x]<.2){
    below+=talus[(y-6)*W+x];above+=talus[Math.min(H-1,y+12)*W+x]
  }
  assert.ok(below>2*above&&below>0,`낙석이 암벽 기슭 아래로 쌓여야 한다: ${below.toFixed(1)} / ${above.toFixed(1)}`)
})

test('골에서 등고선이 V자로 접히는 곳에서는 암벽이 사라진다',()=>{
  // x=1000을 축으로 한 골: 양쪽 사면의 등고선이 골 축에서 뾰족하게 접힌다.
  const f=outcropField(slope((x,y)=>3000+3.2*y+2.6*Math.abs(x-1000)))!
  const W=200,H=200,face=faces(f,900,1500,W,H)
  let axis=0,flank=0
  for(let y=0;y<H;y++){for(let x=96;x<104;x++)axis+=face[y*W+x];for(let x=20;x<28;x++)flank+=face[y*W+x]}
  assert.ok(flank>0,'골 양쪽 사면에는 암벽이 있어야 한다')
  assert.ok(axis<.25*flank,`골 축의 접힌 띠는 지워져야 한다: ${axis.toFixed(1)} / ${flank.toFixed(1)}`)
})

test('주향 좌표의 행성 이음매에서도 암벽 무늬가 어긋나지 않는다',()=>{
  // 주향 좌표가 x=600에서 한 바퀴(2×세계 높이)를 넘는 경우와 넘지 않는 경우가 같은 화면을 만든다.
  const turn=2*4096
  const plain=outcropField(slope(undefined,x=>x+turn-600))!,wrapped=outcropField(slope(undefined,x=>(x+turn-600)%turn))!
  const a=faces(plain,500,1500,200,120),b=faces(wrapped,500,1500,200,120)
  let diff=0
  for(let i=0;i<a.length;i++)diff=Math.max(diff,Math.abs(a[i]-b[i]))
  assert.ok(diff<1e-6,`이음매 차이 ${diff}`)
})

test('강·물가·저지·적설지는 고산 암면 대상에서 빠진다',()=>{
  assert.ok(highlandShare(base)>.9)
  assert.equal(highlandShare({...base,site:{...base.site,elevationM:600}}),0)
  assert.equal(highlandShare({...base,water:'stream',depth:.2}),0)
  assert.equal(highlandShare({...base,riverBank:{} as FieldBiome['riverBank']}),0)
  assert.equal(highlandShare({...base,env:'snow',biomeBlend:[{env:'snow',weight:1}]}),0)
  assert.equal(highlandShare({...base,env:'taiga',biomeBlend:[{env:'taiga',weight:1}]}),0)
})

test('근경 층서 위상은 경도 이음매와 인접 픽셀에서 연속이다',()=>{
  const atlas=continentalAtlas({...ALPINE_PLANET,width:96,height:48})
  const world=fieldWorld(atlas),site=world.windowAt(world.width/3,world.height/2,32,32)
  for(const [x,y] of [[1000,700],[world.width/2,world.height/3],[world.width-1,world.height/2]]){
    const a=site.strata!(x,y),b=site.strata!(x+1,y),c=site.strata!(x,y+1)
    assert.ok(Math.abs(b.phase-a.phase)<2&&Math.abs(c.phase-a.phase)<2)
    assert.ok(Math.abs(Math.hypot(a.strikeX,a.strikeY)-1)<1e-6)
  }
  const east=site.strata!(world.width-.5,800),west=site.strata!(world.width+.5,800)
  assert.ok(Math.abs(east.phase-west.phase)<2,'경도 0°에서 끊기지 않아야 한다')
})
