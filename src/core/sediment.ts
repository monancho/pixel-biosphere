import type { ContinentalAtlas } from './continental.ts'
import { clamp,type AbioticTerrain } from './abiotic-terrain.ts'
import { channelStorage,stageAt,volumeAt } from './channel-storage.ts'
import type { Routing } from './planet-model.ts'
import { lithologies } from './geologic-history.ts'
import { depositWindSnow,removeWindSnow,type AlpineSnow } from './alpine-snow.ts'
import {traceTidalRoutes} from './tidal-route.ts'

export const grainNames=['자갈','모래','고운 흙'] as const
const density=[1800,1600,1250]
function inventory(n:number){
  return {bed:new Float64Array(n*3),mobile:new Float64Array(n*3),tidal:new Float64Array(n*3),exported:new Float64Array(3)}
}
type Stores=ReturnType<typeof inventory>
export function sedimentState(a:ContinentalAtlas,t:AbioticTerrain,stock:Float64Array){
  const n=stock.length,minerals=inventory(n),rock=new Float64Array(n),area=new Float64Array(n),bank=new Float64Array(n)
  for(let i=0;i<n;i++){
    // 하천 단면에서는 하상과 범람원이 차지하는 면적에 쌓인 두께를 사용한다.
    area[i]=t.area[i]*(a.marine[i]?1:a.water[i]===2?.70:a.rivers.active[i]?clamp(.065+Math.sqrt(a.runoff[i])*.007,.08,.36):1)
    bank[i]=.22+Math.min(5,.16*Math.sqrt(a.runoff[i]))+.08*Math.min(2,t.slope[i])
    const coarse=clamp(.12+.12*Math.min(2,t.slope[i])+.15*(1-t.regolith[i])+.07*(a.province[i]===0?1:0),.08,.67)
    const fine=clamp(.12+.27*t.regolith[i]+(a.water[i]===2?.16:0),.1,.62-coarse*.20)
    const k=i*3,total=stock[i],gravel=total*coarse,silt=total*fine
    minerals.bed[k]=gravel;minerals.bed[k+1]=total-gravel-silt;minerals.bed[k+2]=silt
    rock[i]=t.elevation[i]-(gravel/density[0]+(total-gravel-silt)/density[1]+silt/density[2])/area[i]
  }
  const curves=(a.settings.terrainVersion??0)>=7?channelStorage(a,area):undefined
  const solid=(a.settings.terrainVersion??0)>=8?Float64Array.from(area,v=>v*3*2650):null
  return {minerals,rock,area,bank,curves,solid,change:new Float64Array(n),routedChange:new Float64Array(n),
    ...(a.geology?{lithology:a.geology.lithology}:{}),
    trace:null as null|{source:number;day:number;released:Float64Array;stores:Stores},
    fixed:false,heldCell:-1,heldThickness:0,parent:new Int32Array(n).fill(-1),tidalCells:new Int32Array(0),signal:new Float64Array(n)}
}
export type SedimentState=ReturnType<typeof sedimentState>
export function tagErosion(g:SedimentState,source:number,day:number){
  g.trace={source,day,released:new Float64Array(3),stores:inventory(g.rock.length)}
}
export function bedThickness(g:SedimentState,i:number){
  const k=i*3,b=g.minerals.bed
  return (b[k]/1800+b[k+1]/1600+b[k+2]/1250)/g.area[i]
}
export function hydraulicChange(g:SedimentState,i:number){return g.fixed?0:g.change[i]-(g.heldCell===i?g.heldThickness:0)}
export function channelDepth(g:SedimentState,i:number,water:number){
  return g.curves?stageAt(g.curves,g.area[i],i,water):water/(1000*g.area[i])
}
/** 교환 면적은 기준 격자 면적에 대한 비율이다. 물은 mm, 고체는 kg/기준 m²로 적산한다. */
export class GrainFlux {
  readonly g:SedimentState
  private stores:Stores[]
  private deltas:Float64Array[]
  constructor(g:SedimentState,deltas:Float64Array[]){
    this.g=g;this.stores=g.trace?[g.minerals,g.trace.stores]:[g.minerals];this.deltas=deltas
  }
  begin(){for(let p=0;p<this.stores.length;p++)this.deltas[p].fill(0)}
  carry(i:number,j:number,fraction:number){
    const a=i*3,b=j*3
    for(let p=0;p<this.stores.length;p++){
      const stock=this.stores[p].mobile,d=this.deltas[p]
      for(let c=0;c<3;c++){const move=stock[a+c]*fraction;d[a+c]-=move;d[b+c]+=move}
    }
  }
  commit(){for(let p=0;p<this.stores.length;p++){const src=this.deltas[p],dst=this.stores[p].mobile;for(let i=0;i<src.length;i++)dst[i]+=src[i]}}
  offshore(i:number,fraction:number){
    let total=0
    for(let p=0;p<this.stores.length;p++){
      const s=this.stores[p]
      for(let c=0;c<3;c++){const k=i*3+c,m=s.mobile[k]*fraction;s.mobile[k]-=m;s.exported[c]+=m;if(!p)total+=m}
    }
    return total
  }
  weather(i:number,province:number,wet:number,temperature:number){
    const g=this.g
    if(!g.solid||!wet)return
    const k=3*i,cover=bedThickness(g,i)
    const frost=1+.6*Math.max(0,1-Math.abs(temperature)/6)
    const exposed=1/(1+cover*4)
    const material=g.lithology?lithologies[g.lithology[i]]:undefined
    const rate=material?.weathering??[.0018,.006,.0025,.004][province]
    const mass=Math.min(g.solid[i],g.area[i]*rate*exposed*frost*Math.min(8,wet))
    const gravel=mass*(material?.gravel??[.56,.18,.46,.38][province]),fines=mass*(material?.fines??[.12,.42,.19,.28][province])
    g.solid[i]-=mass;g.rock[i]-=mass/(2650*g.area[i])
    g.minerals.bed[k]+=gravel;g.minerals.bed[k+1]+=mass-gravel-fines;g.minerals.bed[k+2]+=fines
    return mass
  }
  erode(i:number,demand:number,energy:number,day:number){
    const g=this.g,s=g.minerals,tag=g.trace,k=i*3
    const total=s.bed[k]+s.bed[k+1]+s.bed[k+2];if(total<=0||demand<=0)return
    for(let c=0;c<3;c++){
      const j=k+c,mobility=c===0?clamp((energy-3)/18,0,1):c===1?clamp(energy/6,.1,1):1
      const fraction=Math.min(1,demand/total*mobility),m=s.bed[j]*fraction
      s.bed[j]-=m;s.mobile[j]+=m
      if(tag){
        const tagged=tag.stores.bed[j]*fraction;tag.stores.bed[j]-=tagged;tag.stores.mobile[j]+=tagged
        if(tag.source===i&&tag.day===day){tag.released[c]+=m-tagged;tag.stores.mobile[j]+=m-tagged}
      }
    }
  }
  settle(i:number,quiet:number,tidal=false){
    const k=i*3
    for(const p of this.stores){
      const mobile=tidal?p.tidal:p.mobile
      for(let c=0;c<3;c++){
        const rate=c===0?.79:c===1?.34:.047,amount=mobile[k+c]*(quiet===Infinity?1:Math.min(.97,quiet*rate))
        mobile[k+c]-=amount;p.bed[k+c]+=amount
      }
    }
  }
  exchange(i:number,j:number,fraction:number,fromTidal:boolean,toTidal:boolean){
    for(const p of this.stores){
      const src=fromTidal?p.tidal:p.mobile,dst=toTidal?p.tidal:p.mobile
      for(let c=0;c<3;c++){const k=i*3+c,m=src[k]*fraction;src[k]-=m;dst[j*3+c]+=m}
    }
  }
  scourFlat(i:number,shear:number){
    for(const p of this.stores)for(let c=0;c<3;c++){
      const k=3*i+c,m=p.bed[k]*Math.min(.01,shear*(c===0?.00002:c===1?.0003:.0012))
      p.bed[k]-=m;p.tidal[k]+=m
    }
  }
  sync(i:number,bed:Float64Array,mobile:Float64Array){
    const g=this.g,k=3*i,s=g.minerals
    bed[i]=s.bed[k]+s.bed[k+1]+s.bed[k+2];mobile[i]=s.mobile[k]+s.mobile[k+1]+s.mobile[k+2]
    return (s.bed[k]/1800+s.bed[k+1]/1600+s.bed[k+2]/1250)/g.area[i]
  }
}

