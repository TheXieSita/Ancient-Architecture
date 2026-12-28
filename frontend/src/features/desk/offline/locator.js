// In-tab, bounded multi-scale search. Training and field use share the exact ranking path.
// Boxes are [left, top, right, bottom), on the small search lattice until returned.
export const SEARCH_SIDE=512;
export const LOCATION_FEATURES=[
  'luma','chroma','colour','pattern','orientation','agreement','contrast',
  'chromaticity','tint','exposure','broad','layout','shape',
  'localEdges','localColour','finePattern','fineAgreement','localCoverage','texture',
];

export function overlap(a,b) {
  const area=box=>(box[2]-box[0])*(box[3]-box[1]);
  const common=Math.max(0,Math.min(a[2],b[2])-Math.max(a[0],b[0]))*
    Math.max(0,Math.min(a[3],b[3])-Math.max(a[1],b[1]));
  return common/Math.max(1,area(a)+area(b)-common);
}

// Integral planes make each spatial cell cost four reads independent of the size of the window.
export function prepareSearch({width:w,height:h,data}) {
  if (!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||Math.max(w,h)>SEARCH_SIDE||data.length!==w*h*4)
    throw new RangeError('照片采样尺寸不正确。');
  const stride=w+1;
  const planes=Array.from({length:3},()=>new Float64Array(stride*(h+1)));
  let transparent=false;
  for(let y=0;y<h;y++){
    let Y=0,U=0,V=0;
    for(let x=0;x<w;x++){
      const i=(y*w+x)*4, j=(y+1)*stride+x+1;
      const r=data[i],g=data[i+1],b=data[i+2];
      if(data[i+3]!==255)transparent=true;
      Y+=.299*r+.587*g+.114*b; U+=r-b; V+=g-(r+b)*.5;
      planes[0][j]=planes[0][j-stride]+Y;
      planes[1][j]=planes[1][j-stride]+U;
      planes[2][j]=planes[2][j-stride]+V;
    }
  }
  return {width:w,height:h,stride,planes,transparent};
}
function grid(side) {
  const length=side**2;
  return {side,length,x:new Int32Array(side+1),y:new Int32Array(side+1),
    luma:new Float64Array(length),red:new Float64Array(length),green:new Float64Array(length),
    mean:0,u:0,v:0,energy:0,colours:0};
}
function block(p,a,b,c,d) {
  return p[d]-p[b]-p[c]+p[a];
}
function cells(frame,left,top,width,height,dst) {
  const {stride,planes}=frame, {side,x,y,luma,red,green,length}=dst;
  const [light,u,v]=planes;
  for(let i=0;i<=side;i++){
    x[i]=left+Math.round(i*width/side);
    y[i]=(top+Math.round(i*height/side))*stride;
  }
  let total=0,R=0,G=0,energy=0,colours=0;
  for(let row=0,index=0;row<side;row++){
    for(let col=0;col<side;col++,index++){
      const a=y[row]+x[col],b=y[row]+x[col+1],c=y[row+1]+x[col],d=y[row+1]+x[col+1];
      const scale=stride/((c-a)*(b-a));
      const f=block(light,a,b,c,d)*scale;
      const r=block(u,a,b,c,d)*scale;
      const g=block(v,a,b,c,d)*scale;
      total+=f;R+=r;G+=g;
      energy+=f*f;colours+=r*r+g*g;
      luma[index]=f;red[index]=r;green[index]=g;
    }
  }
  dst.mean=total/length;dst.u=R/length;dst.v=G/length;
  dst.energy=Math.sqrt(Math.max(0,energy-total*dst.mean)/length);
  dst.colours=Math.sqrt(Math.max(0,colours-R*dst.u-G*dst.v)/length);
  return dst;
}
function coarse(a,b) {
  let L=0,C=0;
  for(let i=0;i<a.length;i++){
    L+=a.luma[i]*b.luma[i];
    C+=a.red[i]*b.red[i]+a.green[i]*b.green[i];
  }
  const luma=(L/a.length-a.mean*b.mean)/(a.energy*b.energy+12);
  const colour=(C/a.length-a.u*b.u-a.v*b.v)/(a.colours*b.colours+35);
  // Do not let a single bright solid colour dominate a patterned but faded match.
  const weight=Math.min(.43,a.colours/65);
  return luma*(1-weight)+colour*weight;
}

