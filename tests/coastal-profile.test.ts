import test from 'node:test'
import assert from 'node:assert/strict'
import { EARTH_PLANET } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { abioticTerrain,elevationMeters,transect } from '../src/core/abiotic-terrain.ts'
import { channelAnchor,regionPatch } from '../src/core/region.ts'
import { lakeShores } from '../src/core/coastal-profile.ts'
import { rowWeights } from '../src/core/sphere.ts'
import { globeDetail,globePixels,globeShores } from '../src/ui/globe-surface.ts'

const atlas=continentalAtlas(EARTH_PLANET)

test('퇴적암 만에서 두 줄짜리 인공 천퇴가 생기지 않는다',()=>{
  const station=transect(atlas,abioticTerrain(atlas))['퇴적암 사면']
  const at=channelAnchor(atlas,station),d=64
  const strip=regionPatch(atlas,Math.floor(at.x*d-320)+551,Math.floor(at.y*d-196)+126,1,4,false,d,true)
  assert(strip.waterKind.every(kind=>kind===1))
  const floor=strip.bank!.waterbed
  assert(floor.every(Number.isFinite))
  assert(Math.max(...floor)-Math.min(...floor)<.5)
})

test('서로 다른 수위의 해협과 호수가 분리되고 대각 해협은 두 배율에서 물로 이어진다',()=>{
  // 솔바람의 이 해양 칸은 서남쪽 모서리로만 외해에 이어진다.
  const site=6769
  assert.equal(atlas.marine[site],1)
  assert.equal(atlas.marine[site+atlas.width-1],1)
  for(const d of [64,128]){
    const pad=d/4,w=d+2*pad+1,x=(site%atlas.width+.5)*d-d-pad,y=(Math.floor(site/atlas.width)+.5)*d-pad
    const patch=regionPatch(atlas,x,y,w,w,false,d,true)
    const start=pad*w+pad+d,end=(pad+d)*w+pad,seen=new Uint8Array(w*w),queue=[start]
    seen[start]=1;assert.equal(patch.waterKind[start],1)
    let divides=0
    for(const i of queue){
      const col=i%w,row=Math.floor(i/w)
      for(const j of [col>0?i-1:-1,col<w-1?i+1:-1,row>0?i-w:-1,row<w-1?i+w:-1]){
        if(j<0||seen[j])continue
        if(patch.waterKind[j]===1){seen[j]=1;queue.push(j)}
        else if(patch.waterKind[j]===0&&patch.height[j]>=0)divides++
      }
    }
    assert.equal(seen[end],1);assert(divides>0)
    assert(patch.waterKind.includes(2))
  }
})

test('작은 분지와 마흔 칸 호수에서 세부 바닥의 구면 적분이 초기 수문 저류량을 복원한다',()=>{
  const a=atlas,m=lakeShores(a),density=24,rows=rowWeights(a.height),fineRows=rowWeights(a.height*density)
  assert.equal(m.basin[6217],m.basin[6219])
  assert.notEqual(a.water[6219],2)
  for(const site of [8540,6217]){
    const id=m.basin[site],cells=[...a.water.keys()].filter(i=>m.basin[i]===id)
    const xs=cells.map(i=>i%a.width),ys=cells.map(i=>Math.floor(i/a.width))
    const left=(Math.min(...xs)-1)*density,top=(Math.min(...ys)-1)*density
    const width=(Math.max(...xs)-Math.min(...xs)+3)*density,h=(Math.max(...ys)-Math.min(...ys)+3)*density
    const p=regionPatch(a,left,top,width,h,false,density,true),b=p.bank!
    let volume=0,liquid=0,x0=width,x1=0,y0=h,y1=0
    for(let j=0;j<p.waterKind.length;j++){
      const source=b.neighbor[j]
      if(p.waterKind[j]!==2||source<0||m.basin[source]!==id)continue
      const x=j%width,y=Math.floor(j/width)
      volume+=fineRows[top+y]*(elevationMeters(a.spill[source])-b.waterbed[j])/(density*density)
      liquid++;x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y)
    }
    const stock=cells.reduce((sum,i)=>sum+(a.water[i]===2?rows[Math.floor(i/a.width)]*(elevationMeters(a.spill[i])-elevationMeters(a.elevation[i])):0),0)
    assert(Math.abs(volume-stock)/stock<.025,`저류량 ${volume} / ${stock}`)
    if(site===8540){
      const fill=liquid/((x1-x0+1)*(y1-y0+1))
      assert(fill>.55&&fill<.87,`한칸 호수의 외접 사각형 점유율 ${fill}`)
    }
  }
})

