import {ALPINE_PLANET} from '@planet/core/balance.ts'
import {continentalAtlas} from '@planet/core/continental.ts'
import {observationWorld} from '@planet/core/field-observation.ts'
import {makeFieldPlants} from '@planet/ui/field-plants.ts'
import {groundWindowCache} from '@planet/ui/field-ground-cache.ts'
import {fieldRenderer, fieldSun} from '@planet/ui/field-light.ts'
import {seasonSampler} from '@planet/core/field-weather.ts'
import {FIELD_CELL,FIELD_STEP} from '@planet/core/field-world.ts'
import {channelAnchor,visitChannelArc,regionPatch,DETAIL} from '@planet/core/region.ts'
import {bendSides} from './bend.mjs'

function base64(bytes) {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 12000) bin += String.fromCharCode(...bytes.subarray(i,i+12000))
  return btoa(bin)
}

export async function sample({seed, x, y}) {
  const W = 320, H = 232, step = 48, bleed = 15, w = W+step+2*bleed, h = H+step+2*bleed
  const atlas = continentalAtlas({...ALPINE_PLANET, seed})
  const {normal, observed} = observationWorld(atlas, {kind:'river', offsetM:0})
  const center = (v, size, buffered) => Math.floor((v-size/2)/step)*step-bleed+Math.floor(buffered/2)
  const site = observed.windowAt(center(x,W,w), center(y,H,h), w,h)
  const left = site.wrapX(x-W/2-site.originX), top = y-H/2-site.originY
  if (left+W > w || top < 0 || top+H > h) throw Error('화면이 행성 경계를 벗어납니다.')
  const placement = normal === observed ? site : {...site, sample:normal.sample}
  site.seasonAt = placement.seasonAt = seasonSampler(atlas,placement,91)
  const ground = groundWindowCache()(site,w,h)
  const plants = await makeFieldPlants(site,ground,w,h,placement)
  const renderer = fieldRenderer(site,ground,plants,w,h)
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d'), png = () => canvas.toDataURL().split(',')[1]
  renderer.relight(fieldSun(0,.75))
  ctx.drawImage(renderer.render(0,0,{x:left,y:top,width:W,height:H}),left,top,W,H,0,0,W,H)
  const day = png()
  const data = ctx.createImageData(W,H)
  const sections = new Float32Array(W*H*4), habitat = new Uint8Array(W*H)
  const depthM=new Float32Array(W*H), bend=new Uint8Array(W*H)
  const x0=x-W/2,y0=y-H/2,gridX=Math.floor(x0/FIELD_STEP),gridY=Math.floor(y0/FIELD_STEP)
  const cols=Math.floor((x0+W-1)/FIELD_STEP)-gridX+1, rows=Math.floor((y0+H-1)/FIELD_STEP)-gridY+1
  const patch=regionPatch(atlas,gridX,gridY,cols,rows,false,DETAIL,true)
  const sides=bendSides(atlas,patch,channelAnchor,visitChannelArc,FIELD_CELL,FIELD_STEP)
  for (let py = 0; py < H; py++) {
    const j = (py+top)*w+left
    data.data.set(ground.rgb.subarray(4*j,4*(j+W)),4*py*W)
    for (let px = 0; px < W; px++) {
      const i = py*W+px, b = site.sample(site.wrapX(x-W/2+px),y-H/2+py), c = b.riverBank
      sections.set([c ? c.stageM-c.floorM : 0, c?.grade ?? NaN, c?.cut ?? NaN, b.depth ?? 0],4*i)
      depthM[i]=b.water==='dry'?0:b.site.depthM
      bend[i]=c?.shelf?.cover>0 ? 4 : sides[(Math.floor((y0+py)/FIELD_STEP)-gridY)*cols+Math.floor((x0+px)/FIELD_STEP)-gridX]
      // 수면 종류와 안정된 마른 둑을 기록해 광학색과 독립적으로 폭을 센다.
      habitat[i] = b.water === 'stream' ? 1 : b.water !== 'dry' ? 2 : (c?.stable ?? 1) >= .5 ? 3 : 0
    }
  }
  ctx.putImageData(data,0,0)
  return {day, raw:png(), sections:base64(new Uint8Array(sections.buffer)), habitat:base64(habitat),
    depthM:base64(new Uint8Array(depthM.buffer)),bend:base64(bend),
    roots:plants.rootSignature?.() ?? null}
}
