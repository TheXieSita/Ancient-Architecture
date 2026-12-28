// Offline renderer. Pass the fitted GLB and the path for the web atlas.
// Only the atlas ships with the app. The renderer does not need a web server.
import {chromium} from '../../frontend/node_modules/playwright/index.mjs';
import {writeFile,readFile} from 'node:fs/promises';
import {resolve,sep} from 'node:path';

const [, , file, target, preview] = process.argv;
const modules=resolve('frontend/node_modules/three');
const atlas=JSON.parse((await readFile('frontend/src/features/lingling/cel.json','utf8')).trim());
const browser=await chromium.launch({channel:'msedge'});
try {
  const page=await browser.newPage({offline:true});
  page.on('console',e=>console.log(e.text()));
  await page.route('**/*',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/')return route.fulfill({contentType:'text/html',body:
      '<script type="importmap">{"imports":{"three":"/build/three.module.js"}}</script>'});
    if(path==='/model.glb')return route.fulfill({path:file,contentType:'model/gltf-binary'});
    const src=resolve(modules,'.'+path);
    if(!src.startsWith(modules+sep)||!src.endsWith('.js'))return route.abort();
    return route.fulfill({path:src,contentType:'text/javascript'});
  });
  await page.goto('http://localhost/');
  const data=await page.evaluate(async ({preview,atlas})=>{
    const T=await import('three');
    const {GLTFLoader}=await import('/examples/jsm/loaders/GLTFLoader.js');
    const model=await new GLTFLoader().loadAsync('/model.glb');
    const scene=new T.Scene(), pivot=new T.Group(), mixer=new T.AnimationMixer(model.scene);
    const head=model.scene.getObjectByName('Head');
    const clips=Object.fromEntries(model.animations.map(c=>[c.name,c]));
    scene.add(pivot);
    pivot.add(model.scene);
    model.scene.position.set(-.052,0,-.004);
    model.scene.traverse(node=>{
      if(!node.isMesh)return;
      if(!node.isSkinnedMesh)throw new Error('Missing skin');
      node.frustumCulled=false;
      const m=node.material;
      node.material=new T.MeshLambertMaterial({
        map:m.map,vertexColors:!!node.geometry.attributes.color,side:m.side,color:m.color
      });
      // Keep the painted shadows and layer two broad, cool cel bands onto them.
      node.material.onBeforeCompile=sh=>{
        sh.fragmentShader=sh.fragmentShader.replace('#include <opaque_fragment>',`
          float lit=dot(normal, normalize(vec3(-.45,.78,.43)));
          vec3 band=mix(vec3(.69,.71,.84),vec3(.91,.93,.99),smoothstep(-.22,-.18,lit));
          band=mix(band,vec3(1.035,1.02,1.02),smoothstep(.39,.42,lit));
          float warm=smoothstep(.01,.12,diffuseColor.r-diffuseColor.b);
          outgoingLight=diffuseColor.rgb*mix(band,vec3(1.),warm);
          #include <opaque_fragment>`);
      };
    });
    const {columns:cols,rows}=atlas;
    const W=preview?224:atlas.width,H=preview?296:atlas.height;
    const renderer=new T.WebGLRenderer({alpha:true,premultipliedAlpha:false});
    const w=2*W,h=2*H, half=.536;
    renderer.setSize(w,h);
    const rt=new T.WebGLRenderTarget(w,h,{depthTexture:new T.DepthTexture(w,h)});
    const camera=new T.OrthographicCamera(-half*w/h,half*w/h,half,-half,2,4);
    camera.position.set(3,0,0);camera.lookAt(0,0,0);
    const pass=new T.Scene();
    pass.add(new T.Mesh(new T.PlaneGeometry(2,2),new T.ShaderMaterial({
      uniforms:{depth:{value:rt.depthTexture},src:{value:rt.texture},px:{value:new T.Vector2(1/w,1/h)}},
      vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader:`
        uniform sampler2D depth,src;
        uniform vec2 px;
        varying vec2 v;
        void main(){
          vec4 c=texture2D(src,v);
          float d=texture2D(depth,v).r;
          float edge=0.;
          for(int i=0;i<8;i++){
            float a=.78539816*float(i);
            vec2 stepUV=vec2(cos(a),sin(a))*px*(c.a==0.?2.8:1.8);
            float f=texture2D(depth,v+stepUV).r;
            edge=max(edge,smoothstep(.022,.052,d-f));
          }
          vec3 ink=vec3(.027,.014,.063);
          if(c.a==0.){
            if(edge==0.) discard;
            c=vec4(ink,1.);
          }else c.rgb=mix(c.rgb,ink,edge*.66);
          gl_FragColor=c;
          #include <colorspace_fragment>
        }`
    })));
    const canvas=document.createElement('canvas');
    canvas.width=W*(preview?6:cols);canvas.height=H*(preview?3:rows);
    const ctx=canvas.getContext('2d');
    ctx.imageSmoothingQuality='high';
    if(preview){ctx.fillStyle='#efece6';ctx.fillRect(0,0,canvas.width,canvas.height);}
    let frame=0;
    function draw(dir,clip='',t=0,weight=1){
      mixer.stopAllAction();
      head.quaternion.identity();
      if(clip){
        const action=mixer.clipAction(clips[clip]);
        action.reset().setEffectiveWeight(weight).play();
        mixer.setTime(t*clips[clip].duration);
      }
      pivot.rotation.y=dir*73*Math.PI/180;
      head.rotateY(-dir*27*Math.PI/180);
      renderer.setRenderTarget(rt);
      renderer.render(scene,camera);
      renderer.setRenderTarget(null);
      renderer.render(pass,camera);
      const n=preview?6:cols;
      ctx.drawImage(renderer.domElement,(frame%n)*W,Math.floor(frame/n)*H,W,H);
      frame++;
    }
    draw(0);
    if(preview){
      for(const t of [.18,.31,.42,.53,.66])draw(0,'Wave',t);
      for(let i=0;i<6;i++)draw(-1,'Walk',i/6);
      for(let i=0;i<6;i++)draw(1,'Walk',(i+.5)/6);
      return canvas.toDataURL();
    }
    // Ease from rest into the first contact of each gait. The last frame of
    // every turn and the first frame of the corresponding stride coincide.
    for(const clip of ['Walk','Run'])for(const d of [-1,1])for(let i=1;i<=atlas.turn.count;i++){
      const u=i/atlas.turn.count;
      draw(d*(.5-.5*Math.cos(Math.PI*u)),clip,0,u*u*(3-2*u));
    }
    for(const clip of ['Walk','Run','Wave','Stretch']){
      const {ms,count}=atlas[clip.toLowerCase()];
      if(Math.round(clips[clip].duration*1000)!==ms)throw new Error(clip+' timing mismatch');
      const directions=clip==='Walk'||clip==='Run'?[-1,1]:[0];
      for(const d of directions)for(let i=0;i<count;i++)draw(d,clip,i/count);
    }
    if(frame!==cols*rows)throw new Error('Incomplete atlas');
    const rgba=ctx.getImageData(0,0,canvas.width,canvas.height).data;
    for(let y=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++){
      if(x%W>0&&x%W<W-1&&y%H>0&&y%H<H-1)continue;
      if(rgba[4*(y*canvas.width+x)+3])throw new Error('Clipped pose at '+x+','+y);
    }
    return canvas.toDataURL('image/webp',.95);
  },{preview:preview==='--preview',atlas});
  await writeFile(target,Buffer.from(data.split(',')[1],'base64'));
}finally{
  await browser.close();
}
