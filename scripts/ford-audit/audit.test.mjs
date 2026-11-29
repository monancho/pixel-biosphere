import assert from 'node:assert/strict'
import test from 'node:test'
import {imageSeams,sectionSeams} from './seams.mjs'
import {matchSeams} from './match.mjs'
import {depthColors,depthLocations,difference,gravelWidth} from './metrics.mjs'
import {bendSides} from './bend.mjs'
import sol from './sites/sol.json' with {type:'json'}
import eun from './sites/eun.json' with {type:'json'}
import {validate} from './render.mjs'

const segment = (x,y,length,dx=1,dy=0) => ({x,y,length,dx,dy,endX:x+(length-1)*dx,endY:y+(length-1)*dy})

test('신규·해소는 방향과 수직거리 2px로 구분하고 대각선도 같은 거리를 쓴다',()=>{
  const h=segment(2,5,20), v=segment(2,5,20,0,1), d=segment(4,7,20,1,-1)
  const moved=segment(2,7,20), diag=segment(5,8,20,1,-1)
  const shadow=segment(2,8,20)
  const result=matchSeams([h,v,d],[moved,diag,shadow])
  assert.deepEqual(result,{addedCount:1,resolvedCount:1,added:[shadow],resolved:[v]})
  assert.deepEqual(matchSeams([d],[segment(6,8,20,1,-1)]).resolved,[d])
})

test('선분이 분할·병합돼도 겹친 표본의 합집합을 세고 60% 경계를 포함한다',()=>{
  const line=segment(0,0,40), parts=[segment(0,1,12),segment(28,-1,12)]
  for (const [a,b] of [[[line],parts],[parts,[line]]]) {
    assert.deepEqual(matchSeams(a,b),{addedCount:0,resolvedCount:0,added:[],resolved:[]})
  }
  assert.deepEqual(matchSeams([line],[parts[0],segment(1,1,12)]).resolved,[line])
  assert.deepEqual(matchSeams([line],[segment(50,0,12)]).added,[segment(50,0,12)])
})

function scene(width,height,intensity) {
  const data = Buffer.alloc(4*width*height)
  for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
    const v = intensity(x,y)
    data.set([v,v,v,255],4*(y*width+x))
  }
  return {width,height,data}
}

test('수평·수직·양쪽 대각 경계의 방향과 위치',()=>{
  for (const [dx,dy,side] of [[1,0,(x,y)=>y>=20],[0,1,x=>x>=20],[1,1,(x,y)=>y>=x],[1,-1,(x,y)=>x+y>=40]]) {
    const segments=imageSeams(scene(41,41,(x,y)=>side(x,y)?180:30))
    assert.ok(segments.some(s=>s.dx===dx && s.dy===dy && s.length>=38 &&
      Math.abs((s.x-20)*dy-(s.y-20)*dx)<=2))
  }
})

test('11픽셀은 제외하고 12픽셀은 화면 끝까지 검출',()=>{
  for (const n of [11,12]) {
    const segments=imageSeams(scene(31,n,x=>x<14?0:255))
    assert.equal(segments.filter(s=>s.dx===0).length,n===12?1:0)
  }
})

test('단면의 일정 경사와 결측은 제외하고 광학 단차를 검출',()=>{
  const width=32,height=24, f=new Float32Array(4*width*height)
  for(let i=0;i<width*height;i++) f.set([i%width*.1,NaN,NaN,i%width>=16?.5:0],4*i)
  const lines=sectionSeams(f,width,height)
  assert.deepEqual(lines.map(s=>[s.source,s.x,s.length]),[['optical',16,height]])
})

