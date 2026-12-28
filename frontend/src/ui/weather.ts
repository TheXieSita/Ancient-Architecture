import {useEffect, useRef} from 'react';
import type {AtmosphereView, WeatherKind} from '../lib/atmosphere';

type WeatherOptions = Pick<AtmosphereView, 'weather' | 'time' | 'strength' | 'low'>;
const TAU = Math.PI * 2;
const clamp = (n:number) => Math.min(1, Math.max(0, n));

// 先在小画布绘制花瓣、雪晶、光晕，逐帧只需缩放、旋转和位移。
function sprite(kind:WeatherKind, night:boolean, variant:number) {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 64;
  const c = tile.getContext('2d')!;
  c.translate(32,32);
  if (kind === 'petals') {
    const pink = c.createLinearGradient(-13,-20,12,20);
    pink.addColorStop(0, variant ? '#ffe9e6' : '#ffbbbf');
    pink.addColorStop(.57, variant ? '#ff92a2' : '#f97990');
    pink.addColorStop(1,'#ad3358');
    c.beginPath();
    c.moveTo(0,-17);
    c.bezierCurveTo(7,-34,24,-20,19,-5);
    c.quadraticCurveTo(16,14,-3,26);
    c.bezierCurveTo(-29,8,-22,-32,-6,-26);
    c.closePath();
    c.fillStyle = pink;
    c.fill();
    c.lineWidth = 2;
    c.strokeStyle = '#b73e61a6';
    c.stroke();
    c.beginPath();
    c.moveTo(-3,23);
    c.quadraticCurveTo(-9,4,-2,-14);
    c.strokeStyle = '#fff7ef9e';
    c.stroke();
  } else if (kind === 'snow') {
    c.shadowColor = '#395773';
    c.shadowBlur = night ? 3 : 7;
    if (variant) {
      c.beginPath();
      for (let i=0;i<6;i++) {
        c.rotate(TAU/6);
        c.moveTo(0,0); c.lineTo(0,25);
        c.moveTo(-7,19); c.lineTo(0,13); c.lineTo(7,19);
      }
      c.strokeStyle = '#fcffff';
      c.lineWidth = 4;
      c.lineCap = 'round';
      c.stroke();
    } else {
      c.beginPath();
      c.arc(0,0,15,0,TAU);
      c.fillStyle = '#faffff';
      c.fill();
    }
  } else {
    const light = c.createRadialGradient(0,0,0,0,0,31);
    light.addColorStop(0,'#ffffef');
    light.addColorStop(.14,night ? '#fffab8' : '#fff3b6');
    light.addColorStop(.3,night ? '#ffcf4c80' : '#ffd685a6');
    light.addColorStop(1,'#ffc65400');
    c.fillStyle = light;
    c.fillRect(-32,-32,64,64);
  }
  return tile;
}

// 叠加不同尺度的周期噪声，水平平移时无接缝。沿纵向压缩雾气，形成贴山的雾带。
function cloudTile(fog:boolean, night:boolean) {
  const tile = document.createElement('canvas');
  const w=416, h=208;
  tile.width=2*w;
  tile.height=h;
  const c = tile.getContext('2d')!;
  const field = new Float32Array(w*h);
  const ease = (v:number) => v*v*(3-2*v);
  for (let n=4, weight=.72;n<=64;n*=2, weight*=.53) {
    const rows = fog ? n*2 : n/2;
    const grid = Float32Array.from({length:n*(rows+1)}, ()=>Math.random()-.5);
    for(let y=0;y<h;y++) {
      const fy=y/h*rows, i=Math.floor(fy)*n, v=ease(fy%1);
      for(let x=0;x<w;x++) {
        const fx=x/w*n, a=i+Math.floor(fx), b=i+(Math.floor(fx)+1)%n, u=ease(fx%1);
        field[x+y*w]+=weight*((1-v)*((1-u)*grid[a]+u*grid[b])+v*((1-u)*grid[a+n]+u*grid[b+n]));
      }
    }
  }
  const pixels = c.createImageData(w,h);
  const color = fog ? (night ? [184,207,222] : [255,255,251]) : (night ? [8,18,34] : [46,69,92]);
  for(let i=0;i<field.length;i++) {
    const y=Math.floor(i/w)/h;
    const falloff=fog ? Math.sin(Math.PI*y)**2 : clamp(1.28-y*1.82);
    const coverage=clamp(.52 + field[i]*1.9);
    // 夜里云边透出月光，云心保持暗色。
    const silver=night && !fog ? 88*(1-coverage) : 0;
    pixels.data[4*i]=color[0]+silver;
    pixels.data[4*i+1]=color[1]+silver;
    pixels.data[4*i+2]=color[2]+silver;
    pixels.data[4*i+3]=falloff*coverage*(fog ? 202 : night ? 218 : 164);
  }
  // 同一雾层横向铺两次。每帧只采样一块连续区域，避免小数坐标产生透明竖线。
  c.putImageData(pixels,0,0);
  c.putImageData(pixels,w,0);
  return tile;
}

