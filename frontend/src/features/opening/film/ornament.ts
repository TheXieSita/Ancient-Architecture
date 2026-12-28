import * as T from 'three';
import { pi, texture, V, random, Yard } from './craft';

// 额枋彩画的连续纹样。使用同一张本地绘制的贴图，避免为每一瓣花叶提交网格。
export function polychrome() {
  const map = texture(512, (c, r) => {
    c.fillStyle = '#103d42';
    c.fillRect(0, 0, 512, 512);
    c.scale(1, 4);
    c.translate(256, 64);
    for (const s of [-1, 1]) {
      c.save();
      c.scale(1, s);
      for (const [h, w, color] of [
        [59, 10, '#984526'],
        [52, 4, '#e0b35e'],
        [46, 2, '#799193'],
      ] as const) {
        c.fillStyle = color;
        c.fillRect(-256, h - w / 2, 512, w);
      }
      for (let i = -8; i < 8; i++) {
        c.strokeStyle = '#f1d695';
        c.lineWidth = 1.4;
        c.beginPath();
        c.arc(i * 32 + 16, 43, 12, pi, 2 * pi);
        c.stroke();
        c.fillStyle = '#ae622c';
        c.fillRect(i * 32 + 13, 37, 6, 6);
      }
      c.restore();
    }
    for (const s of [-1, 1])
      for (const d of [-1, 1]) {
        c.save();
        c.scale(s, d);
        c.strokeStyle = '#d9af5e';
        c.lineWidth = 2.5;
        c.beginPath();
        c.moveTo(0, 42);
        c.lineTo(39, 42);
        c.quadraticCurveTo(56, 6, 86, 2);
        c.bezierCurveTo(119, -2, 156, 41, 211, 15);
        c.bezierCurveTo(235, 4, 246, 27, 256, 24);
        c.stroke();
        for (let i = 0; i < 5; i++) {
          c.save();
          c.translate(72 + i * 36, 7 + 12 * Math.sin(i * pi * 0.25));
          c.rotate(-0.52);
          c.fillStyle = i % 2 ? '#539a87' : '#387a88';
          c.beginPath();
          c.ellipse(0, 0, 19, 6, 0, 0, 2 * pi);
          c.fill();
          c.stroke();
          c.restore();
        }
        c.restore();
      }
    for (const x of [-256, 0, 256]) {
      c.save();
      c.translate(x, 0);
      c.scale(x === 0 ? 1 : 0.65, x === 0 ? 1 : 0.65);
      c.fillStyle = '#163752';
      c.strokeStyle = '#efc06e';
      c.beginPath();
      c.arc(0, 0, 43, 0, 2 * pi);
      c.fill();
      c.stroke();
      for (let i = 0; i < 12; i++) {
        c.rotate(pi / 6);
        c.fillStyle = i % 2 ? '#669e8f' : '#ab6637';
        c.beginPath();
        c.ellipse(0, 23, 5.2, 13, 0, 0, pi * 2);
        c.fill();
        c.stroke();
      }
      c.fillStyle = '#e7ba67';
      c.beginPath();
      c.arc(0, 0, 9, 0, pi * 2);
      c.fill();
      c.restore();
    }
    c.resetTransform();
    for (let i = 0; i < 9800; i++) {
      c.fillStyle = i % 2 ? '#fff4b622' : '#170f0929';
      c.fillRect(r() * 512, r() * 512, 1 + r() * 4, r() * 3);
    }
  });
  map.repeat.set(7, 1);
  return new T.MeshStandardMaterial({
    map,
    emissiveMap: map,
    emissive: 0xffffff,
    emissiveIntensity: 0.14,
    roughness: 0.65,
  });
}


