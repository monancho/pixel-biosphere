import type {FieldBiome,FieldSite} from './field-types.ts'

// 고산 근경의 노출 암면. 지역 고도와 층서 위상을 세계 좌표에서 읽어
// 단단한 층이 사면과 만나는 선을 암벽으로, 그 아래를 낙석 부채꼴로 둔다.
// 모든 값은 세계 좌표의 함수이고 캐시는 세계 정렬 묶음이라 창·타일 위치와 조회 순서에 무관하다.
const unit=(n:number)=>Math.min(1,Math.max(0,n))
const smooth=(t:number)=>t*t*(3-2*t)
const rise=(x:number,a:number,b:number)=>smooth(unit((x-a)/(b-a)))
const mod=(x:number,size:number)=>(x%size+size)%size

function hash(x:number,y:number,seed:number){
  let n=Math.imul(x^seed,1597334677)^Math.imul(y,3812015801)
  n=Math.imul(n^n>>>16,2246822519)
  n=Math.imul(n^n>>>13,3266489917)
  return ((n^n>>>16)>>>0)/4294967296
}
function lattice2(x:number,y:number,seed:number){
  const i=Math.floor(x),j=Math.floor(y),u=smooth(x-i),v=smooth(y-j)
  const a=hash(i,j,seed),b=hash(i+1,j,seed),c=hash(i,j+1,seed),d=hash(i+1,j+1,seed)
  return a+(b-a)*u+(c-a+(d-c-b+a)*u)*v
}

/** 단단한 층 한 주기의 고도 두께(m). 층서 위상 1 px마다 같은 층이 BEDDING_GRADE m씩 높아진다. */
export const UNIT_M=95
export const BEDDING_GRADE=.9
const LATTICE=16,NODE=8,CHUNK=16,TALUS_REACH=21,TALUS_STEP=8
const reach=[2,4,7,11,16,21]

export type Outcrop={
  /** 암반 노출 전체(0–1) = 햇빛 받는 윗면(cap) + 그늘진 수직면(cliff) */
  face:number;cap:number;cliff:number
  /** 윗면 가장자리의 밝은 턱, 수직면 아래쪽의 어두운 기슭, 절리, 세로 홈(0, .5, 1) */
  lip:number;foot:number;joint:number;flute:number
  /** 암벽 바로 아래 땅의 그늘과 굴러 내려온 암설 */
  shadow:number;talus:number
  /** 사면 아래 방향 단위 벡터와 경사(m/px) */
  fallX:number;fallY:number;slope:number
}

/** 근경의 행성 기반 고산 지면이 암면 띠를 드러낼 수 있는 비율. 강과 물가, 저지, 숲, 적설지는 0이다. */
export function highlandShare(b:Pick<FieldBiome,'site'|'depth'|'riverBank'|'water'|'biomeBlend'|'env'>){
  const s=b.site
  if(s.elevationM<=2050||b.depth>.002||b.riverBank||b.water!=='dry')return 0
  let bare=0,wood=0,snow=0
  const blend=b.biomeBlend?.length?b.biomeBlend:[{env:b.env,weight:1}]
  for(const e of blend){
    if(e.env==='rocky'||e.env==='lava'||e.env==='karst')bare+=e.weight
    else if(e.env==='snow')snow+=e.weight
    else if(e.env==='svalbard')bare+=.75*e.weight
    else if(e.env==='rainier'||e.env==='mojave'||e.env==='fynbos')bare+=.38*e.weight
    else if(e.env==='taiga'||e.env==='patagonia'||e.env==='olympic'||e.env==='danum')wood+=e.weight
  }
  // 눈이 덮는 곳은 적설 경계와 눈 위 돌 배치를 그대로 둔다.
  return rise(s.elevationM,2050,2850)*rise(bare+.40*s.exposure+.18*s.rockBed,.30,.72)*(1-rise(wood,.15,.5))*
    (1-rise(snow,.05,.3))*(1-rise(s.snow,.45,.8))
}

type Field={prime:(left:number,top:number,sw:number,sh:number,step:number,elev:Float32Array)=>void;at:(x:number,y:number)=>Outcrop;debris:(x:number,y:number)=>{face:number;talus:number;fallX:number;fallY:number}}
const fields=new WeakMap<FieldSite['sample'],Field>()

