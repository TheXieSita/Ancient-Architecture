// Offline-only preview and coordinate selection. No original is written to storage.
let original=null, frame=null, box=null, anchor=null, current=null;
const coords=Array.from($('coordinates').querySelectorAll('input'));
function rangeFields(){
  const values=box||[0,0,original.width,original.height];
  coords.forEach((el,i)=>{el.value=values[i];el.max=i%2?original.height:original.width;});
}
function activate(img,source){
  if(original!==img)original?.close?.();
  original=img;
  frame=source;
  box=null;
  rangeFields();
  editing(false);
  show(img,source,source?.metrics||features(img));
}
function editing(on){
  anchor=null;
  canvas.classList.toggle('drawing',on);
  $('draw').setAttribute('aria-pressed',String(on));
  $('draw').textContent=on?'取消框选':'框选局部';
  $('hold').disabled=on;
  $('restore').hidden=!box;
  $('guide').hidden=!on;
  if(on)paintBase();
}
function paintBase(){
  const ratio=Math.min(1,1360/Math.max(original.width,original.height));
  canvas.width=Math.max(1,Math.round(original.width*ratio));
  canvas.height=Math.max(1,Math.round(original.height*ratio));
  canvas.getContext('2d').drawImage(original,0,0,canvas.width,canvas.height);
}
function applyBox(bounds){
  const [x,y,r,b]=bounds;
  if(!bounds.every(Number.isInteger)||x<0||y<0||r>original.width||b>original.height||r<=x+1||b<=y+1){
    $('error').textContent='请在照片内框定至少 2 × 2 像素。';
    return;
  }
  box=[x,y,r,b];
  editing(false);
  rangeFields();
  renderBox();
}
function renderBox(){
  if(!box)return show(original,frame,frame?.metrics||features(original));
  const [x,y,r,b]=box;
  const w=r-x,h=b-y,scale=Math.min(1,1360/Math.max(w,h));
  const cropped=document.createElement('canvas');
  cropped.width=Math.max(1,Math.round(w*scale));cropped.height=Math.max(1,Math.round(h*scale));
  const ctx=cropped.getContext('2d');
  ctx.imageSmoothingQuality='high';
  ctx.drawImage(original,x,y,w,h,0,0,cropped.width,cropped.height);
  const m={...features(cropped),width:w,height:h};
  show(cropped,null,m);
  $('attribution').textContent=frame?frame.source+' · 局部再选区':'本机照片 · 局部自检';
  $('dims').textContent=w+' × '+h+' 像素　相对当前底图 ['+box.join(', ')+']';
  $('case').textContent=(frame?frame.name:'本机照片')+' · 局部　/　'+model.version;
  $('preview').setAttribute('aria-label','选区预览');
  current.name=$('case').textContent.split('　/')[0];
  nav.querySelector('[data-key="'+(frame?.key||'')+'"]')?.setAttribute('aria-pressed','true');
}
function point(e){
  const bounds=canvas.getBoundingClientRect();
  const scale=Math.min(bounds.width/canvas.width,bounds.height/canvas.height);
  const norm=(v,size,scaled)=>Math.max(0,Math.min(1,(v-(size-scaled)/2)/scaled));
  return [Math.round(norm(e.clientX-bounds.left,bounds.width,canvas.width*scale)*original.width),
    Math.round(norm(e.clientY-bounds.top,bounds.height,canvas.height*scale)*original.height)];
}
function corners(e){
  const [x,y]=point(e);
  return [Math.min(anchor[0],x),Math.min(anchor[1],y),Math.max(anchor[0],x),Math.max(anchor[1],y)];
}
canvas.onpointerdown=e=>{
  if(!canvas.classList.contains('drawing')||!e.isPrimary||e.button!==0)return;
  canvas.setPointerCapture(e.pointerId);
  anchor=point(e);
};
canvas.onpointermove=e=>{
  if(!anchor||!e.isPrimary)return;
  const [x,y,r,b]=corners(e);
  // Redraw the existing buffer without resizing it and losing pointer capture.
  const ctx=canvas.getContext('2d'),sx=canvas.width/original.width,sy=canvas.height/original.height;
  ctx.drawImage(original,0,0,canvas.width,canvas.height);
  ctx.fillStyle='#d8e8b72e';ctx.fillRect(x*sx,y*sy,(r-x)*sx,(b-y)*sy);
  for(const [width,colour] of [[8,'#123e37'],[4,'#fff2bb']]){
    ctx.strokeStyle=colour;ctx.lineWidth=width;ctx.strokeRect(x*sx,y*sy,(r-x)*sx,(b-y)*sy);
  }
};
canvas.onpointerup=e=>{
  if(!anchor||!e.isPrimary)return;
  const bounds=corners(e);anchor=null;applyBox(bounds);
};
canvas.onpointercancel=()=>{if(anchor){anchor=null;paintBase();}};
$('apply').onclick=()=>{if(original)applyBox(coords.map(el=>el.valueAsNumber));};
$('draw').onclick=()=>{
  if(!original)return;
  const on=!canvas.classList.contains('drawing');
  editing(on);
  if(!on)renderBox();
};
$('restore').onclick=()=>{
  if(!original)return;
  activate(original,frame);
  $('draw').focus();
};
$('hold').onclick=()=>{
  if(!current||canvas.classList.contains('drawing'))return;
  clearMatch();
  heldFrame={...measuredFrame(),readings:current.readings};
  const target=$('prior');
  target.src=canvas.toDataURL('image/jpeg',.83);
  target.alt='对照参考 · '+current.name;
  $('prior-info').textContent=current.name+' · '+current.title;
  $('prior-stat').textContent='亮度 '+heldFrame.readings.light+' / 255　细节保留比 '+heldFrame.readings.detail;
  $('compare').hidden=false;
  $('pair-wait').hidden=false;
  $('hold').textContent='更换对照';
};
$('clear').onclick=()=>{
  clearMatch();
  $('compare').hidden=true;$('prior').removeAttribute('src');
  $('prior-info').textContent=$('prior-stat').textContent='';$('hold').textContent='留作对照';
  ($('hold').disabled?$('draw'):$('hold')).focus();
};
window.addEventListener('beforeprint',()=>{
  if(original && canvas.classList.contains('drawing')){editing(false);renderBox();}
});
