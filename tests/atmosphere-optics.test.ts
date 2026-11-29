import assert from 'node:assert/strict'
import test from 'node:test'
import { columnVisibility,litHorizontal,shortwave,sightTransmission } from '../src/core/atmosphere-optics.ts'
import { heatFlux,solarFlux } from '../src/core/column-energy.ts'
import { airVeil,columnReading,newAirLight,sampleAirLight,viewAtmosphere } from '../src/ui/atmosphere-light.ts'

test('수평 직달·산란 합으로 표면 흡수와 반사를 닫고 밤에는 입사를 0으로 둔다',()=>{
  for(const mu of [-1,-.001,0,.001,.09,.42,1]){
    for(const cloud of [0,.15,.60,.99,1]){
      const light=shortwave(mu,cloud)
      assert.equal(light.total,light.directHorizontal+light.diffuseHorizontal)
      assert(light.directHorizontal>=0&&light.diffuseHorizontal>=0)
      assert(light.total<=Math.max(0,mu)*solarFlux)
      const reflectance=.43
      const absorbed=heatFlux(light.total/solarFlux,reflectance,12,10,3,11,.25).absorbed
      assert(Math.abs(absorbed+light.total*reflectance-light.total)<1e-10)
      if(mu<=0)assert.equal(light.total,0)
    }
  }
})

test('구름·태양 저각·국지 차폐가 직달과 산란의 몫을 달리한다',()=>{
  const clear=shortwave(.9,0),overcast=shortwave(.9,1),low=shortwave(.06,0)
  assert(overcast.directHorizontal<clear.directHorizontal*.01)
  assert(overcast.diffuseHorizontal>clear.diffuseHorizontal)
  assert(overcast.total<clear.total)
  assert(low.diffuseHorizontal/low.total>clear.diffuseHorizontal/clear.total)
  assert.equal(litHorizontal(clear.directHorizontal,clear.diffuseHorizontal,0),clear.diffuseHorizontal)
  assert.equal(litHorizontal(clear.directHorizontal,clear.diffuseHorizontal,1),clear.total)
  assert.equal(litHorizontal(overcast.directHorizontal,overcast.diffuseHorizontal,0),overcast.total)
})

test('같은 습도에서도 맑고 약풍인 냉각 분지와 바람·일사·해양이 안개를 구분한다',()=>{
  const valley=columnVisibility(.88,-1,300,1,-.3,0,false)
  const ridge=columnVisibility(.88,-1,-300,1,-.3,0,false)
  const windy=columnVisibility(.88,-1,300,12,-.3,0,false)
  const daytime=columnVisibility(.88,3,300,1,.8,0,false)
  const overcast=columnVisibility(.88,-1,300,1,-.3,1,false)
  assert(valley.fog>0&&valley.visibilityM<ridge.visibilityM)
  for(const x of [ridge,windy,daytime,overcast])assert.equal(x.fog,0)
  assert.equal(columnVisibility(.4,-7,300,.1,-.3,0,false).fog,0)
  assert.equal(columnVisibility(.88,-1,300,1,-.3,0,true).fog,0)
  assert(columnVisibility(.97,-5,0,1,.8,.5,true).fog>0)
})

test('근거리·원거리의 거리별 소산과 시정 기준 5%가 일치한다',()=>{
  for(const [rh,relief] of [[.3,0],[.99,90],[1.3,350]]){
    const v=columnVisibility(rh,-1,relief,2,-.5,0,false)
    const t=(length:number)=>sightTransmission(v.extinctionPerM,length)
    assert.equal(t(0),1)
    assert(t(50)>t(500)&&t(500)>t(5000))
    assert(Math.abs(t(200)*t(350)-t(550))<1e-12)
    assert(Math.abs(t(v.visibilityM)-.05)<1e-12)
  }
})

test('일몰 사이 관측표와 지표의 직달이 함께 꺼지고 시정 거리에서 빛의 5%가 남는다',()=>{
  const hours=[.0001,.01].map((extinction,k)=>({
    directHorizontal:Float32Array.of(k?0:500),diffuseHorizontal:Float32Array.of(k?0:100),
    fog:Float32Array.of(k),extinctionPerM:Float32Array.of(extinction)
  }))
  const fields=viewAtmosphere(hours,1.5)!,air=newAirLight()
  for(const sun of [-.1,0,.03,.8]){
    const q=columnReading(fields,0,sun)
    sampleAirLight(air,fields,0,0,0,0,0,0,sun,0)
    assert(Math.abs(air.beam-Math.min(1,q.direct/(solarFlux*.46)))<1e-10)
    assert(q.direct+q.diffuse<=Math.max(0,sun)*solarFlux+.000001)
    assert(Math.abs(sightTransmission(air.extinction,q.visibilityM)-.05)<1e-10)
    assert.equal(q.fog,.5)
  }
})

test('지역과 구면의 시각 보간은 격자 경계에서 연속이고 지평선 아래로 직달광이 새지 않는다',()=>{
  const hours=[0,1].map(k=>({
    directHorizontal:Float32Array.of(200+200*k,400+200*k),
    diffuseHorizontal:Float32Array.of(100,100),
    fog:Float32Array.of(0,1),extinctionPerM:Float32Array.of(.00005,.009)
  }))
  assert.equal(viewAtmosphere(undefined,2),null)
  const f=viewAtmosphere(hours,1.5)!
  assert.equal(viewAtmosphere(hours,1.5),f)
  assert(Math.abs(f.direct[0]*solarFlux-300)<.001)
  const a=newAirLight(),b=newAirLight(),c=newAirLight()
  sampleAirLight(a,f,0,1,0,1,1,.4,.8,0)
  sampleAirLight(b,f,1,1,1,1,0,.4,.8,0)
  assert.deepEqual(a,b)
  sampleAirLight(c,f,1,1,1,1,0,0,.8,0,0)
  assert(c.red<a.red&&c.beam===0)
  assert.equal(c.hazeRed,a.hazeRed)
  assert(airVeil(a,0,4)>airVeil(a,0,1))
  assert(airVeil(a,300,1)===0)
  sampleAirLight(b,f,0,1,0,1,1,.4,-.2,0)
  assert(b.beam===0&&b.hazeRed<a.hazeRed)
})