function rain(c:CanvasRenderingContext2D, w:number, h:number, count:number, night:boolean) {
  // 近处雨滴有亮边和渐隐水线，远处更细更短。皆沿风向倾斜。
  const drop=document.createElement('canvas');
  drop.width=24;
  drop.height=96;
  const pen=drop.getContext('2d')!;
  const trail=pen.createLinearGradient(0,0,0,96);
  trail.addColorStop(0,'transparent');
  trail.addColorStop(.65,night ? '#93b6d4b5' : '#2a5065c9');
  trail.addColorStop(1,night ? '#e5f6ff' : '#22435a');
  pen.beginPath();
  pen.moveTo(19,0);
  pen.lineTo(7,92);
  pen.quadraticCurveTo(4,98,2,92);
  pen.closePath();
  pen.fillStyle=trail;
  pen.fill();
  const glint=pen.createLinearGradient(0,26,0,96);
  glint.addColorStop(0,'#ffffff00');
  glint.addColorStop(1,'#ffffffed');
  pen.strokeStyle=glint;
  pen.lineWidth=2.7;
  pen.lineCap='round';
  pen.beginPath();
  pen.moveTo(17,26);
  pen.lineTo(7,92);
  pen.stroke();
  const drops = Array.from({length:count},()=>({
    x:Math.random()*(w+110), y:Math.random()*(h+48), depth:.4+Math.random()*.9,
  }));
  const rings = Array.from({length:Math.ceil(count/14)},()=>({
    x:Math.random()*w,y:h*(.82+.17*Math.random()),age:Math.random(),size:9+Math.random()*18,
  }));
  return (dt:number)=>{
    for(const p of drops) {
      const speed=dt*p.depth;
      p.y+=770*speed;
      p.x-=113*speed;
      if (p.y>h+48) { p.y-=h+48; p.x=Math.random()*(w+110); }
      if (p.x<-5) p.x+=w+115;
      const length=31*p.depth;
      c.globalAlpha=p.depth*.76;
      c.drawImage(drop,p.x,p.y-length,length*.25,length);
    }
    for(const ring of rings) {
      ring.age+=dt*1.6;
      if(ring.age>=1) {ring.age=0;ring.x=Math.random()*w;}
      c.globalAlpha=(1-ring.age)*.86;
      const r=ring.age*ring.size+1;
      c.beginPath();
      c.ellipse(ring.x,ring.y,r,r*.22,0,0,TAU);
      c.strokeStyle=night ? '#d9ebfa' : '#395e72';
      c.lineWidth=1.2;
      c.stroke();
    }
    c.globalAlpha=1;
  };
}

function drift(c:CanvasRenderingContext2D, w:number, h:number, count:number, kind:WeatherKind, night:boolean) {
  const petals=kind==='petals', snow=kind==='snow';
  const fireflies=kind==='clear' && night;
  const images=[sprite(kind,night,0),sprite(kind,night,1)];
  const particles=Array.from({length:count},(_,i)=>{
    const depth=.55+Math.random()*.85;
    const variant=snow ? +(i%7===0) : i%2;
    const size=petals ? 22 : snow ? (variant ? 17 : 10) : (night ? 21 : 16);
    return {
      x:Math.random()*w,y:(fireflies ? .35+.65*Math.random() : Math.random())*h,
      depth,phase:Math.random()*TAU,angle:Math.random()*TAU,
      rotation:(Math.random()-.5)*(petals ? 2.5 : .82),
      size:depth*size,
      tile:images[variant],
    };
  });
  return (dt:number)=>{
    for(const p of particles) {
      p.phase+=dt*(petals ? 1.8 : 1.25);
      p.angle+=dt*p.rotation;
      const sway=Math.sin(p.phase);
      p.x+=dt*p.depth*((petals ? 24 : 6)+sway*23);
      p.y+=dt*p.depth*(petals ? 39+6*sway : snow ? 48 : -8+11*Math.cos(p.phase));
      if(p.y>h+16) { p.y=-16; p.x=Math.random()*w; }
      if(p.y<(fireflies ? .27*h : -16)) p.y=h+16;
      if(p.x>w+16) p.x=-16;
      if(p.x<-16) p.x=w+16;
      c.save();
      c.translate(p.x,p.y);
      c.rotate(p.angle);
      if(petals) c.scale(1,.42+.58*Math.abs(Math.cos(p.phase*.85)));
      c.globalAlpha=kind==='clear' ? .65+.35*sway : Math.min(.98,p.depth*.93);
      if (fireflies) c.globalAlpha*=clamp((p.y/h-.27)*9);
      c.drawImage(p.tile,-p.size/2,-p.size/2,p.size,p.size);
      c.restore();
    }
  };
}

