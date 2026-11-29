import type {ContinentalAtlas} from './continental.ts'
import {potentialFloraAt,floraGuilds} from './potential-flora.ts'
import {DETAIL,regionPatch} from './region.ts'
import {mod} from './sphere.ts'

type Patch=ReturnType<typeof regionPatch>
const unit=(v:number)=>Math.max(0,Math.min(1,v))
const mix=(a:number,b:number,t:number)=>a+(b-a)*t
const nodesPerCell=4

// 근경의 수관층이 있는 길드, 낮은 관목이 많은 길드, 풀이 우점하는 길드를 구분한다.
// 수치는 한 개체의 배치 확률이 아니라 겹침·빈터를 포함한 지역 면적 추정치다.
const layers:Record<string,readonly [number,number,number]>={
  tropical:[.86,.07,.05],temperate:[.40,.22,.28],boreal:[.41,.19,.25],riparian:[.39,.28,.22],
  savanna:[.17,.11,.43],meadow:[0,.12,.56],scrub:[0,.31,.09],sand:[0,.07,.21],
  gravel:[0,.11,.13],crevice:[0,.04,.09],carbonate:[0,.04,.11],lava:[0,.09,.17],
  tundra:[0,.15,.19],alpine:[0,.08,.52],wetland:[0,.14,.60],bog:[0,.14,.55],
  salineflat:[0,.03,.08]
}
const guildLayers=floraGuilds.map(g=>layers[g.id])
function vegetationNode(a:ContinentalAtlas,p:Patch,index:number){
  const {scores,site}=potentialFloraAt(a,0,{patch:p,index})
  let total=0,trees=0,shrubs=0,herbs=0
  for(let k=0;k<scores.length;k++){
    if(scores[k]<=.018)continue
    const w=scores[k]**2.5,layer=guildLayers[k]
    total+=w
    if(layer){trees+=w*layer[0];shrubs+=w*layer[1];herbs+=w*layer[2]}
  }
  const timberline=2130+unit((site.annualC+8)/33)*1450
  const habitat=unit((site.warmC-5.5)/7)*unit((timberline+180-site.elevationM)/470)*(1-unit((site.snow-.35)/.50))
  if(!total||site.domain)return [0,0,0,0]
  const canopy=trees*habitat/total,shrub=shrubs/total,herb=herbs/total
  return [canopy,shrub,herb,(1-canopy-shrub-herb)*(1-site.exposure)*(1-site.snow)]
}

// 근경 식물 배치와 같은 정수 해시와 두 군락 격자다. 개체·원화는 만들지 않는다.
function grove(x:number,y:number,spacing:number,columns:number,seed:number){
  const gx=x*columns,gy=y/spacing,ix=Math.floor(gx),iy=Math.floor(gy)
  const fx=gx-ix,fy=gy-iy,u=fx*fx*(3-2*fx),v=fy*fy*(3-2*fy)
  const left=mod(ix,columns),right=(left+1)%columns
  function value(col:number,row:number){
    let h=Math.imul(col^seed,374761393)+Math.imul(row,668265263)
    h=Math.imul(h^(h>>>13),1274126177)
    return ((h^(h>>>16))>>>0)/4294967296
  }
  return mix(mix(value(left,iy),value(right,iy),u),mix(value(left,iy+1),value(right,iy+1),u),v)
}

/** 한 칸에 4×4개의 환경 표본을 두고 각 도트 중심에서 보간한다. 인접 타일은 같은 외곽 표본을 읽는다. */
export function regionFloraSampler(a:ContinentalAtlas,p:Patch){
  const {left,top,width,density}=p.grid,rows=p.waterKind.length/width,step=nodesPerCell/density
  const x0=Math.floor((left+.5)*step-.5),y0=Math.floor((top+.5)*step-.5)
  const cols=Math.floor((left+width-.5)*step-.5)-x0+2
  const height=Math.floor((top+rows-.5)*step-.5)-y0+2
  const coarse=regionPatch(a,x0,y0,cols,height,false,nodesPerCell)
  const nodes=Array.from(coarse.waterKind,(_,i)=>vegetationNode(a,coarse,i))
  const worldWidth=a.width*DETAIL,worldHeight=a.height*DETAIL
  const wideSpacing=91/16,fineSpacing=36/16
  const wide=Math.round(worldWidth/wideSpacing),fine=Math.round(worldWidth/fineSpacing)
  return (i:number)=>{
    if(p.waterKind[i])return {canopy:0,shrub:0,herb:0,openSoil:0}
    const px=left+i%width+.5,py=top+Math.floor(i/width)+.5
    const gx=px*step-.5-x0,gy=py*step-.5-y0,j=Math.floor(gy)*cols+Math.floor(gx)
    const fx=gx-Math.floor(gx),fy=gy-Math.floor(gy)
    const blend=(layer:number)=>mix(mix(nodes[j][layer],nodes[j+1][layer],fx),
      mix(nodes[j+cols][layer],nodes[j+cols+1][layer],fx),fy)
    const atY=py*DETAIL/density,y=a.spherical?mod(atY,2*worldHeight):Math.min(worldHeight,Math.max(0,atY))
    const fold=a.spherical&&y>worldHeight
    const nx=px/(density*a.width)+(fold?.5:0),ny=fold?2*worldHeight-y:y
    const texture=.58*grove(nx,ny,wideSpacing,wide,a.detailSeed^51)+.42*grove(nx,ny,fineSpacing,fine,a.detailSeed^75)
    const tree=blend(0),canopy=unit(tree*(.48+1.04*texture))
    const remaining=(1-canopy)/Math.max(.001,1-tree)
    const shrub=blend(1)*remaining,herb=blend(2)*remaining
    return {canopy,shrub,herb,openSoil:blend(3)*remaining}
  }
}
