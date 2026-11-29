import type {FieldLight} from './field-types.ts'

const unit=(v:number)=>Math.min(1,Math.max(0,v))
type Season={phase:number;strength:number;dryness:number}
// 초지 원화의 계절별 높이·피복·색 전이를 일 년 주기의 연속값으로 읽는다.
const grasses=[
  [.61,.80,115,130,82],[1,1,111,128,79],[.86,.89,154,136,86],[.42,.56,139,130,105]
]
export function grassGrowth(season:Season|undefined,persistence:number){
  if(!season)return {height:1,visible:true,r:110,g:119,b:85}
  const strength=unit(season.strength),dry=unit(season.dryness)
  const seasonIndex=(season.phase%1+1)%1*4,index=Math.floor(seasonIndex)%4
  const a=grasses[index],b=grasses[(index+1)%4],p=seasonIndex%1,t=p*p*(3-2*p)
  const blend=(k:number)=>a[k]+(b[k]-a[k])*t
  const dormant=strength*(1-blend(0))
  const stem=persistence<.12
  const height=(1-dormant*(stem?.37:1))*(1-dry*(stem?.08:.25))
  const color=(base:number,k:number,bleach:number)=>base+(blend(k)-base)*strength+dry*bleach
  return {height,visible:persistence<1-strength*(1-blend(1))-.14*dry,
    r:color(110,2,19),g:color(119,3,9),b:color(85,4,4)}
}

/** 휜 잎의 법선에 맞춰 입사광과 반벡터를 거꾸로 회전한다. 목질부의 층은 회전량이 0이다. */
export function foliageLamp(light:FieldLight,flip:boolean,bend:number){
  const sign=flip?-1:1,x=sign*light.x,y=light.y,z=light.z
  const theta=bend*sign*.15,c=Math.cos(theta),s=Math.sin(theta),hx=x,hy=y,hz=1+z
  const half=1/(Math.hypot(hx,hy,hz)||1)
  return {x:x*c-y*s,y:y*c+x*s,z,hx:(hx*c-hy*s)*half,hy:(hy*c+hx*s)*half,hz:hz*half,
    back:Math.max(0,-z)**1.35,power:Math.max(0,light.power),sky:unit(light.ambient??1)}
}
type LeafLamp=ReturnType<typeof foliageLamp>
export function shadeTissue(out:Float32Array,l:LeafLamp,nx:number,ny:number,nz:number,leaf:number,ao:number,cover:number,skyCover=0){
  const direct=l.power*(1-.92*unit(cover)),open=.45+.55*ao
  const dot=unit(nx*l.x+ny*l.y+nz*l.z),diffuse=.66*dot+.34*Math.round(dot*6)/6
  const spec=unit(nx*l.hx+ny*l.hy+nz*l.hz)
  // 두꺼운 수피·그늘진 잎 기부보다 얇고 트인 잎 가장자리에서 역광·표면 반사가 살아난다.
  const thin=unit((leaf-.18)/.82)
  out[0]=.74*l.sky*(1-.20*unit(skyCover))*(.80+.20*ao)+direct*.46*diffuse*open
  out[1]=direct*thin*l.back*unit(.44+.58*(nx*l.x+ny*l.y))*(.38+.62*ao)
  out[2]=direct*(.015+.105*thin)*spec**8*open
}
