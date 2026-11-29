import assert from 'node:assert/strict'
import {test} from 'node:test'
import {cameraFlight,cameraVelocity,dragCamera,surfaceRay,zoomAtCursor} from '../src/engine/camera-motion.ts'
import {longitudeScale} from '../src/engine/globe-frame.ts'
import {sampleWeather,weatherLabel,weatherPair,weatherPhase,WEATHER_MAP} from '../src/engine/weather.ts'
import {surfacePoint,WORLD_HEIGHT,WORLD_WIDTH} from '../src/engine/grid.ts'

test('관측 지점 이동은 가까운 세계 띠를 따라 중간에 배율을 낮춘다',()=>{
  const from={x:WORLD_WIDTH-800,y:WORLD_HEIGHT/2,level:1},to={x:800,y:WORLD_HEIGHT/2,level:1}
  const flight=cameraFlight(from,to),middle=flight.sample(.5)
  assert.deepEqual(flight.sample(0),from)
  assert.deepEqual(flight.sample(1),to)
  assert.ok(middle.x<.001||middle.x>WORLD_WIDTH-.001)
  assert.ok(middle.level>from.level)
  assert.equal(flight.sample(.001).y,flight.sample(.999).y)
  const zoom=cameraFlight(from,{...from,level:5})
  assert.equal(zoom.sample(.5).level,3)
  const polar=cameraFlight({x:3,y:3,level:0},{x:WORLD_WIDTH/2+5,y:7,level:0}).sample(1)
  assert.deepEqual(surfacePoint(polar.x,polar.y),{x:WORLD_WIDTH/2+5,y:7,flip:true})
})

test('평면 줌에서 커서 아래 세계 좌표를 유지하고 키보드 속도는 점진적으로 바뀐다',()=>{
  const from={x:86476,y:27148,level:4},offset={x:85,y:-42}
  const next=zoomAtCursor(from,3,offset)
  assert.ok(Math.abs(next.x+offset.x*8*longitudeScale(next)-from.x-offset.x*16*longitudeScale(from))<1e-8)
  assert.equal(next.y+offset.y*8,from.y+offset.y*16)
  const started=cameraVelocity(0,96,.016)
  assert.ok(started>0&&started<96)
  assert.ok(cameraVelocity(started,96,.016)>started)
  assert.ok(cameraVelocity(started,0,.016)<started)
  assert.equal(cameraVelocity(.09,0,.06),0)
})

test('지역 구면과 평면을 오갈 때 커서 아래 같은 지점을 유지한다',()=>{
  const offset={x:110,y:-70}
  const from={x:WORLD_WIDTH-35,y:14336,level:5}
  const anchor=surfaceRay(from,offset)!
  for(const level of [4.5,4.25,4,3.5]){
    const next=zoomAtCursor(from,level,offset)
    const ray=surfaceRay(next,offset)!
    assert.ok(Math.abs(Math.sin(ray.lon-anchor.lon))<1e-7)
    assert.ok(Math.abs(ray.lat-anchor.lat)<1e-7)
  }
})

test('근경과 지역 드래그는 같은 세계 지점을 새 포인터 위치로 옮긴다',()=>{
  const from={x:27,y:-16},to={x:74,y:32}
  for(const level of [0,1,4]){
    const old={x:86476,y:27148,level},next=dragCamera(old,from,to)
    const scale=2**level
    assert.ok(Math.abs(old.x+from.x*scale*longitudeScale(old)-next.x-to.x*scale*longitudeScale(next))<1e-8)
    assert.equal(old.y+from.y*scale,next.y+to.y*scale)
  }
  const edge={x:20,y:24000,level:0}
  assert.equal(dragCamera(edge,{x:0,y:0},{x:30,y:0}).x,WORLD_WIDTH-10)
})

test('지구본 드래그와 핀치는 포인터 아래 구면 좌표를 고정한다',()=>{
  const old={x:86476,y:27148,level:11},from={x:0,y:0},to={x:43,y:19}
  const expected=surfaceRay(old,from)!
  for(const level of [11,10.3,4.25,3]){
    const next=dragCamera(old,from,to,level),ray=surfaceRay(next,to)!
    assert.ok(Math.abs(ray.lat-expected.lat)<1e-7)
    assert.ok(Math.abs(ray.lon-expected.lon)<1e-7)
  }
  const outside=dragCamera(old,{x:130,y:0},{x:151,y:0})
  assert.ok(outside.x<old.x&&outside.level===11)
})

test('날씨는 같은 시드와 시각에 동일하고 시간 구간 경계에서 이어진다',()=>{
  const terrain=new Uint8Array(WEATHER_MAP.width*WEATHER_MAP.height*3).fill(230)
  const weather=(seed:string,hour:number)=>{
    const {slot,blend}=weatherPhase(hour)
    return sampleWeather(weatherPair(terrain,seed,slot),20000,28000,blend)
  }
  assert.deepEqual(weather('솔바람',3),weather('솔바람',27))
  assert.notDeepEqual(weather('솔바람',3),weather('은모래',3))
  const before=weather('솔바람',3-.0001),after=weather('솔바람',3+.0001)
  assert.ok(Math.abs(before.cloud-after.cloud)<1e-6)
  assert.ok(Math.abs(before.snow-after.snow)<1e-6)
})

test('지형에 따라 한랭지에는 눈이, 습한 저지에는 안개가 더 자주 나타난다',()=>{
  const w=WEATHER_MAP.width,h=WEATHER_MAP.height
  function states(cold:number,wet:number,humidity:number){
    const terrain=new Uint8Array(w*h*3)
    for(let i=0;i<w*h;i++)terrain.set([cold,wet,humidity],3*i)
    const pair=weatherPair(terrain,'솔바람',2),counts=new Map<string,number>()
    for(let j=0;j<h;j++)for(let i=0;i<w;i++){
      const x=(i+.5)/w*WORLD_WIDTH,y=(j+.5)/h*WORLD_HEIGHT
      const label=weatherLabel(sampleWeather(pair,x,y,0))
      counts.set(label,(counts.get(label)??0)+1)
    }
    return counts
  }
  assert.ok(states(255,0,90).get('Snow')!>w*h/2)
  assert.ok(states(0,255,255).get('Fog')!>w*h/4)
  assert.ok(states(0,0,255).get('Rain')!>w*h/4)
  assert.equal(states(0,0,30).get('Clear'),w*h)
})
