// Deterministic, metre-scaled courtyard atlas. Both rendering paths paint
// the same 32,500 leaves into the same four cells.
export function* leafClusters(c: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D) {
  let seed=7343;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  for(let i=0;i<4;i++){
    c.save();
    c.translate((i%2)*256+128,Math.floor(i/2)*256+128);
    for(let j=0;j<125;j++){
      if(j===0 || j===63)yield;
      const angle=j*2.4, r=Math.sqrt(random())*(91+7*Math.sin(angle*5+i));
      const x=r*Math.cos(angle),y=r*Math.sin(angle);
      const luminance=129-y*.42+random()*50;
      for(let k=0;k<65;k++){
        const a=random()*Math.PI*2,d=random()*24;
        const shade=Math.round(luminance+random()*61-24);
        c.fillStyle='rgb('+shade+','+shade+','+shade+')';
        c.beginPath();
        c.ellipse(x+Math.cos(a)*d,y+Math.sin(a)*d,2+random()*4,1+random()*2,a,0,Math.PI*2);
        c.fill();
      }
    }
    c.restore();
  }
}
