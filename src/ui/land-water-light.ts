const unit=(value:number)=>Math.max(0,Math.min(1,value))

/** 수면을 건너는 입사·출사 거리를 합친 간이 광학 두께. 수심 단위는 m. */
export function visibleBed(depth:number,sediment:number,sunUp:number){
  const cosine=unit(sunUp)
  const refracted=Math.sqrt(1-(1-cosine*cosine)/(1.333*1.333))
  return Math.exp(-Math.max(0,depth)*(.93+3.0*unit(sediment))*(1/refracted+1.04))
}

/** 넓은 사면과 개별 암면의 노출을 따로 계산해 가파른 곳도 방향을 구별한다. */
export function facetLight(local:number,broad:number,grade:number,beam:number,sunUp:number){
  const direct=unit(beam),daylight=unit(sunUp*3.2)
  const face=local/Math.sqrt(.08+grade*grade)
  const diffuse=-Math.min(5,grade*5)*(.35+.65*daylight)
  // 지역 법선에는 이미 대륙 경사가 들어 있다. 넓은 사면은 미약한 저주파 보정만 보탠다.
  const directed=(43*face+5*Math.tanh(broad/27))*direct
  return Math.round((diffuse+directed)/2)*2
}

/** 수심이 0에 가까워질수록 바닥색과 이어지며 수면 반사는 바닥 투과율과 별도로 더한다. */
export function freshwaterRGB(out:Float64Array,depth:number,sediment:number,up:number,beam:number,
    sand:number,gravel:number,texture:number,glint:number,ice:number){
  const mud=unit(sediment),through=visibleBed(depth,mud,up)
  const skin=1-Math.exp(-Math.max(0,depth)*35)
  const sky=skin*(.13+.10*unit(1-up))*(.42+.58*unit(beam))
  const shallow=through*(1-sky),column=1-through
  const shine=glint*skin
  out[0]=(127+23*sand+texture)*shallow+(42+59*mud)*column+81*through*sky+shine
  out[1]=(128+15*sand+texture)*shallow+(112+10*mud)*column+164*through*sky+shine
  out[2]=(111+14*gravel+texture)*shallow+(127-33*mud)*column+177*through*sky+shine
  out[0]+=(200-out[0])*ice;out[1]+=(219-out[1])*ice;out[2]+=(218-out[2])*ice
}
