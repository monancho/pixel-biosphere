import type { ContinentalAtlas } from './continental.ts'
import { clamp,elevationMeters } from './abiotic-terrain.ts'
import { mod } from './sphere.ts'
import { surfaceCover } from './habitat-surface.ts'

// 색은 잠재 환경을, 가중치는 같은 지점에서 겹치는 환경 조건을 나타낸다.
export const habitats=[
  ['한랭 저지',[159,163,144]],['고산 암릉·설원',[210,213,199]],
  ['냉대림 환경',[87,116,99]],['온대림 환경',[102,136,95]],
  ['다습한 열대림 환경',[56,112,92]],['초지·개방림 환경',[167,157,95]],
  ['건조 초지·관목지',[193,157,113]],['강변·범람 저지',[117,159,131]],
  ['호수',[97,156,169]],['조석 연안',[155,169,135]],['얕은 바다',[86,159,154]],
  ['외해',[46,89,115]],['하구 혼합대',[122,166,144]],
] as const
export const habitatNames=habitats.map(x=>x[0])
const unit=(x:number)=>clamp(x,0,1)
const rise=(x:number,lo:number,hi:number)=>{const w=unit((x-lo)/(hi-lo));return w*w*(3-2*w)}

/** 같은 수심·해안 인접도·담수 유입 조건을 관측칸과 해저 표본에서 함께 쓴다. */
export function marineHabitatWeights(weights:Float64Array,depth:number,coastal:number,inflow:number){
  const shelf=1-rise(depth,35,200),shore=coastal*(1-rise(depth,4,85))
  const mouth=shore*rise(inflow,3,40)
  weights[12]=mouth;weights[9]=shore-mouth;weights[10]=(1-shore)*shelf;weights[11]=(1-shore)*(1-shelf)
}

/** 면을 공유하는 이웃만 잇는다. 홀수 폭의 극 통과는 반대 자오선 양편에 같은 비용으로 닿는다. */
export function edgeNeighbors(i:number,w:number,h:number,visit:(j:number)=>void){
  const x=i%w,y=Math.floor(i/w)
  visit(y*w+mod(x-1,w));visit(y*w+mod(x+1,w))
  if(y>0)visit(i-w)
  if(y<h-1)visit(i+w)
  if(y===0||y===h-1){
    visit(y*w+mod(x+Math.floor(w/2),w))
    if(w%2)visit(y*w+mod(x+Math.ceil(w/2),w))
  }
}
export function waterDomain(a:ContinentalAtlas,i:number){
  return (a.settings.terrainVersion??0)>=10?surfaceCover(a).representative[i]:a.marine[i]?2:a.water[i]===2?1:0
}
const cache=new WeakMap<ContinentalAtlas,ReturnType<typeof buildHabitats>>()
export function connectedHabitats(a:ContinentalAtlas){
  const prior=cache.get(a)
  if(prior)return prior
  const next=buildHabitats(a);cache.set(a,next);return next
}
function buildHabitats(a:ContinentalAtlas){
  const n=a.water.length,component=new Int32Array(n),queue=new Int32Array(n)
  for(let i=0;i<n;i++)if(!component[i]){
    const id=i+1,medium=waterDomain(a,i)
    component[i]=id;queue[0]=i
    let end=1
    for(let q=0;q<end;q++)edgeNeighbors(queue[q],a.width,a.height,j=>{
      if(!component[j]&&waterDomain(a,j)===medium){component[j]=id;queue[end++]=j}
    })
  }
  const primary=new Uint8Array(n),secondary=new Uint8Array(n),first=new Float32Array(n),second=new Float32Array(n)
  const colors=new Uint8ClampedArray(n*3),weights=new Float64Array(habitats.length)
  const upstream=new Int32Array(n).fill(-1)
  for(let i=0;i<n;i++){
    const out=a.downstream[i]
    if(out>=0&&(upstream[out]<0||a.runoff[i]>a.runoff[upstream[out]]))upstream[out]=i
    const domain=waterDomain(a,i),z=elevationMeters(a.elevation[i]),temp=a.temperature[i],rain=a.rain[i]
    weights.fill(0)
    if(domain===2){
      marineHabitatWeights(weights,-z,a.margin&&a.margin.land[i]>=0?1:0,a.rivers.active[i]?a.runoff[i]:0)
    }else if(domain===1){weights[8]=1}else{
      const lat=Math.abs((Math.floor(i/a.width)+.5)*2/a.height-1)
      const warmSeason=temp+2+lat*(6+13*unit(a.coast[i]/(a.width*.15)))
      const cold=1-rise(warmSeason,4,13)
      const alpine=rise(z,1300,3600)*Math.max(cold,1-rise(warmSeason,8,20))
      const lowland=1-alpine
      const flood=a.rivers.active[i]?(.25+.65*rise(a.runoff[i],8,90))*(1-rise(z,200,1250)):0
      weights[7]=flood;weights[1]=(1-flood)*alpine;weights[0]=(1-flood)*lowland*cold
      const mild=(1-flood)*lowland*(1-cold),dry=1-rise(rain,.19,.39),forest=rise(rain,.35,.62)
      const boreal=1-rise(temp,1,10),tropical=rise(temp,16,24)*rise(rain,.48,.75)
      weights[6]=mild*dry;weights[5]=mild*(1-dry)*(1-forest)
      const woods=mild*(1-dry)*forest
      weights[2]=woods*boreal;weights[4]=woods*(1-boreal)*tropical
      weights[3]=woods*(1-boreal)*(1-tropical)
    }
    let best=-1,next=-1,red=0,green=0,blue=0
    for(let k=0;k<weights.length;k++){
      const v=weights[k],rgb=habitats[k][1]
      if(best<0||v>weights[best]){next=best;best=k}else if(next<0||v>weights[next])next=k
      red+=rgb[0]*v;green+=rgb[1]*v;blue+=rgb[2]*v
    }
    primary[i]=best;secondary[i]=next;first[i]=weights[best];second[i]=weights[next]
    colors[3*i]=red;colors[3*i+1]=green;colors[3*i+2]=blue
  }
  return {component,primary,secondary,first,second,colors,upstream}
}
