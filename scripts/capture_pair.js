// Compare the pixels that the reader actually sees. No file is retained
// beyond the current tab, and a crop change clears the previous human note.
let heldFrame=null;
// Use exactly the same rounded single-frame readings in both captions and
// their difference. The trained pair classifier keeps its own 96² sample.
function displayedReadings(m){
  return {light:m.brightness.toFixed(1),detail:m.detail_ratio.toFixed(2)};
}
function readingDelta(previous,current){
  const difference=(key,precision)=>{
    const a=Number(previous[key]), b=Number(current[key]);
    return (b>a?'+':'')+(b-a).toFixed(precision);
  };
  return '平均亮度 '+difference('light',1)+' / 255　细节保留比 '+difference('detail',2);
}
function measuredFrame(){
  const frame=document.createElement('canvas');
  frame.width=frame.height=96;
  const context=frame.getContext('2d',{willReadFrequently:true});
  context.imageSmoothingQuality='high';
  context.drawImage(canvas,0,0,96,96);
  const rgba=context.getImageData(0,0,96,96).data,gray=new Uint8Array(96*96);
  let alpha=!!current.m.transparent;
  for(let i=0;i<gray.length;i++){
    gray[i]=Math.round(.299*rgba[4*i]+.587*rgba[4*i+1]+.114*rgba[4*i+2]);
    if(rgba[4*i+3]<255)alpha=true;
  }
  return describeFrame(gray,current.m.width,current.m.height,alpha);
}
function clearMatch(){
  heldFrame=null;
  $('pair-result').hidden=true;
  $('pair-note').textContent=$('pair-deltas').textContent=$('pair-title').textContent='';
  $('pair-result').removeAttribute('data-prediction');
  $('recent').removeAttribute('src');
  document.querySelectorAll('[name="check-pair"]').forEach(el=>{el.checked=false;});
}
function compareSelection(){
  if(!heldFrame)return;
  const latest=measuredFrame(),out=compareFrames(heldFrame,latest,data.pair);
  const message=pairMessage(out);
  $('recent').src=canvas.toDataURL('image/jpeg',.83);
  $('pair-title').textContent=message.title;
  $('pair-note').textContent=message.note;
  $('pair-deltas').textContent=out.reason?'':'当前减对照　'+readingDelta(heldFrame.readings,current.readings);
  $('pair-result').dataset.prediction=out.label;
  $('pair-wait').hidden=true;
  $('pair-result').hidden=false;
  document.querySelectorAll('[name="check-pair"]').forEach(el=>{el.checked=false;});
}