test('수심 경계, 빈 구간, 단면 없는 수면과 육지를 분리',()=>{
  const depths=[.01,.02,.05,.1,.2,.4,.401,0,.01]
  const f=new Float32Array(depths.flatMap((m,i)=>[m,i===7?NaN:0,0,.1]))
  const habitat=Uint8Array.from(depths,(_,i)=>i===8?3:1)
  const groups=depthColors(scene(9,1,()=>100),f,habitat)
  assert.deepEqual(groups.map(g=>g.pixels),[1,1,1,1,2])
  assert.deepEqual(groups[0].meanRGB,[100,100,100])
  assert.equal(groups[0].luma,100)
  assert.equal(depthColors(scene(1,1,()=>0),f.slice(0,4),[3])[0].meanRGB,null)
})

test('자갈 띠 격자 거리와 화면 끝에서 잘린 물선',()=>{
  const habitat=Uint8Array.from({length:9*9},(_,i)=>i%9<3?1:i%9<5?0:3)
  const g=gravelWidth(habitat,9,9)
  assert.equal(g.median,2)
  assert.equal(g.measured,7)
  assert.equal(g.censored,2)
})

test('화면 변화와 단면 변화, 식물 서명 누락을 따로 계산',()=>{
  const a={day:scene(3,1,()=>0),raw:scene(3,1,()=>0),sections:new Float32Array(12),roots:'원본'}
  const b={...a,day:scene(3,1,x=>x===1?10:0),sections:a.sections.slice(),roots:'변경'}
  b.sections[4]=.01
  b.sections[11]=.02
  assert.deepEqual(difference(a,b),{physical:1,optical:1,day:1,raw:0,baselineRoots:'원본',changedRoots:'변경',rootsChanged:true})
  assert.equal(difference(a,{...b,roots:null}).rootsChanged,null)
})

test('중복 지점과 폴더를 벗어나는 식별자를 거절',()=>{
  const p={id:'east',seed:'여울',x:1,y:2}
  assert.throws(()=>validate([p,{...p,id:'EAST'}]))
  assert.throws(()=>validate([{...p,id:'../east'}]))
})

test('기본 검수 지점은 연결된 구간 중간에서 고르고 합류점·안쪽 자갈톱·해안 하류를 포함한다',()=>{
  for(const {sites} of [sol,eun]){
    assert.equal(sites.length,12)
    assert.equal(new Set(sites.map(p=>p.survey.cell)).size,12)
    for(const {survey:s} of sites){
      assert(s.incoming>=1 && s.along>=.3 && s.runoff>=(s.riverRank>=2?3.2:6.4))
    }
    assert(sites.some(p=>p.reason==='합류점 하류'&&p.survey.incoming>=2))
    assert(sites.some(p=>p.reason==='굽이 안쪽 자갈톱'&&p.survey.shelfSamples>0))
    assert(sites.some(p=>p.reason==='해안 가까운 하류'&&p.survey.stepsToSea===1))
  }
})

test('양안은 회전 방향에 따라 뒤집히고 중심선과 단면 밖은 별도로 센다',()=>{
  const patch={owner:[0,0,0,-1],bank:{along:[.5,.5,.5,0],lateral:[.2,-.2,.001,0],access:[0,0,0,0]}}
  for(const dir of [1,-1]){
    const side=bendSides({},patch,()=>({x:0,y:0}),(_a,_i,_p,visit)=>{visit(1,0);visit(1,dir)},1024,16)
    assert.deepEqual([...side],dir===1?[1,2,3,0]:[2,1,3,0])
  }
})

test('실수심 변화 지도는 그대로인 습윤 표본도 분모에 넣고 마른 둑은 제외한다',()=>{
  const a={depthM:[0,.3,.2,.4,.6]},b={depthM:[0,.2,.2,.5,0],bend:[0,4,1,2,3]}
  assert.deepEqual(depthLocations(a,b),{changed:[0,0,1,1,1],wet:[0,1,1,1,1],shallower:2,deeper:1,total:3})
  assert.equal(depthColors(scene(1,1,()=>100),[0,NaN,NaN,0],[1],[.03])[1].pixels,1)
})
