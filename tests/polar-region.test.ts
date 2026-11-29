import test from 'node:test'
import assert from 'node:assert/strict'
import { localDistanceView,polarSamples } from '../src/ui/polar-region.ts'
import { direction,dot,TAU } from '../src/core/sphere.ts'

const atlas={width:256,height:128}
test('극지 지도에서 중심까지의 호 거리와 화면 거리, 경계 너머 역선택이 일치한다',()=>{
  for(const center of [{x:255.9,y:.35},{x:.1,y:127.65},{x:12.5,y:5.2},{x:140.5,y:-.5}]){
    const v=localDistanceView(atlas,center,64)
    const at=(p:{x:number;y:number})=>direction((p.x/atlas.width-.5)*TAU,(.5-p.y/atlas.height)*Math.PI)
    for(const [dx,dy] of [[-70,-38],[0,0],[35,-17],[66,44],[0,37]]){
      const p=v.world(dx,dy),pos=v.screen(p)
      assert(p.x>=0&&p.x<atlas.width&&p.y>=0&&p.y<atlas.height)
      assert(Math.hypot(pos.x-dx,pos.y-dy)<1e-8)
      const km=6371*Math.acos(Math.min(1,Math.max(-1,dot(at(center),at(p)))))
      assert(Math.abs(km-Math.hypot(dx,dy)*v.kmPerDot)<.0002)
    }
  }
})
test('극점·경도 경계를 포함한 두 배율에서 각 도트가 예산 이내의 원본 타일과 같은 주소를 고른다',()=>{
  for(const d of [64,128])for(const center of [{x:255.9,y:.1},{x:.1,y:127.8},{x:98.5,y:4.5}]){
    const p=polarSamples(atlas,center,d),total=176*108
    assert(p.groups.size<=88);assert(p.sourceDensity<=d&&p.sourceDensity>=1)
    assert.equal([...p.groups.values()].reduce((sum,ids)=>sum+ids.length,0),total)
    for(const j of [0,77,175,(176*53)+88,total-1]){
      const x=j%176,y=Math.floor(j/176),m=p.sample(x,y),v=p.view.world(x+.5-88,y+.5-54)
      assert.equal(Math.floor(m.x*p.sourceDensity),Math.floor(v.x*p.sourceDensity))
      assert.equal(Math.floor(m.y*p.sourceDensity),Math.floor(v.y*p.sourceDensity))
    }
  }
})
