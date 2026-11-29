import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import fixed from './fixed.json' with {type:'json'}
import pointbars from './pointbars.json' with {type:'json'}

const forest = new Set(['taiga', 'olympic', 'danum', 'patagonia', 'mangrove'])
const round = n => Number(n.toFixed(5))

function survey(world, x, y) {
  let stream = 0, dry = 0, woodland = 0, shelfSamples = 0
  let anchor
  const grades = []
  for (let dy = -100; dy <= 100; dy += 25) {
    for (let dx = -140; dx <= 140; dx += 28) {
      const b = world.sample(x + dx, y + dy)
      if (b.water === 'stream') {
        stream++
        if (b.riverBank?.shelf?.cover > 0) shelfSamples++
        if (!anchor || dx*dx+dy*dy < anchor.distance2) {
          anchor = {x:x+dx,y:y+dy,distance2:dx*dx+dy*dy,flowX:b.flowX,flowY:b.flowY}
        }
      }
      if (b.water === 'dry') {
        dry++
        for (const {env, weight} of b.biomeBlend) if (forest.has(env)) woodland += weight
      }
      if (b.riverBank && Math.abs(b.riverBank.stageM - b.riverBank.floorM) < .18) grades.push(b.riverBank.grade)
    }
  }
  if (stream < 12 || dry < 12 || !grades.length) return
  const flow = Math.hypot(anchor.flowX,anchor.flowY)
  if (flow < .01) return
  const nx = -anchor.flowY/flow, ny = anchor.flowX/flow
  let wetWidthPx = 1
  for (const sign of [-1,1]) {
    let offset = 4
    while (offset <= 512 && world.sample(anchor.x+sign*nx*offset,anchor.y+sign*ny*offset).water === 'stream') offset += 4
    if (offset > 512) return
    wetWidthPx += offset-4
  }
  grades.sort((a, b) => a - b)
  return {streamSamples: stream, drySamples: dry, samples: 99, shelfSamples, wetWidthPx, forestWeight: round(woodland / dry),
    bankGrade: round(grades[Math.floor(grades.length / 2)])}
}

export async function findSites(repo, seed, count = 12) {
  if (!seed || !Number.isSafeInteger(count) || count < 1) throw Error('시드와 양의 정수 개수가 필요합니다.')
  const core = name => import(pathToFileURL(resolve(repo, 'src/core', name + '.ts')))
  const [{ALPINE_PLANET}, {continentalAtlas}, {FIELD_CELL, FIELD_STEP, fieldWorld}, {channelAnchor,visitChannelArc,regionPatch,DETAIL}, {seedHash}] =
    await Promise.all(['balance','continental','field-world','region','random'].map(core))
  const atlas = continentalAtlas({...ALPINE_PLANET, seed})
  const world = fieldWorld(atlas)
  const reserved=[...fixed.sites,...pointbars.sites].filter(p=>p.seed===seed)
  const overlaps=(p,x,y)=>Math.min(Math.abs(p.x-x),world.width-Math.abs(p.x-x))<320 && Math.abs(p.y-y)<232
  const cells = []
  for (const [cell, active] of atlas.rivers.active.entries()) {
    if (active && [0,3].includes(atlas.water[cell]) && atlas.downstream[cell] >= 0 &&
        atlas.rivers.incoming[cell] > 0 && atlas.runoff[cell] >= (atlas.rivers.rank[cell] >= 2 ? 3.2 : 6.4)) {
      cells.push({cell, order: seedHash(seed + '/' + cell)})
    }
  }
  cells.sort((a,b) => a.order - b.order || a.cell - b.cell)
  const pool = []
  for (const {cell} of cells) {
    const anchor = channelAnchor(atlas, cell)
    let center
    const segment=atlas.rivers.incoming[cell]>=2?4:6
    visitChannelArc(atlas,cell,{...anchor,flip:1},(x,y,k)=>{if(k===segment)center={x,y}})
    if (!center) continue
    const x = world.wrapX(Math.round(center.x * FIELD_CELL)), y = Math.round(center.y * FIELD_CELL)
    if (y < 180 || y > world.height - 180 || reserved.some(p=>overlaps(p,x,y))) continue
    // 화면 밖 한 노드까지 포함해 좌표 변형과 보간에 들어오는 발원부도 제외한다.
    const cx=Math.floor(x/FIELD_STEP),cy=Math.floor(y/FIELD_STEP)
    const patch=regionPatch(atlas,cx-12,cy-9,25,19,false,DETAIL,true)
    const mid=9*25+12
    if (patch.owner[mid]!==cell || patch.bank.along[mid]<.30 ||
      patch.owner.some((owner,i)=>owner>=0 && atlas.rivers.incoming[owner]===0 && patch.bank.along[i]<.5)) continue
    const s = survey(world, x, y)
    if (!s) continue
    let outlet = cell, toSea = 0
    while (outlet >= 0 && !atlas.marine[outlet]) { outlet = atlas.downstream[outlet]; toSea++ }
    pool.push({x, y, cell, ...s,
      elevationM: round(world.sample(x,y).site.elevationM), stepsToSea: outlet >= 0 ? toSea : null,
      incoming:atlas.rivers.incoming[cell],along:round(patch.bank.along[mid]),runoff:round(atlas.runoff[cell]),
      riverRank: atlas.rivers.rank[cell]})
    if (pool.length >= Math.max(96, 8 * count) && pool.some(p=>p.incoming>=2) && pool.some(p=>p.shelfSamples>0)) break
  }
  if (pool.length < count) throw Error(`하천과 육지를 함께 확인한 후보 ${pool.length}곳 중 ${count}곳을 선택할 수 없습니다.`)
  // 축마다 아직 뽑지 않은 지점 중 극단을 번갈아 고른다.
  const targets = [
    ['굽이 안쪽 자갈톱', p => p.shelfSamples],
    ['합류점 하류', p => p.incoming>=2 ? p.riverRank+p.incoming/10 : -Infinity],
    ['완만한 둑', p => -p.bankGrade], ['급한 둑', p => p.bankGrade],
    ['좁은 수로', p => -p.wetWidthPx], ['넓은 수로', p => p.wetWidthPx],
    ['숲이 많은 물가', p => p.forestWeight], ['개활지 물가', p => -p.forestWeight],
    ['산지 상류', p => p.elevationM / p.riverRank],
    ['해안 가까운 하류', p => p.stepsToSea === null ? -Infinity : -p.stepsToSea + .01 * p.riverRank],
    ['유량이 작은 지류', p => -p.runoff], ['차수가 높은 본류', p => p.riverRank + Math.min(.99,p.runoff/1000)],
  ]
  const sites = []
  for (let i = 0; i < count; i++) {
    const [reason, score] = targets[i % targets.length]
    pool.sort((a,b) => score(b) - score(a) || a.cell - b.cell)
    const index=pool.findIndex(p=>sites.every(site=>!overlaps(site,p.x,p.y)))
    if(index<0)throw Error('겹치지 않는 하천 후보가 부족합니다.')
    const [point]=pool.splice(index,1)
    const {x, y, ...survey} = point
    const label = !Number.isFinite(score(point)) || (reason==='굽이 안쪽 자갈톱' && !survey.shelfSamples)
      ? '일반 하천 (해당 유형 후보 소진)' : reason
    sites.push({id: 'site-' + String(i + 1).padStart(2, '0'), seed, x, y, reason:label, survey})
  }
  return {version: 2, terrainVersion: ALPINE_PLANET.terrainVersion, sites}
}