// 노드 필드: 층서 높이와 기울기, 주향 좌표, 사면 방향, 등고선 굽힘·정렬 감쇠, 낙석(늦게 채움)
// 층 번호(K)에 딸린 주향 방향 매개변수(두께 px, 끊김 감쇠)도 노드에서 한 번만 정한다.
const L=0,LX=1,LY=2,ALONG=3,FX=4,FY=5,SLOPE=6,KEEP=7,TALUS=8,WIDTH=9,TAPER=10,FIELDS=11

export function outcropField(site:FieldSite):Field|undefined{
  const strata=site.strata
  if(!strata)return undefined
  const saved=fields.get(site.sample)
  if(saved)return saved
  const seed=site.seed,world=site.worldWidth
  // 주향 좌표는 층면 축 둘레 각도라 한 바퀴가 정확히 2×세계 높이(px)다. 주향 방향 무늬는 이 주기를 정수로 나눈 칸을 써서
  // 행성 이음매에서도 맞물린다.
  const turn=2*site.worldHeight
  function ring(a:number,len:number,row:number,salt:number){
    const n=Math.max(1,Math.round(turn/len)),t=mod(a,turn)*n/turn,i=Math.floor(t),s=smooth(t-i)
    const lo=hash(i,row,seed+salt),hi=hash((i+1)%n,row,seed+salt)
    return lo+(hi-lo)*s
  }
  const cell={i:0,f:0,size:0}
  function ringCell(a:number,len:number){
    const n=Math.max(1,Math.round(turn/len)),t=mod(a,turn)*n/turn
    cell.i=Math.floor(t);cell.f=t-cell.i;cell.size=turn/n
    return cell
  }

  // 8px 격자의 고도·층서 위상·주향 좌표
  const cols=Math.round(world/LATTICE),rows=Math.floor(site.worldHeight/LATTICE),latticeCols=Math.ceil(cols/CHUNK)
  const lattice=new Map<number,Float64Array>()
  let latticeKey=-1,latticeChunk:Float64Array=new Float64Array(0),latticeAt=0
  function latticeNode(ix:number,iy:number){
    ix=mod(ix,cols);iy=Math.max(0,Math.min(rows,iy))
    const cx=Math.floor(ix/CHUNK),cy=Math.floor(iy/CHUNK),key=cy*latticeCols+cx
    if(key!==latticeKey){
      let chunk=lattice.get(key)
      if(!chunk){
        if(lattice.size>=1024)lattice.delete(lattice.keys().next().value!)
        chunk=new Float64Array(3*CHUNK*CHUNK).fill(NaN);lattice.set(key,chunk)
      }
      latticeKey=key;latticeChunk=chunk
    }
    const k=3*((iy-cy*CHUNK)*CHUNK+ix-cx*CHUNK)
    if(latticeChunk[k]!==latticeChunk[k]){
      const x=ix*LATTICE,y=Math.min(site.worldHeight-1,iy*LATTICE),st=strata!(x,iy*LATTICE)
      // 지면 패스가 이미 읽은 고도(Float32)로 채울 수도 있으므로 언제나 같은 정밀도로 저장한다.
      ;latticeChunk[k]=Math.fround(site.sample(x,y).elevation);latticeChunk[k+1]=st.phase;latticeChunk[k+2]=st.along
    }
    latticeAt=k
    return latticeChunk
  }
  /** 지면 패스의 4px 고도 격자(세계 정렬)에서 8px 격자 꼭짓점을 미리 채운다. 같은 지점의 같은 값이다. */
  function prime(left:number,top:number,sw:number,sh:number,step:number,elev:Float32Array){
    for(let y=0;y<sh;y++){
      const wy=(top+y)*step
      if(wy<0||wy>site.worldHeight-1||mod(wy,LATTICE))continue
      for(let x=0;x<sw;x++){
        const wx=(left+x)*step
        if(mod(wx,LATTICE))continue
        const ix=mod(wx/LATTICE,cols),iy=wy/LATTICE
        const cx=Math.floor(ix/CHUNK),cy=Math.floor(iy/CHUNK),key=cy*latticeCols+cx
        let chunk=lattice.get(key)
        if(!chunk){
          if(lattice.size>=1024)lattice.delete(lattice.keys().next().value!)
          chunk=new Float64Array(3*CHUNK*CHUNK).fill(NaN);lattice.set(key,chunk)
          latticeKey=-1
        }
        const k=3*((iy-cy*CHUNK)*CHUNK+ix-cx*CHUNK)
        if(chunk[k]===chunk[k])continue
        const st=strata!(ix*LATTICE,wy)
        chunk[k]=elev[y*sw+x];chunk[k+1]=st.phase;chunk[k+2]=st.along
      }
    }
  }
  // 균일 3차 B-스플라인(값·1차·2차 미분). 지역 표본 사이의 겹선형 꺾임이 띠의 지그재그로 나오지 않는다.
  const bw=new Float64Array(4),bd=new Float64Array(4),bs=new Float64Array(4)
  const cw=new Float64Array(4),cd=new Float64Array(4),cs=new Float64Array(4)
  function basis(t:number,w:Float64Array,d:Float64Array,s:Float64Array){
    const r=1-t
    w[0]=r*r*r/6;w[1]=(3*t*t*t-6*t*t+4)/6;w[2]=(-3*t*t*t+3*t*t+3*t+1)/6;w[3]=t*t*t/6
    d[0]=-r*r/2;d[1]=(3*t*t-4*t)/2;d[2]=(-3*t*t+2*t+1)/2;d[3]=t*t/2
    s[0]=r;s[1]=3*t-2;s[2]=1-3*t;s[3]=t
  }

  // 4px 노드. 화소는 이 노드를 겹선형으로 읽는다(층서 높이는 4px 안에서 거의 선형이다).
  const nodeCols=Math.round(world/NODE),nodeRows=Math.floor(site.worldHeight/NODE),nodeChunkCols=Math.ceil(nodeCols/CHUNK)
  const nodes=new Map<number,Float64Array>()
  let nodeKey=-1,nodeChunk:Float64Array=new Float64Array(0),nodeAt=0
  const heights=new Float64Array(16),phases=new Float64Array(4),strikes=new Float64Array(4)
  let heightX=NaN,heightY=NaN
  function computeNode(chunk:Float64Array,k:number,ix:number,iy:number){
    const x=ix*NODE,y=iy*NODE,u=x/LATTICE,v=y/LATTICE,bx=Math.floor(u),by=Math.floor(v)
    basis(u-bx,bw,bd,bs);basis(v-by,cw,cd,cs)
    if(bx!==heightX||by!==heightY){
      for(let j=0;j<4;j++)for(let i=0;i<4;i++){
        const c=latticeNode(bx+i-1,by+j-1),at=latticeAt
        heights[j*4+i]=c[at]
        if(i>=1&&i<=2&&j>=1&&j<=2){
          const corner=(j-1)*2+i-1
          phases[corner]=c[at+1];strikes[corner]=c[at+2]
        }
      }
      heightX=bx;heightY=by
    }
    let z=0,gx=0,gy=0,xx=0,xy=0,yy=0
    for(let j=0;j<4;j++)for(let i=0;i<4;i++){
      const e=heights[j*4+i]
      z+=bw[i]*cw[j]*e;gx+=bd[i]*cw[j]*e;gy+=bw[i]*cd[j]*e
      xx+=bs[i]*cw[j]*e;xy+=bd[i]*cd[j]*e;yy+=bw[i]*cs[j]*e
    }
    gx/=LATTICE;gy/=LATTICE;xx/=LATTICE*LATTICE;xy/=LATTICE*LATTICE;yy/=LATTICE*LATTICE
    // 층서 위상과 주향 좌표는 8px 격자에서 겹선형. 주향 좌표의 한 바퀴 이음매는 첫 꼭짓점 기준으로 펼친다.
    const fx=u-bx,fy=v-by
    const pa=phases[0],pb=phases[1],pc=phases[2],pd=phases[3],qa=strikes[0]
    const qb=strikes[1]-turn*Math.round((strikes[1]-qa)/turn)
    const qc=strikes[2]-turn*Math.round((strikes[2]-qa)/turn)
    const qd=strikes[3]-turn*Math.round((strikes[3]-qa)/turn)
    const top=pa+(pb-pa)*fx,bottom=pc+(pd-pc)*fx,phase=top+(bottom-top)*fy
    const east=((pb-pa)*(1-fy)+(pd-pc)*fy)/LATTICE,south=(bottom-top)/LATTICE
    const along=mod(qa+(qb-qa)*fx+(qc-qa+(qd-qc-qb+qa)*fx)*fy,turn)
    const slope=Math.hypot(gx,gy),lx=(gx+BEDDING_GRADE*east)/UNIT_M,ly=(gy+BEDDING_GRADE*south)/UNIT_M
    const grade=Math.hypot(lx,ly)
    // 층서 높이 등고선의 곡률(1/px). 골과 능선에서 띠가 V자로 접히는 곳은 지운다.
    const bend=grade>1e-6?Math.abs(xx*ly*ly-2*xy*lx*ly+yy*lx*lx)/UNIT_M/(grade*grade*grade):0
    const fallX=slope>1e-6?-gx/slope:0,fallY=slope>1e-6?-gy/slope:1
    // 층서 높이가 사면을 가로지르지 않고 사면을 따라 흐르는 곳(정렬이 낮은 곳)도 지운다.
    const align=grade>1e-6?Math.abs(lx*fallX+ly*fallY)/grade:0
    chunk[k+L]=(z+BEDDING_GRADE*phase)/UNIT_M+.22*(ring(along,83,7,41)-.5)
    chunk[k+LX]=lx;chunk[k+LY]=ly;chunk[k+ALONG]=along
    chunk[k+FX]=fallX;chunk[k+FY]=fallY;chunk[k+SLOPE]=slope
    chunk[k+KEEP]=(1-rise(bend,1/46,1/20))*rise(align,.42,.70)
    chunk[k+TALUS]=NaN
    // 노드의 층 번호. 화소의 층 번호와 다른 곳(층 주기 경계)은 암벽에서 0.1주기 이상 떨어져 있다.
    const down=lx*fallX+ly*fallY,unitNo=Math.floor((down>0?chunk[k+L]:-chunk[k+L])+.3)
    // 주향을 따라 끊기는 노출. 끊긴 곳에서는 두께가 줄어 끝이 뾰족해진다.
    chunk[k+TAPER]=rise(ring(along,24+22*hash(unitNo,5,seed+61),unitNo,71),.36,.62)
    // 두께는 구간마다 다르고, 일부 구간은 무너진 덩어리·턱으로 기슭 쪽에 각지게 부푼다.
    const block=ringCell(along+97*hash(unitNo,13,seed+37),9+9*hash(unitNo,12,seed+31))
    const lump=hash(block.i,unitNo,seed+43),edge=Math.min(block.f,1-block.f)*block.size
    const bulge=lump>.45?(3+10*hash(block.i,unitNo+7,seed+47))*rise(edge,.5,2.5):0
    // 낙석 부채꼴 위의 홈(chute)에서는 암벽이 좁게 패인다.
    const notch=1-.65*rise(ring(along,15,3,113),.70,.88)
    chunk[k+WIDTH]=((3+11*ring(along,27,unitNo+20,59))*(.6+.4*ring(along,9,unitNo+21,67))*(.7+.3*hash(unitNo,3,seed+61))+bulge)*notch
  }
  function node(ix:number,iy:number){
    ix=mod(ix,nodeCols);iy=Math.max(0,Math.min(nodeRows,iy))
    const cx=Math.floor(ix/CHUNK),cy=Math.floor(iy/CHUNK),key=cy*nodeChunkCols+cx
    if(key!==nodeKey){
      let chunk=nodes.get(key)
      if(!chunk){
        if(nodes.size>=1024)nodes.delete(nodes.keys().next().value!)
        chunk=new Float64Array(FIELDS*CHUNK*CHUNK).fill(NaN);nodes.set(key,chunk)
      }
      nodeKey=key;nodeChunk=chunk
    }
    const k=FIELDS*((iy-cy*CHUNK)*CHUNK+ix-cx*CHUNK)
    if(nodeChunk[k]!==nodeChunk[k])computeNode(nodeChunk,k,ix,iy)
    nodeAt=k
    return nodeChunk
  }

  // 화소 위치의 노드 값(겹선형). 층서 높이와 주향 좌표는 첫 꼭짓점 기준으로 펼쳐 섞는다.
  type Point={l:number;lx:number;ly:number;along:number;fallX:number;fallY:number;slope:number;keep:number;width:number;taper:number}
  const w4=new Float64Array(4)
  const corner=new Int32Array(4)
  const cornerChunks=[nodeChunk,nodeChunk,nodeChunk,nodeChunk]
  function blend(x:number,y:number,p:Point){
    const u=x/NODE,v=y/NODE,ix=Math.floor(u),iy=Math.floor(v),fx=u-ix,fy=v-iy
    w4[0]=(1-fx)*(1-fy);w4[1]=fx*(1-fy);w4[2]=(1-fx)*fy;w4[3]=fx*fy
    // 네 꼭짓점이 한 묶음 안이면(대부분) 묶음을 한 번만 찾는다.
    const lx=mod(ix,nodeCols)%CHUNK,ly=iy%CHUNK
    if(lx<CHUNK-1&&ly<CHUNK-1&&iy>=0&&iy<nodeRows){
      const c=node(ix,iy),k=nodeAt
      corner[0]=k;corner[1]=k+FIELDS;corner[2]=k+FIELDS*CHUNK;corner[3]=k+FIELDS*(CHUNK+1)
      for(let n=1;n<4;n++)if(c[corner[n]]!==c[corner[n]])computeNode(c,corner[n],ix+(n&1),iy+(n>>1))
      cornerChunks.fill(c,0,4)
    }else{
      for(let n=0;n<4;n++){
        cornerChunks[n]=node(ix+(n&1),iy+(n>>1));corner[n]=nodeAt
      }
    }
    let l0=0,a0=0
    p.l=p.lx=p.ly=p.along=p.fallX=p.fallY=p.slope=p.keep=p.width=p.taper=0
    for(let n=0;n<4;n++){
      const d=cornerChunks[n],k=corner[n]
      const w=w4[n],l=d[k+L],a=d[k+ALONG]
      if(n===0){l0=l;a0=a}
      p.l+=w*(l-l0);p.along+=w*(a-a0-turn*Math.round((a-a0)/turn))
      p.lx+=w*d[k+LX];p.ly+=w*d[k+LY];p.fallX+=w*d[k+FX];p.fallY+=w*d[k+FY]
      p.slope+=w*d[k+SLOPE];p.keep+=w*d[k+KEEP];p.width+=w*d[k+WIDTH];p.taper+=w*d[k+TAPER]
    }
    p.l+=l0;p.along=mod(p.along+a0,turn)
    const len=Math.hypot(p.fallX,p.fallY)||1;p.fallX/=len;p.fallY/=len
    return p
  }
  const here:Point={l:0,lx:0,ly:0,along:0,fallX:0,fallY:1,slope:0,keep:0,width:0,taper:0}
  const probe:Point={...here}

  // 한 지점의 암벽. 층서 높이를 사면 아래로 증가하는 값으로 맞춰 0이 윗턱, thick이 기슭이 되게 한다.
  const band={face:0,s:0,k:0,thick:0,f:0,grade:1}
  function crag(q:Point,x:number,y:number,detail:boolean){
    band.face=0;band.thick=0
    const steep=rise(q.slope,.5,1.9)*q.keep
    if(steep<=0)return band
    const down=q.lx*q.fallX+q.ly*q.fallY,level=down>0?q.l:-q.l
    const grade=Math.max(.004,Math.hypot(q.lx,q.ly))
    if(q.taper<=0)return band
    // 부스러짐(최대 4.6px)과 기슭 그늘(3px)을 더해도 암벽에 닿지 않는 화소는 바로 끝낸다(대부분의 화소).
    const f0=level-Math.floor(level+.3),reachLevel=8*grade
    if(f0<-reachLevel||f0>Math.min(.6,(q.width+2)*grade)*q.taper+reachLevel)return band
    // 윗턱은 9px 물결과 5px 부스러짐으로, 기슭은 그와 별개로 흔들린다.
    const crumble=((lattice2(x/9,y/9,seed+93)-.5)*5+(lattice2(x/5,y/5,seed+97)-.5)*3.2)*grade+
      (detail?(hash(Math.floor(x),Math.floor(y),seed+101)-.5)*.9*grade:0)
    const k=Math.floor(level+.3),f=level-k+crumble
    const footWobble=(lattice2(x/6+31,y/6,seed+109)-.5)*4
    const thick=Math.max(0,Math.min(.6,(q.width+footWobble)*grade)*q.taper),soft=.45*grade
    band.face=rise(f,-soft,soft)*(1-rise(f,thick-soft,thick+soft))*steep
    band.s=unit(f/Math.max(1e-6,thick));band.k=k;band.thick=thick;band.f=f;band.grade=grade
    return band
  }

  // 낙석: 노드에서 사면 위로 걸어 올라가 암벽을 찾는다. 수직면의 홈 아래에서 좁게 시작해 아래로 넓게 퍼진다.
  // 8px 간격(짝수 노드)에서만 계산한다.
  function talusAt(tx:number,ty:number){
    const ix=tx*TALUS_STEP/NODE,iy=ty*TALUS_STEP/NODE
    let c=node(ix,iy),k=nodeAt
    if(c[k+TALUS]===c[k+TALUS])return c[k+TALUS]
    let v=0
    const x=ix*NODE,y=iy*NODE,fx=c[k+FX],fy=c[k+FY],chute=ring(c[k+ALONG]+5*(lattice2(x/7,y/7,seed+117)-.5),15,3,113)
    if(c[k+SLOPE]>=.5){
      for(const d of reach){
        const px=x-fx*d,py=y-fy*d,wall=crag(blend(px,py,probe),px,py,false).face
        if(!wall)continue
        const t=d/(TALUS_REACH+2),fan=Math.max(d<=7?.55:0,rise(chute,.56-.42*t,.76-.42*t))
        v=Math.max(v,Math.sqrt(wall)*fan*(1-t)**.8)
      }
    }
    c=node(ix,iy);k=nodeAt;c[k+TALUS]=v
    return c[k+TALUS]
  }

  const out:Outcrop={face:0,cap:0,cliff:0,lip:0,foot:0,joint:0,flute:0,shadow:0,talus:0,fallX:0,fallY:1,slope:0}
  // 4px 칸 안에서는 층서 높이가 네 꼭짓점 사이에 있다. 칸 전체가 암벽·기슭 그늘에 닿지 않으면 화소 계산을 건너뛴다.
  let skipKey=NaN,skipCell=false
  const quietCells=new Map<number,boolean>()
  function quiet(ix:number,iy:number){
    const key=iy*1e7+ix
    if(key===skipKey)return skipCell
    skipKey=key
    const saved=quietCells.get(key)
    if(saved!==undefined)return skipCell=saved
    let slope=0,keep=0,taper=0,width=0,grade=0,lo=Infinity,hi=-Infinity,sign=0,mixed=false
    for(let n=0;n<4;n++){
      const c=node(ix+(n&1),iy+(n>>1)),k=nodeAt,lx=c[k+LX],ly=c[k+LY]
      slope=Math.max(slope,c[k+SLOPE]);keep=Math.max(keep,c[k+KEEP]);taper=Math.max(taper,c[k+TAPER])
      width=Math.max(width,c[k+WIDTH]);grade=Math.max(grade,Math.hypot(lx,ly),.004)
      const s=lx*c[k+FX]+ly*c[k+FY]>0?1:-1
      if(n&&s!==sign)mixed=true
      sign=s
      const l=s*c[k+L];lo=Math.min(lo,l);hi=Math.max(hi,l)
    }
    let skip=rise(slope,.5,1.9)*keep<=0||taper<=0
    if(!skip&&!mixed){
      const reachLevel=8*grade,thick=Math.min(.6,(width+2)*grade)*taper
      skip=Math.floor(hi+reachLevel)<Math.ceil(lo-thick-reachLevel)
    }
    if(quietCells.size>=16384)quietCells.clear()
    quietCells.set(key,skip)
    return skipCell=skip
  }
  function at(x:number,y:number){
    out.face=out.cap=out.cliff=out.lip=out.foot=out.joint=out.flute=out.shadow=0
    if(quiet(Math.floor(x/NODE),Math.floor(y/NODE))){
      // 암벽이 없는 칸: 낙석만 읽는다(법선 기울기는 암벽에만 쓰므로 사면 방향은 필요 없다).
      out.talus=talusBlend(x,y);out.fallX=0;out.fallY=1;out.slope=0
      return out
    }
    const q=blend(x,y,here)
    out.fallX=q.fallX;out.fallY=q.fallY;out.slope=q.slope
    const b=crag(q,x,y,true)
    if(b.face>0){
      // 윗면(밝음)과 수직면(그늘)의 경계는 주향을 따라 움직인다. 덩어리가 부푼 곳은 수직면이 높다.
      const capShare=.36+.26*ring(q.along,17,b.k+3,131),s=b.s
      out.face=b.face
      out.cap=b.face*(1-rise(s,capShare-.06,capShare+.06))
      out.cliff=b.face-out.cap
      out.lip=out.cap*(1-rise(s*b.thick/b.grade,.6,1.8))
      out.foot=out.cliff*rise(s,.78,.98)
      out.flute=Math.floor(3*ring(q.along,2.6,b.k+31,107))/2
      // 주향에 수직인 드문 절리.
      const k=b.k,joint=ringCell(q.along+4*ring(q.along,23,k+11,83),8+9*hash(k,9,seed+79))
      out.joint=b.face*Number(joint.f*joint.size<1.1)*Number(hash(joint.i,k,seed+89)>.5)
    }else if(b.thick>0){
      // 기슭 바로 아래 1~3px의 그늘.
      const below=(b.f-b.thick)/b.grade
      if(below>0)out.shadow=(1-rise(below,.8,3))*rise(q.slope,.5,1.9)*q.keep
    }
    out.talus=talusBlend(x,y)*(1-out.face)
    return out
  }
  // 낙석은 8px 칸의 네 꼭짓점을 겹선형으로 읽는다. 같은 칸을 연달아 읽으면 꼭짓점 값을 다시 찾지 않는다.
  let lastCell=NaN,t00=0,t10=0,t01=0,t11=0
  function talusBlend(x:number,y:number){
    const u=x/TALUS_STEP,v=y/TALUS_STEP,ix=Math.floor(u),iy=Math.floor(v),fx=u-ix,fy=v-iy,cellKey=iy*1e7+ix
    if(cellKey!==lastCell){
      t00=talusAt(ix,iy);t10=talusAt(ix+1,iy);t01=talusAt(ix,iy+1);t11=talusAt(ix+1,iy+1);lastCell=cellKey
    }
    return (t00+(t10-t00)*fx)*(1-fy)+(t01+(t11-t01)*fx)*fy
  }
  // 돌무더기 판정용: 세부 무늬 없이 암벽과 낙석, 사면 방향만.
  // 한 무더기 중심은 여러 타일이 겹쳐 읽으므로 세계 좌표로 기억해 둔다.
  const rubble={face:0,talus:0,fallX:0,fallY:1},piles=new Map<number,Float64Array>()
  function debris(x:number,y:number){
    const key=Math.round(y)*world+mod(Math.round(x),world)
    let v=piles.get(key)
    if(!v){
      // 가장 가까운 노드의 사면 방향과 8px 낙석 노드 값. 암벽은 조용하지 않은 칸에서만 계산한다.
      const ix=Math.round(x/NODE),iy=Math.round(y/NODE),c=node(ix,iy),k=nodeAt,fallX=c[k+FX],fallY=c[k+FY]
      const face=quiet(Math.floor(x/NODE),Math.floor(y/NODE))?0:crag(blend(x,y,here),x,y,false).face
      v=Float64Array.of(face,talusAt(Math.round(x/TALUS_STEP),Math.round(y/TALUS_STEP))*(1-face),fallX,fallY)
      if(piles.size>=200000)piles.clear()
      piles.set(key,v)
    }
    rubble.face=v[0];rubble.talus=v[1];rubble.fallX=v[2];rubble.fallY=v[3]
    return rubble
  }
  const field={at,debris,prime}
  fields.set(site.sample,field)
  return field
}