function descriptor(a,b) {
  let L=0,C=0,G=0,H=0,AA=0,BB=0,agree=0;
  for(let i=0;i<a.length;i++){
    L+=a.luma[i]*b.luma[i];
    C+=a.red[i]*b.red[i]+a.green[i]*b.green[i];
    const A=(a.luma[i]-a.mean)/(a.energy+4), B=(b.luma[i]-b.mean)/(b.energy+4);
    agree+=Math.min(2,Math.abs(A-B));
    if(i%a.side===0||i<a.side)continue;
    const ax=a.luma[i]-a.luma[i-1],ay=a.luma[i]-a.luma[i-a.side];
    const bx=b.luma[i]-b.luma[i-1],by=b.luma[i]-b.luma[i-a.side];
    const dot=ax*bx+ay*by;
    AA+=ax*ax+ay*ay; BB+=bx*bx+by*by;
    G+=dot;H+=Math.abs(dot);
  }
  const norm=Math.sqrt(AA*BB)+a.length*5;
  return [(L/a.length-a.mean*b.mean)/(a.energy*b.energy+9),
    (C/a.length-a.u*b.u-a.v*b.v)/(a.colours*b.colours+12),
    C/a.length/(Math.sqrt((a.u*a.u+a.v*a.v+a.colours**2+50)*(b.u*b.u+b.v*b.v+b.colours**2+50))),
    G/norm,H/norm,1-agree/a.length,
    Math.exp(-Math.abs(Math.log((a.energy+5)/(b.energy+5)))),
    Math.exp(-Math.abs(Math.log((a.colours+6)/(b.colours+6)))),
    Math.exp(-Math.hypot(a.u-b.u,a.v-b.v)/40),Math.exp(-Math.abs(a.mean-b.mean)/75)];
}

// Local derivative directions tolerate moderate exposure changes. A one-cell search
// permits small perspective shifts but keeps the four quadrants spatially separate.
function detail(a,b) {
  const n=a.side;
  let sum=0,chroma=0,weight=0,hits=0,same=0,energy=0,balance=0;
  for(let row=2;row<n-2;row++){
    for(let col=2;col<n-2;col++){
      const i=row*n+col;
      const x=a.luma[i+1]-a.luma[i-1],y=a.luma[i+n]-a.luma[i-n];
      const mag=Math.hypot(x,y);
      const du=a.red[i]-a.u,dv=a.green[i]-a.v;
      const w=Math.min(1,mag/(a.energy+8));
      const X=b.luma[i+1]-b.luma[i-1],Y=b.luma[i+n]-b.luma[i-n];
      const mag2=Math.hypot(X,Y);
      same+=x*X+y*Y;
      balance+=Math.min(mag,mag2);
      energy+=mag*mag+mag2*mag2;
      let best=-1,colour=0;
      for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
        const j=i+dx+n*dy;
        const nx=b.luma[j+1]-b.luma[j-1],ny=b.luma[j+n]-b.luma[j-n];
        const score=2*(x*nx+y*ny)/(mag*mag+nx*nx+ny*ny+100)-.07*(Math.abs(dx)+Math.abs(dy));
        if(score>best) {
          best=score;
          const u=b.red[j]-b.u,v=b.green[j]-b.v;
          colour=2*(du*u+dv*v)/(du*du+dv*dv+u*u+v*v+96);
        }
      }
      sum+=w*best;chroma+=w*colour;
      if(best>.66)hits+=w;
      weight+=w;
    }
  }
  const factor=(n-4)**2;
  return [sum/(weight+1),chroma/(weight+1),2*same/(energy+factor*25),
    balance/Math.sqrt((energy+factor*25)*factor*.5),hits/(weight+1),weight/factor];
}

function distinct(options,limit,ratio) {
  const best=[];
  for(const next of options.sort((a,b)=>b.score-a.score)) {
    if(!best.some(r=>overlap(next.box,r.box)>ratio))best.push(next);
    if(best.length===limit)break;
  }
  return best;
}