// 层枝沿弯曲的母枝分叉，透明裁切的针簇以随机倾角交叉安放，保留枝间的空隙。
export function pine(y:Yard,x:number,z:number,h:number,seed:number,base=0){
 const r=random(seed),m=y.ink;
 const map=texture(128,(c,q)=>{
   for(let j=0;j<130;j++){
    const a=q()*2.88-1.44,d=(.23+.76*q())*54;
    const u=64+d*Math.sin(a),v=108-d*Math.cos(a)-12*q();
    c.strokeStyle='#263a2e';c.beginPath();c.moveTo(64,114);c.lineTo(u,v);c.stroke();
    for(let k=0;k<22;k++){
     c.strokeStyle=['#4c604b','#62725a','#86916a','#374e42'][k%4];c.lineWidth=.8+q();
     const b=a+q()*3.6-1.8,L=7+17*q();
     c.beginPath();c.moveTo(u,v);c.lineTo(u+Math.sin(b)*L,v-Math.cos(b)*L);c.stroke()
    }
   }
 })
 const needles=new T.MeshStandardMaterial({map,side:T.DoubleSide,alphaTest:.37,roughness:1,emissiveMap:map,emissive:'#515548'});
 const local=(u:number,v:number,w:number)=>V(x+h*u,base+h*v,z+h*w);
 const trunk=new T.CatmullRomCurve3([local(0,0,0),local(.048,.24,0),local(-.021,.43,.012),local(-.09,.58,0),local(-.029,.74,-.055),local(-.052,.94,-.02)]);
 const tube=(path:T.Curve<T.Vector3>,radius:number)=>{
   const g=new T.TubeGeometry(path,24,radius,9),p=g.getAttribute('position');
   for(let i=0;i<=24;i++){
    const center=path.getPointAt(i/24);
    for(let j=0;j<=9;j++){
     const k=i*10+j,b=V(0,0,0).fromBufferAttribute(p,k).lerp(center,.88*Math.pow(i/24,.73));
     p.setXYZ(k,b.x,b.y,b.z)
    }
   }
   y.surface(m.trunk,g)
 }
 tube(trunk,h*.029);
 for(let i=0;i<14;i++){
   const start=trunk.getPointAt(.37+i*.047),a=i*2.39+.42,L=h*(.41-.019*i)*(.81+.42*r());
   const mid=start.clone().add(V(.46*L*Math.cos(a),-.036*h,.42*L*Math.sin(a)));
   const end=start.clone().add(V(L*Math.cos(a),.065*h,L*Math.sin(a)));
   tube(new T.CatmullRomCurve3([start,mid,end]),.011*h)
   for(let j=0;j<12;j++){
     const p=mid.clone().lerp(end,.08+.91*r()),b=a+(j%2?1:-1)*(.44+r()),l=h*(.037+.103*r());
     const tip=p.clone().add(V(l*Math.cos(b),h*(.018+.04*r()),l*Math.sin(b)))
     y.branch(m.trunk,p,tip,.0029*h);
     for(let k=0;k<5;k++){
       const size=h*(.057+.063*r());
       y.surface(needles,new T.PlaneGeometry(size,size*.72).rotateY((r()-.5)*1.8).rotateZ((r()-.5)*2).rotateX(-.92*r()).translate(tip.x+(r()-.5)*size,tip.y+.01*h,tip.z+(r()-.5)*size))
     }
   }
 }
}
export function rockery(y:Yard,x:number,z:number,h:number,seed:number){
 const r=random(seed);
 for(let i=0;i<11;i++){
   const g=new T.IcosahedronGeometry(1,5),p=g.getAttribute('position');
   for(let j=0;j<p.count;j++){
     const u=p.getX(j),v=p.getY(j),w=p.getZ(j),b=1+.17*Math.sin(4*u+6*v+i)*Math.cos(4*w-5*v)+.065*Math.sin(11*u+5*w);
     p.setXYZ(j,u*b+.26*v,v*b,w*b)
   }
   const s=h*(.25+r()*.65);g.computeVertexNormals();
   y.surface(y.ink.edge,g.scale(s*.53,s,s*.56).rotateZ(.58-r()).translate(x+(r()-.5)*h*3,0,z+(r()-.5)*h))
 }
}
// 连续回纹窗扇。窗纸退于棂条之后，临水廊使用通透窗格。
export function screens(y:Yard,count:number,w:number,h:number,base:number,z:number,red=false){
 const m=y.ink,frame=red?m.red:m.wood;
 for(let j=0;j<count;j++){
   const x=(j-(count-1)*.5)*w;
   y.box(frame,x,base+h*.15,z,w*.96,h*.3,.091)
   y.box(m.dark,x,base+h*.15,z+.052,w*.77,h*.19,.034)
   y.box(frame,x,base+h*.15,z+.078,w*.71,h*.17,.033)
   for(const k of [-1,1]){
    y.box(frame,x+k*w*.48,base+h*.5,z,.056,h,.105)
    y.box(frame,x+k*w*.27,base+h*.65,z,.034,h*.68,.065)
    y.box(frame,x,base+h*(.65+k*.19),z,w,.039,.066);
   }
   for(const a of [0,.3,.99])y.box(frame,x,base+h*a,z,w,.084,.111)
   for(let k=0;k<3;k++)for(const sign of [-1,1]){
    y.box(frame,x,base+h*(.65+sign*(.222+.038*k)),z,w,.027,.054)
   }
   for(const a of [0,1,2,3])y.box(frame,x,base+h*.65,z,w*.38,.032,.046,0,0,a*pi/4)
 }
}
