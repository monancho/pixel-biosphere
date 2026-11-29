import assert from 'node:assert/strict'
import {test} from 'node:test'
import {landThicknessGrid} from '../src/ui/field-ground.ts'

// 물 마스크에서 물가 거리(칸)를 만들어 좁은 땅과 넓은 땅의 두께 대용값을 비교한다.
function distanceToWater(water:Uint8Array,sw:number,sh:number){
  const dist=new Float32Array(sw*sh).fill(99)
  for(let y=0;y<sh;y++)for(let x=0;x<sw;x++){
    const i=y*sw+x
    if(!water[i])continue
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
      const j=(y+dy)*sw+x+dx
      if(y+dy>=0&&y+dy<sh&&x+dx>=0&&x+dx<sw&&!water[j])dist[j]=.5
    }
    dist[i]=0
  }
  for(let pass=0;pass<40;pass++)for(let y=1;y<sh-1;y++)for(let x=1;x<sw-1;x++){
    const i=y*sw+x
    dist[i]=Math.min(dist[i],dist[i-1]+1,dist[i+1]+1,dist[i-sw]+1,dist[i+sw]+1)
  }
  return dist
}

test('좁은 하중도의 땅 두께는 넓은 둑보다 훨씬 작고 물 위 칸은 영향을 주지 않는다',()=>{
  const sw=80,sh=60,water=new Uint8Array(sw*sh)
  // 위쪽은 폭 6칸(24 px)의 하중도, 아래쪽은 넓은 육지. 사이와 양쪽은 물.
  for(let y=0;y<sh;y++)for(let x=0;x<sw;x++){
    const island=y>=8&&y<14,mainland=y>=36
    water[y*sw+x]=island||mainland?0:1
  }
  const dist=distanceToWater(water,sw,sh)
  const thickness=landThicknessGrid(water,dist,sw,sh)
  const island=thickness[11*sw+40],mainland=thickness[50*sw+40],river=thickness[25*sw+40]
  assert.ok(island<=3.5,'하중도 두께 '+island)
  assert.ok(mainland>=6,'넓은 육지 두께 '+mainland)
  assert.ok(mainland>=2*island)
  // 넓은 물 가운데는 반경 안에 육지가 없어 0이다(물 칸의 거리는 두께에 들어가지 않는다).
  assert.equal(river,0)
})