test('작은 구면에서도 호수·극점·날짜변경선의 같은 도트가 지역과 같은 수면과 호저를 갖는다',()=>{
  const a=continentalAtlas({...EARTH_PLANET,seed:'눈보라',width:64,height:32}),d=globeDetail(a),density=d.width/a.width
  const kind=new Uint8Array(d.width*d.height)
  globePixels(a,d,a.steps.length-1,'relief','year',false,null,undefined,kind)
  const shores=globeShores.get(kind)!,lake=a.water.indexOf(2)
  assert(lake>=0)
  const sites=[[lake%a.width*density-10,Math.floor(lake/a.width)*density-10],[-10,-7],[d.width-16,d.height-15]]
  let shoreSamples=0
  for(const [left,top] of sites){
    const width=36,h=32,p=regionPatch(a,left,top,width,h,false,density,true)
    for(let y=0;y<h;y++)for(let x=0;x<width;x++){
      const gy=top+y,flip=gy<0||gy>=d.height,iy=gy<0?-gy-1:gy>=d.height?2*d.height-gy-1:gy
      const ix=(left+x+(flip?d.width/2:0)+d.width)%d.width,t=iy*d.width+ix,j=y*width+x
      const regional=p.waterKind[j]
      assert.equal(regional===3?0:regional,kind[t])
      if(shores.source[t]>=0){
        assert.equal(shores.source[t],p.bank!.neighbor[j],`수원 ${left+x},${top+y} → ${ix},${iy}`)
        assert(Math.abs(shores.bed[t]-p.bank!.waterbed[j])<.002,`바닥 ${left+x},${top+y} → ${ix},${iy}`)
        shoreSamples++
      }
    }
  }
  assert(shoreSamples>100)
})

test('한칸 호수 남쪽의 높은 산비탈이 물가 바깥에 둥근 절벽으로 몰리지 않는다',()=>{
  const i=8540,d=64,x=(i%atlas.width+.5)*d+3,y=(Math.floor(i/atlas.width)+.5)*d+38
  const {height,waterKind}=regionPatch(atlas,x,y,1,27,false,d,true)
  assert(waterKind.every(kind=>kind===0))
  const rise=elevationMeters(height.at(-1)!)-elevationMeters(height[0])
  let maxStep=0
  for(let j=1;j<height.length;j++){
    const step=elevationMeters(height[j])-elevationMeters(height[j-1])
    assert(step>=0)
    maxStep=Math.max(maxStep,step)
  }
  assert(rise>1500&&maxStep/rise<.09)
})

test('낮은 북동 사면은 한칸 호저의 표본 범위 밖 지면으로 연속해서 이어진다',()=>{
  const i=8540,d=128,w=12,h=10,x=Math.floor((i%atlas.width+.92)*d),y=Math.floor((Math.floor(i/atlas.width)-.445)*d)
  const p=regionPatch(atlas,x,y,w,h,false,d,true),source=p.bank!.neighbor
  let crossings=0
  for(let row=0;row<h-1;row++)for(let col=0;col<w-1;col++){
    const j=row*w+col
    for(const k of [j+1,j+w]){
      if((source[j]===i)===(source[k]===i))continue
      crossings++
      assert(Math.abs(elevationMeters(p.height[j])-elevationMeters(p.height[k]))<12)
    }
  }
  assert(crossings>=5)
})