export function tidalPaths(g:SedimentState,a:ContinentalAtlas,t:AbioticTerrain,r:Routing){
  g.tidalCells=traceTidalRoutes(a,r,i=>(g.curves?.datum[i]??t.elevation[i])+hydraulicChange(g,i),g.parent)
}
export function driftSnow(a:ContinentalAtlas,t:AbioticTerrain,snow:Float64Array,channel:Float64Array,east:Float32Array,north:Float32Array,temp:Float64Array,delta:Float64Array,seaIce?:Float64Array,heatNet?:Float64Array,alpine?:{bands:AlpineSnow;arrivals:Float64Array}){
  delta.fill(0)
  alpine?.arrivals.fill(0)
  for(let i=0;i<snow.length;i++){
    if(a.marine[i]||snow[i]<=0||temp[i]>1)continue
    const u=east[i],v=north[i],speed=Math.hypot(u,v)
    if(speed<=2)continue
    const j=Math.abs(u)>Math.abs(v)?(u>0?t.east[i]:t.west[i]):(v>0?t.north[i]:t.south[i])
    const lee=clamp((t.elevation[i]-t.elevation[j])/400,-.5,1)
    const fraction=Math.min(.16,(speed-2)*.009*(1+.55*lee))
    const transfer=alpine?removeWindSnow(alpine.bands,i,fraction)*t.area[i]:snow[i]*fraction
    delta[i]-=transfer
    if(heatNet){heatNet[i]+=.334*transfer;heatNet[j]-=.334*transfer}
    if(a.marine[j]){if(seaIce)seaIce[j]+=transfer;else channel[j]+=transfer}
    else{
      delta[j]+=transfer
      if(alpine)alpine.arrivals[j]+=transfer
    }
  }
  for(let i=0;i<snow.length;i++){
    snow[i]+=delta[i]
    if(alpine&&alpine.arrivals[i]>0)depositWindSnow(alpine.bands,i,alpine.arrivals[i]/t.area[i],north[i]*Math.sign(t.latSin[i]))
  }
}