// 调帧率时保留粒子的位置和轨迹，预览与正文使用相同的调度。
export function useWeather({weather,time,strength,low,fps}:AtmosphereView, paused=false) {
  const ref=useRef<HTMLCanvasElement>(null);
  const rate=useRef(fps);
  useEffect(()=>{rate.current=fps;},[fps]);
  useEffect(()=>{
    if (!ref.current || paused) return;
    return mountWeather(ref.current,{weather,time,strength,low},rate);
  },[weather,time,strength,low,paused]);
  return ref;
}

// 静止/低性能模式保留一帧，让用户能看出所选天气，隐藏页面不排下一帧。
function mountWeather(canvas:HTMLCanvasElement, {weather,time,strength,low}:WeatherOptions, rate:{current:number}) {
  const ctx=canvas.getContext('2d');
  if(!ctx) return;
  const reduce=matchMedia('(prefers-reduced-motion: reduce)');
  const vapor=weather==='mist'||weather==='cloud';
  const night=time==='night', gentle=strength===1;
  const tile=vapor ? cloudTile(weather==='mist',night) : null;
  let raf=0, last=0, next=0;
  let draw:((dt:number)=>void) | undefined;
  function tick(now:number) {
    if (!draw) return;
    raf=requestAnimationFrame(tick);
    const elapsed=now-last;
    // 按目标时间线消化小数余量，避免 144 Hz 屏上 60 帧档落到 48 帧。
    // 长帧后直接跳到下一个时间点，不在一帧内追绘。
    if(elapsed <= 0 || now + .5 < next) return;
    if(rate.current) {
      const interval=1000/rate.current;
      next+=(1+Math.floor((now+.5-next)/interval))*interval;
    } else next=now;
    last=now;
    draw(Math.min(.05,elapsed*.001)*(gentle ? .72 : 1));
  }
  function schedule() {
    cancelAnimationFrame(raf);
    if(draw && !document.hidden && !low && strength && !reduce.matches) {
      last=performance.now();
      next=last;
      raf=requestAnimationFrame(tick);
    }
  }
  const resize=()=>{
    const w=canvas.clientWidth, h=canvas.clientHeight;
    if (!w || !h) {draw=undefined; cancelAnimationFrame(raf); return;}
    // 高刷下控制整张透明画布的填充量，照片与文字仍使用原始分辨率。
    const scale=vapor ? Math.min(1,640/w) : Math.min(devicePixelRatio,low ? 1 : 1.5,
      2048/Math.max(w,h),weather === 'rain' ? Math.sqrt(2_100_000/(w*h)) : Infinity);
    const width=Math.round(w*scale), height=Math.round(h*scale);
    if (draw && canvas.width===width && canvas.height===height) return;
    canvas.width=width;
    canvas.height=height;
    ctx.setTransform(width/w,0,0,height/h,0,0);
    const density={rain:290,snow:170,petals:68,clear:45,mist:0,cloud:0}[weather];
    const count=Math.ceil(Math.min(1.68,Math.max(.18,w*h/1_200_000))*density*(gentle ? .52 : 1));
    let offset=0;
    const paint=tile ? (dt:number)=>{
      offset=(offset+dt*(weather==='mist' ? 16 : 8))%w;
      ctx.globalAlpha=gentle ? .65 : 1;
      const period=tile.width/2;
      ctx.drawImage(tile,(1-offset/w)*period,0,period,tile.height,0,0,w,h);
    } : weather==='rain' ? rain(ctx,w,h,count,night) : drift(ctx,w,h,count,weather,night);
    draw=(dt:number)=>{
      ctx.clearRect(0,0,w,h);
      paint(dt);
    };
    draw(0);
    schedule();
  };
  resize();
  const observer=new ResizeObserver(resize);
  observer.observe(canvas);
  reduce.addEventListener('change',schedule);
  document.addEventListener('visibilitychange',schedule);
  return ()=>{
    cancelAnimationFrame(raf);
    observer.disconnect();
    reduce.removeEventListener('change',schedule);
    document.removeEventListener('visibilitychange',schedule);
  };
}
