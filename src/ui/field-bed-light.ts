// 물밑에서 보이는 넓은 수관 그림자를 두 번의 이동 평균으로 계산한다.
// 화면 가장자리의 표본은 근경의 여백에 포함된다.
export function softenCanopy(sharp:Uint8ClampedArray,wide:Uint8ClampedArray,scratch:Uint16Array,w:number,h:number){
  const radius=3,diameter=radius*2+1
  for(let y=0;y<h;y++){
    const row=y*w
    let sum=0
    for(let d=-radius;d<=radius;d++)sum+=sharp[row+Math.max(0,Math.min(w-1,d))]
    for(let x=0;x<w;x++){
      scratch[row+x]=sum
      sum+=sharp[row+Math.min(w-1,x+radius+1)]-sharp[row+Math.max(0,x-radius)]
    }
  }
  for(let x=0;x<w;x++){
    let sum=0
    for(let d=-radius;d<=radius;d++)sum+=scratch[Math.max(0,Math.min(h-1,d))*w+x]
    for(let y=0;y<h;y++){
      wide[y*w+x]=sum/(diameter*diameter)
      sum+=scratch[Math.min(h-1,y+radius+1)*w+x]-scratch[Math.max(0,y-radius)*w+x]
    }
  }
}

// 물결 기울기에 따라 같은 물체의 그림자 경계가 연속적으로 옮겨간다.
export function bedCover(sharp:Uint8ClampedArray,wide:Uint8ClampedArray,w:number,h:number,
  x:number,y:number,depth:number,towardX:number,towardY:number){
  const px=Math.max(0,Math.min(w-1,x+depth*towardX)),py=Math.max(0,Math.min(h-1,y+depth*towardY))
  const left=Math.floor(px),top=Math.floor(py),i=top*w+left
  const dx=Number(left<w-1),dy=top<h-1?w:0,fx=px-left,fy=py-top
  // 수심 0의 날카로운 가장자리에서 깊은 곳의 반그늘로 보간한다.
  const near=(1-depth)/255,far=depth/255
  const a=sharp[i]*near+wide[i]*far, b=sharp[i+dx]*near+wide[i+dx]*far
  const c=sharp[i+dy]*near+wide[i+dy]*far, d=sharp[i+dy+dx]*near+wide[i+dy+dx]*far
  return (a+(b-a)*fx)*(1-fy)+(c+(d-c)*fx)*fy
}