type TidalWater={channel:Float64Array;salt:Float64Array;tidalStore:Float64Array;tidalSalt:Float64Array;tide:Float64Array}
export function advanceTide(a:ContinentalAtlas,t:AbioticTerrain,s:TidalWater,flux:GrainFlux){
  const g=flux.g
  for(const i of g.tidalCells){
    const j=g.parent[i],marine=!!a.marine[j],parentVolume=marine?s.channel:s.tidalStore,parentSalt=marine?s.salt:s.tidalSalt
    const incoming=marine?s.tide[j]:g.signal[j]
    const attenuation=marine?.95:.84
    g.signal[i]+=(incoming*attenuation-g.signal[i])*(marine?.82:.67)
    const sill=Math.max(-1.6,(g.curves?.datum[i]??t.elevation[i])+hydraulicChange(g,i))
    const target=g.curves?Math.max(0,volumeAt(g.curves,g.area[i],i,g.signal[i]-sill)-s.channel[i]):Math.max(0,g.signal[i]-sill)*g.area[i]*1000
    const diff=target-s.tidalStore[i]
    if(diff>0&&parentVolume[j]>0){
      const amount=Math.min(diff,parentVolume[j]*.14),fraction=amount/parentVolume[j],salt=parentSalt[j]*fraction
      flux.exchange(j,i,fraction,!marine,true)
      parentVolume[j]-=amount;parentSalt[j]-=salt;s.tidalStore[i]+=amount;s.tidalSalt[i]+=salt
    }else if(diff<0){
      const amount=-diff,fraction=Math.min(1,amount/s.tidalStore[i]),salt=s.tidalSalt[i]*fraction
      flux.scourFlat(i,amount/(g.area[i]*1000));flux.exchange(i,j,fraction,true,!marine)
      s.tidalStore[i]-=amount;s.tidalSalt[i]-=salt;parentVolume[j]+=amount;parentSalt[j]+=salt
    }
    if(s.tidalStore[i]>0&&s.channel[i]>0){
      const exchange=.055*Math.min(s.tidalStore[i],s.channel[i])
      const f=exchange/s.channel[i],b=exchange/s.tidalStore[i],salt=s.salt[i]*f-s.tidalSalt[i]*b
      s.tidalSalt[i]+=salt;s.salt[i]-=salt
      flux.exchange(i,i,f,false,true);flux.exchange(i,i,b,true,false)
    }
    flux.settle(i,s.tidalStore[i]>0?.075:Infinity,true)
  }
}
