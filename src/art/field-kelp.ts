// 해초 원화의 회녹색과 활엽수 원화의 황갈색을 함께 쓴다.
const colors=[
  [57,76,61],[76,64,60],[82,84,66],[101,99,76],
  [126,120,89],[139,115,81],[143,156,98],[171,135,85]
]
type Point=[number,number]

/** 납작한 엽상체의 단면을 따라 색면·법선·흔들림 가중치를 함께 찍는다. */
export function kelpSprite(age:number, form:number) {
  const width=[24,37,53][age], height=[23,35,39][age]
  const ax=[7,12,19][age],ay=height-3, size=width*height
  const color=new Uint8ClampedArray(size*4), normals=new Float32Array(size*3)
  const tissue=new Uint8Array(size), shade=new Uint8Array(size),motion=new Float32Array(height)
  function put(x:number,y:number,tone:number,nx:number,ny:number,blade:boolean) {
    if(x<0||y<0||x>=width||y>=height)return
    const i=y*width+x,k=i*4, rgb=colors[tone],normalLength=Math.hypot(nx,ny,1)
    color[k]=rgb[0];color[k+1]=rgb[1];color[k+2]=rgb[2];color[k+3]=255
    normals[i*3]=nx/normalLength;normals[i*3+1]=ny/normalLength;normals[i*3+2]=1/normalLength
    tissue[i]=blade?191:79
    shade[i]=blade?243:212
    motion[y]=Math.pow(Math.min(1,Math.max(0,ay-y)/(height*.89)),1.27)
  }
  function frond(root:Point,scale:number,seed:number) {
    // 부착기와 줄기는 가늘다. 잎은 끝까지 일정하게 가늘어지기보다 중간에서 펴지고 다시 접힌다.
    function ribbon(start:Point,control:Point,tip:Point,span:number,tone:number,blade:boolean) {
      const steps=Math.ceil(scale*(Math.hypot(tip[0]-start[0],tip[1]-start[1])+12)*2)
      for(let s=0;s<=steps;s++){
        const t=s/steps,u=1-t, sx=2*(u*(control[0]-start[0])+t*(tip[0]-control[0]))
        const sy=2*(u*(control[1]-start[1])+t*(tip[1]-control[1]))
        const mag=Math.max(.01,Math.hypot(sx,sy)),nx=-sy/mag,ny=sx/mag
        const ripple=blade?Math.sin(t*7.1+seed)*Math.sin(t*Math.PI)*1.27:0
        const x=root[0]+scale*(u*u*start[0]+2*u*t*control[0]+t*t*tip[0]+nx*ripple)
        const y=root[1]+scale*(u*u*start[1]+2*u*t*control[1]+t*t*tip[1]+ny*ripple)
        const fold=Math.cos(t*5.8+seed)
        const radius=blade?Math.max(.21,scale*span*(.13+Math.sin(Math.PI*t)**.79)*(.76+.24*Math.abs(fold))):Math.max(.32,span*scale)
        for(let across=-radius;across<=radius+.18;across+=.34){
          const fraction=across/radius
          const relief=blade?fraction*(.62+.30*Math.abs(fold))+fold*.29:.2*fraction
          const side=blade && fraction<-.40 && fold>.08?1:blade && fraction>.38?-1:0
          const pigment=Math.max(0,Math.min(colors.length-1,tone+side))
          put(Math.round(x+nx*across),Math.round(y+ny*across),pigment,nx*relief,-ny*relief+.21,blade)
        }
      }
    }
    const skew=form?2:-1
    ribbon([0,0],[-3,-2],[-5,0],.38,1,false)
    ribbon([0,-1],[2,-2],[5,0],.42,2,false)
    ribbon([0,0],[-1,-2],[-2,1],.38,2,false)
    ribbon([0,0],[1,-7],[3+skew,-14],.70,2,false)
    ribbon([1,-5],[-5,-8],[-5,-12],.67,3,false)
    ribbon([-5,-11],[-10,-18],[-7+skew,-25],1.7,3,true)
    ribbon([-5,-12],[-4,-18],[0,-20],1.5,4,true)
    ribbon([2,-9],[4,-13],[8,-15],.56,3,false)
    if(form) {
      // 옆으로 늘어진 장엽형은 주름진 넓은 날이 굽은 줄기 끝에서 다시 둘로 갈라진다.
      ribbon([7,-14],[14,-18],[20,-16],3.25,4,true)
      ribbon([12,-16],[17,-18],[18,-21],1.45,3,true)
      ribbon([3+skew,-13],[-1,-24],[5,-29],3.05,5,true)
      ribbon([3,-20],[5,-25],[10,-29],1.80,4,true)
    }else {
      ribbon([7,-14],[17,-18],[20+skew,-23],2.8,4,true)
      ribbon([4,-13],[14,-14],[15,-17],1.6,3,true)
      ribbon([3+skew,-13],[2,-23],[9+skew,-30],2.5,5,true)
      ribbon([4,-18],[8,-26],[13+skew,-26],1.55,4,true)
    }
    if(age>0) ribbon([0,-6],[7,-8],[12+skew,-10],1.85,4,true)
  }
  if(age===2)frond([ax+13,ay-2],form?.70:.86,3.1)
  frond([ax,ay],age===0?.62:age===1?.99:1.03,form?2.2:.85)
  const occupied:number[]=[]
  for(let k=0;k<size;k++)if(color[k*4+3])occupied.push(k)
  return {key:'kelp/'+(age*2+form),kind:'kelp',width,height,ax,ay,color,normals,tissue,shade,motion,
    occupied:new Uint32Array(occupied)}
}
