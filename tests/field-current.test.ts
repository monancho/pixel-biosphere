import assert from 'node:assert/strict'
import {test} from 'node:test'
import {currentSurface,advectSurface} from '../src/ui/field-current.ts'

const texture=currentSurface()
function facets(x:number,y:number,vx:number,vy:number,time:number,stagger=.23){
  const out=new Float64Array(4)
  advectSurface(texture,x,y,vx,vy,stagger,time,out,new Float64Array(4))
  return out
}

test('수면의 기울기와 파봉의 세부 무늬가 같은 하류 속도로 이동한다',()=>{
  for(const [vx,vy] of [[6,0],[-6,0],[0,5],[0,-5],[4,3],[-4,-3]]){
    const carried=new Float64Array(4),upstream=new Float64Array(4)
    for(const t of [0,2.6,5.4,21,3600])for(let x=27;x<92;x+=4)for(let y=9;y<83;y+=5){
      const before=facets(x,y,vx,vy,t)
      const down=facets(x+vx*.3,y+vy*.3,vx,vy,t+.3),up=facets(x-vx*.3,y-vy*.3,vx,vy,t+.3)
      for(let c=0;c<4;c++){
        carried[c]+=(before[c]-down[c])**2;upstream[c]+=(before[c]-up[c])**2
      }
    }
    // 네 성분을 따로 검사해 한 파봉 마스크만 독립 시계로 되돌아가는 회귀를 잡는다.
    for(let c=0;c<4;c++)assert.ok(carried[c]<upstream[c],`하류 (${vx},${vy}), 물결 성분 ${c}`)
  }
})

test('표본 교대·텍스처 경계에서 밝기가 튀지 않고 유속 0에서는 같은 표면을 유지한다',()=>{
  for(const t of [0,4,8,80,8000]){
    const before=facets(91,43,-4,5,t-1e-6,0),after=facets(91,43,-4,5,t+1e-6,0)
    for(let i=0;i<4;i++)assert.ok(Math.abs(before[i]-after[i])<1e-4)
    assert.deepEqual(facets(-17,351,0,0,t),facets(239,95,0,0,17))
    const left=facets(-17,351,4.2,-2.1,t),right=facets(239,95,4.2,-2.1,t)
    for(let i=0;i<4;i++)assert.ok(Math.abs(left[i]-right[i])<1e-10)
  }
})
