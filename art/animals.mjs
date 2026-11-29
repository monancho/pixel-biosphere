import { blit, changed, dot, grid, line, rect, stamp } from './grid.mjs'

export const actions=['idle','walk','eat','sleep','dead']
export { SPECIES as speciesNames } from '../src/core/balance.ts'
const species=[
  // 산토끼 — 긴 두 귀, 흰 꼬리, 크게 접힌 뒷다리.
  {size:16,ink:{x:23,s:26,m:27,h:28,w:22,p:26,b:23,r:19},
    body:[2,7,['..xxx...','.xhhmmx.','xhhmmmmx','whmmshmx','wmmsmmmx','.xmmmssx','..xxx.x.']],
    head:[8,5,['..xxx.','.xhhmx','xhmEmh','.mmhhb','..xww.']],
    crest:[9,0,['x..x','hx.h','hr.h','hr.m','hm.m','.mm.']],
    legs:[[5,12,3],[10,12,2]],eye:[3,2]},
  // 순록 — 긴 종아리와 갈래진 뿔, 밝은 목털.
  {size:24,ink:{x:23,s:9,m:10,h:27,w:28,p:23,b:23,r:26},
    body:[2,9,['..xxxxxxx...x.','.xhhhhhhmmxxmx','whhmmmmmmmhhmx','wmmmmmmmmhwwmx','.mmmmsmmhhwwmx','.xmmmsmmwwwmx.','..xsssxwwwwx..','...xx..xssx...']],
    head:[14,6,['x...xx...','mx.xhmx..','.mmhhmmx.','.hmmEmmmx','.wmhmhhmb','.wwmmmxx.','wwhxx....','wmx......']],
    crest:[13,0,['r....r...','r.r..r..r','rrr..r.rr','.r..rrrr.','..r.r....','...rr....','....r....']],
    legs:[[6,15,7],[13,15,7],[9,15,6],[16,15,6]],eye:[4,3]},
  // 멧돼지 — 뻣뻣한 등털, 낮게 앞으로 나온 주둥이와 엄니.
  {size:24,ink:{x:23,s:8,m:26,h:27,w:28,p:23,b:19,r:23},
    body:[2,8,['....xx.x.x.....','...xmxxxxxx....','..xhhhhhmmmx...','.xhhmmmmmmhmx..','xmhmssmmmsmmmx.','xmmmmmmmssmmmmx','xmsmmmmmmmmmsmx','.xmmmssssmsssx.','..xssxxsssxsx..']],
    head:[14,10,['.x...xx...','.hx.xms...','xmhmmmsx..','.mmmEmmx.w','..smmmmmbw','...ssmhwwb','....xsss..']],
    crest:[0,10,['.r.','r.r','..r','..x']],legs:[[6,15,4],[15,15,4],[9,15,3],[17,15,3]],eye:[4,3]},
  // 붉은여우 — 흰 꼬리 끝, 뾰족한 두 귀, 짙은 발목.
  {size:16,ink:{x:23,s:19,m:20,h:21,w:28,p:23,b:23,r:19},
    body:[0,6,['w.........x','wwhx...xxx.','whhmh.xmmx.','.whhmmhmmsx','.xmmmmhmmsx','...xsmmmwsx','.....xsmwx.']],
    head:[9,3,['x...x..','mx.xm..','hmmhmx.','mhmmhmx','.hmEmmb','..wwmx.','..wwx..']],
    legs:[[7,11,3],[10,11,3]],eye:[3,4]},
  // 늑대 — 길어진 등선, 회색 어깨 갈기와 아래로 처진 꼬리.
  {size:24,ink:{x:2,s:29,m:24,h:25,w:28,p:2,b:1,r:24},
    body:[0,9,['...........xxxx.xx..','.......xxxhhhmxxhmx.','.....xhhhmmmhhhmhmx.','....xmmmmmmmmmmmhmx.','...xhmmssmmmmhwwmxx.','..xmmmxsmmmhhwwwwx..','.xmmmx.xssmwwwwsx...','hmmxx...xxssxxssx...','hxx......xx...xx....']],
    head:[14,5,['.x...x....','.mx.xm....','.hxmmmx...','xhhmhmmx..','mmhmmEmmx.','smhhhmmhmb','.xwwmwwwx.','..xwwwxx..']],
    legs:[[8,16,5],[15,15,6],[10,16,4],[17,15,5]],eye:[5,4]},
  // 큰까마귀 — 접힌 날개의 푸른 광택과 굵고 긴 부리.
  {size:16,ink:{x:1,s:2,m:29,h:24,w:25,p:24,b:8,r:29},
    body:[0,6,['.......xxx..','.....xhhmsx.','....xhwmhmxx','...xhhmmsssx','..xhhmmssmsx','.xhmssxsmsx.','xmmxx.xssx..','xxx....xx...']],
    head:[8,3,['.xxx....','xhhmsx..','mshEmsx.','.mmmmbbb','.sssx..b']],
    legs:[[7,12,2],[10,12,2]],eye:[3,2]},
]
function leg(dst,x,y,len,step,ink,foot,back) {
  const knee=x+(step>0?1:step<0?-1:0),bottom=x+step
  line(dst,x,y,knee,y+Math.max(1,Math.floor(len*.53)),ink)
  line(dst,knee,y+Math.floor(len*.53),bottom,y+len,back?ink:foot)
  dot(dst,bottom+1,y+len,foot)
}
function flatPose(body,kind,frame) {
  const dest=grid(body.w), factor=kind==='sleep'?.66:.47
  const h=Math.round(body.h*factor)+(frame===1&&kind==='sleep'?1:0),y=body.h-h-(frame===1&&kind==='dead'?1:0)
  blit(dest,body,0,y,body.w,h)
  return dest
}
export function animal(speciesId,action='idle',facing='r',stage='adult',health='well',frame=0){
  const s=species[speciesId],base=grid(s.size),ink={...s.ink,E:1}
  const rest=action==='sleep'||action==='dead', stride=action==='walk'?(frame?2:-2):0
  const bodyY=s.body[1]+(action==='walk'&&frame?1:0)
  const dy=action==='eat'?(frame?3:2):rest?2:action==='idle'&&frame?1:0
  const headX=s.head[0]+(rest?-2:0),headY=s.head[1]+dy+(bodyY-s.body[1])
  for(let i=0;i<s.legs.length;i++){
    const [x,y,len]=s.legs[i]
    if(rest){rect(base,x-1,y+1,4,1,ink.s);continue}
    leg(base,x,y,len,i%2?-stride:stride,i>=2?ink.s:ink.m,ink.p,i>=2)
  }
  stamp(base,s.body[0],bodyY,s.body[2],ink)
  if(s.crest && !(stage==='young'&&speciesId===1)){
    const [x,y,rows]=s.crest
    const tail=speciesId===2
    stamp(base,x+(rest&&!tail?-2:0),y+(tail?0:headY-s.head[1]),rows,ink)
  }
  stamp(base,headX,headY,s.head[2],ink)
  if(rest){
    const [ex,ey]=s.eye;dot(base,headX+ex,headY+ey,ink.s);dot(base,headX+ex+1,headY+ey,ink.s)
  }
  let posed=rest?flatPose(base,action,frame):base
  if(action==='dead')posed=changed(posed,{[ink.m]:8,[ink.h]:26,[ink.w]:25})
  const out=grid(s.size)
  const size=stage==='young'?Math.round(s.size*.73):s.size
  blit(out,posed,Math.floor((s.size-size)/2),s.size-size,size,size,facing==='l')
  if(health==='sick'){
    const x=facing==='r'?s.size-4:1,y=stage==='young'?Math.floor(s.size*.38):1
    rect(out,x+1,y,1,3,30);rect(out,x,y+1,3,1,30)
  }
  return out
}