function refine(option,source,target,scratch) {
  let best=option;
  for(const stride of [.085,.043,.021]) {
    const [x,y,r,b]=best.box, w=r-x,h=b-y;
    const dx=Math.max(1,Math.round(w*stride)),dy=Math.max(1,Math.round(h*stride));
    for(const dw of [-dx,0,dx])for(const dh of [-dy,0,dy]){
      const left=x+dw,top=y+dh;
      if(left<0||top<0||left+w>target.width||top+h>target.height)continue;
      const score=coarse(source,cells(target,left,top,w,h,scratch));
      if(score>best.score)best={score,box:[left,top,left+w,top+h]};
    }
    for(let j=0;j<4;j++){
      for(const change of [-1,1]){
        const box=best.box.slice();
        box[j]+=change*(j%2?dy:dx);
        const [L,T,R,B]=box;
        if(L<0||T<0||R>target.width||B>target.height||R-L<16||B-T<16)continue;
        const score=coarse(source,cells(target,L,T,R-L,B-T,scratch));
        if(score>best.score)best={score,box};
      }
    }
  }
  return best;
}

// First retrieve spatially distinct windows; the learned stage only ranks these candidates.
export function proposals(reference,target) {
  const {width:w,height:h}=reference;
  const full=[reference,0,0,w,h];
  if(reference.transparent||target.transparent)return {reason:'alpha',rows:[]};
  if(Math.min(w,h,target.width,target.height)<24||Math.max(w,h)>Math.min(w,h)*4)
    return {reason:'size',rows:[]};
  const source=cells(...full,grid(6)),scratch=grid(6);
  if(source.energy<7 && source.colours<8)return {reason:'flat',rows:[]};
  const shortlist=[];
  const ratio=w/h;
  for(const factor of [1,.79,1.27]) {
    const aspect=ratio*factor;
    for(let base=16;base<=Math.min(target.width,target.height);base*=1.245){
      const width=Math.round(base*Math.max(1,aspect)),height=Math.round(base*Math.max(1,1/aspect));
      if(width>target.width||height>target.height)break;
      const cols=Math.ceil((target.width-width)/Math.max(2,Math.round(width*.162)));
      const rows=Math.ceil((target.height-height)/Math.max(2,Math.round(height*.162)));
      let floor=-Infinity;
      let level=[];
      for(let row=0;row<=rows;row++){
        const top=rows?Math.round((target.height-height)*row/rows):0;
        for(let col=0;col<=cols;col++){
          const left=cols?Math.round((target.width-width)*col/cols):0;
          cells(target,left,top,width,height,scratch);
          if(scratch.energy<4 && scratch.colours<6)continue;
          const score=coarse(source,scratch);
          if(score<=floor)continue;
          level.push({score,box:[left,top,left+width,top+height]});
          if(level.length>=64) {
            level.sort((a,b)=>b.score-a.score);
            level.length=12;floor=level[11].score;
          }
        }
      }
      shortlist.push(...distinct(level,7,.48));
    }
  }
  const refined=distinct(shortlist,50,.60).map(item=>refine(item,source,target,scratch));
  const fine=cells(...full,grid(10)),broad=cells(...full,grid(4)),fineB=grid(10),broadB=grid(4);
  const micro=cells(...full,grid(16)),microB=grid(16);
  const rows=distinct(refined,24,.43).map(({score,box})=>{
    const [x,y,r,b]=box, width=r-x,height=b-y;
    const measures=descriptor(fine,cells(target,x,y,width,height,fineB));
    const overview=coarse(broad,cells(target,x,y,width,height,broadB));
    const extra=detail(micro,cells(target,x,y,width,height,microB));
    return {box,score,features:[...measures,overview,score,Math.exp(-Math.abs(Math.log(width/(height*ratio)))),...extra]};
  });
  return {rows,reason:rows.length?'':'flat'};
}

export function locate(reference,target,model) {
  const {rows,reason}=proposals(reference,target);
  if(!rows.length)return {reason,options:[]};
  const ranked=rows.map(row=>{
    const logit=row.features.reduce((sum,f,i)=>sum+model.weights[i]*(f-model.mean[i])/model.scale[i],model.bias);
    return {...row,score:1/(1+Math.exp(-logit))};
  });
  const choices=distinct(ranked,4,.25);
  const options=choices.filter(r=>Number.isFinite(r.score)&&r.score>=model.cutoff).slice(0,3);
  if(!options.length)return {reason:'weak',options:[]};
  const ambiguous=choices.length>1 && choices[0].score-choices[1].score<model.margin;
  return {reason:ambiguous?'ambiguous':'',options};
}
