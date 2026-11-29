import type { buildDrainage } from './continental.ts'

type Drainage=Pick<ReturnType<typeof buildDrainage>,'water'|'runoff'|'order'|'downstream'|'spill'>

/** 본편의 배수망을 따라 작은 지류까지 추출한다. 호수를 건너는 물은 같은 유역에 남는다. */
export function riverNetwork(a:Drainage){
  const n=a.water.length
  const threshold=Math.max(1.15,3.2*Math.sqrt(n/32768))
  const active=new Uint8Array(n),incoming=new Uint8Array(n),rank=new Uint8Array(n)
  const first=new Int32Array(n).fill(-1),sibling=new Int32Array(n).fill(-1),primary=new Int32Array(n).fill(-1)
  const stem=new Int32Array(n).fill(-1),reach=new Int32Array(n).fill(-1)
  let sources=0,junctions=0,example=-1
  for(const i of a.order){
    const land=a.water[i]===0||a.water[i]===3
    if(!incoming[i]&&!(land&&(a.water[i]===3||a.runoff[i]>=threshold)))continue
    active[i]=1
    let highest=0,equal=0
    for(let j=first[i];j>=0;j=sibling[j]){
      const p=primary[i]
      if(p<0||a.runoff[j]>a.runoff[p]||(a.runoff[j]===a.runoff[p]&&j<p))primary[i]=j
      if(rank[j]>highest){highest=rank[j];equal=1}else if(rank[j]===highest)equal++
    }
    rank[i]=highest===0?1:highest+(equal>1?1:0)
    stem[i]=primary[i]<0?i:stem[primary[i]]
    reach[i]=incoming[i]===1?reach[primary[i]]:i
    if(!incoming[i])sources++
    if(land&&incoming[i]>=2){
      junctions++
      if(example<0||rank[i]>rank[example]||(rank[i]===rank[example]&&a.runoff[i]>a.runoff[example]))example=i
    }
    const j=a.downstream[i]
    if(j>=0){sibling[i]=first[j];first[j]=i;incoming[j]++}
  }
  const head=new Float32Array(n)
  for(let k=n-1;k>=0;k--){
    const i=a.order[k],j=a.downstream[i]
    head[i]=a.water[i]===1?0:Math.max(a.spill[i],j>=0?head[j]:-Infinity)
  }
  const network={active,incoming,rank,first,sibling,primary,stem,reach,head,sources,junctions,example}
  return network as typeof network & {bankReferenceM?:Float64Array}
}
export type RiverNetwork=ReturnType<typeof riverNetwork>

export function nextRiverNode(down:Int32Array,network:RiverNetwork,i:number){
  let j=down[i]
  while(j>=0&&network.incoming[j]===1&&down[j]>=0)j=down[j]
  return j
}
