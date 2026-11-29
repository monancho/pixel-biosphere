import type {FieldSite} from './field-types.ts'

const unit=(x:number)=>Math.max(0,Math.min(1,x))

/** 위치는 세계 픽셀, 높이와 수심은 근경 바닥과 공유하는 정규화 단위다. */
export type RockWakeSource={
  x:number;y:number;width:number;height:number;relief:number;depth:number
  flowX:number;flowY:number;energy:number;phase:number
}
type WakeMap={wakeWeight:Float32Array;wakePhase:Float32Array}

/** 수면으로부터의 거리와 그 자리 유량에 따라, 깊이 잠긴 돌의 흔적을 없앤다. */
export function rockWakeStrength(rock:RockWakeSource){
  if(rock.width<5||rock.depth<=.004||rock.energy<=.035||Math.hypot(rock.flowX,rock.flowY)<.08)return 0
  const clearance=Math.max(0,rock.depth-rock.relief)
  const influence=.045+.70*rock.relief
  const shallow=unit(1-clearance/influence),wet=unit(rock.depth/.05)
  return shallow*shallow*wet*unit((rock.energy-.035)*2.65)
}

/** 두 어깨에서 흘러나온 물결을 하류 접선에 따라 몇 픽셀씩 추적한다. */
export function stampRockWake(site:FieldSite,rock:RockWakeSource,localX:number,localY:number,
                             map:WakeMap,width:number,height:number){
  const strength=rockWakeStrength(rock)
  if(strength<.012)return false
  const speed=Math.hypot(rock.flowX,rock.flowY),dx=rock.flowX/speed,dy=rock.flowY/speed
  const along=.5*Math.hypot(rock.width*dx,rock.height*dy)
  const across=.5*Math.hypot(rock.width*dy,rock.height*dx)
  const length=Math.min(33,4+.82*rock.width+8*rock.energy)
  const wavelength=3.3+.19*across+1.4*rock.energy
  let painted=false
  for(const side of [-1,1]){
    let sx=dx*along*.42-dy*across*.77*side,sy=dy*along*.42+dx*across*.77*side
    let tx=dx,ty=dy
    for(let n=0;n<=length;n++){
      const t=n/length
      if(n%2===0){
        const sample=site.sample(site.wrapX(rock.x+Math.round(sx)),rock.y+Math.round(sy))
        if(sample.water!=='stream'||sample.depth<.002)break
        const norm=Math.hypot(sample.flowX,sample.flowY)
        if(norm<.045)break
        tx=sample.flowX/norm;ty=sample.flowY/norm
      }
      const weight=strength*(1-t)**1.2*Math.min(1,(n+1)/2)
      const phase=(n/wavelength+rock.phase+side*.12)*Math.PI*2
      // 파봉의 위상은 돌에서 출발한 거리로 고정한다. 타일 원점은 표본 범위만 제한한다.
      const radius=.80+Math.min(.45,across*.044)*(1-t)
      const ix=Math.floor(sx),iy=Math.floor(sy)
      for(let v=iy-1;v<=iy+2;v++)for(let u=ix-1;u<=ix+2;u++){
        const x=localX+u,y=localY+v
        if(x<0||x>=width||y<0||y>=height)continue
        const distance=Math.hypot(sx-u,sy-v)
        const gain=Math.fround(weight*Math.max(0,1-distance/radius))
        const i=y*width+x
        if(gain<=map.wakeWeight[i])continue
        map.wakeWeight[i]=gain;map.wakePhase[i]=phase
        painted=true
      }
      const spread=(.31-.48*t)*side
      sx+=tx-ty*spread;sy+=ty+tx*spread
    }
  }
  return painted
}

/** 양의 값은 하류로 진행하는 짧은 파봉, 음의 값은 그 뒤의 어두운 골이다. */
export function wakeRipple(weight:number,phase:number,time:number){
  const wave=Math.cos(phase-time*4.1),crest=Math.max(0,wave)
  return weight*(crest*crest*.88+.12*wave-.27*Math.max(0,-wave))
}
