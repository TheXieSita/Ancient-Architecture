import {test,expect} from '@playwright/test';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
test.use({baseURL:process.env.CASE_URL||'http://127.0.0.1:8043',viewport:{width:1280,height:900},launchOptions:{args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']}});
test('同GLB四角度三材质诊断、导出背景前后对照',async({page})=>{
 const out='../docs/material-diagnostic';mkdirSync(out,{recursive:true});
 const errors:string[]=[],writes:string[]=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.method()!=='GET')writes.push(r.url())});
 await page.goto('/?viewer=sample&revision=plain');await expect(page.getByRole('button',{name:'背面视角'})).toBeVisible({timeout:30000});
 const manifest:any={source:'原创示例，非真实生成',sha256:createHash('sha256').update(readFileSync('public/examples/gray-house-plain.glb')).digest('hex'),views:[]};
 for(const [view,label] of [['front','正面视角'],['side','侧面视角'],['back','背面视角'],['eave','屋檐近景']]){
  await page.getByRole('button',{name:label,exact:true}).click();
  for(const mode of ['normal','neutral','wire']){
   const info=await page.evaluate(mode=>{
    const el:any=document.querySelector('model-viewer');
    // 仅测试工具访问当前锁定 model-viewer 4.1.0 内部场景，不进入产品接口。
    const sym=Object.getOwnPropertySymbols(el).find(s=>s.description==='scene');
    if(!sym)throw Error('查看器内部版本不兼容');const scene=el[sym];
    let meshes=0,triangles=0;
    scene.model.traverse((mesh:any)=>{
     if(!mesh.isMesh)return;meshes++;triangles+=(mesh.geometry.index?.count||mesh.geometry.attributes.position.count)/3;
     if(!mesh.userData.diagnosticOriginal)mesh.userData.diagnosticOriginal=mesh.material;
     if(mesh.material!==mesh.userData.diagnosticOriginal){for(const m of Array.isArray(mesh.material)?mesh.material:[mesh.material])m.dispose();}
     const original=mesh.userData.diagnosticOriginal;
     if(mode==='normal'){mesh.material=original;return;}
     const convert=(m:any)=>{const c=m.clone();for(const k of Object.keys(c)){if(k.endsWith('Map')||k==='map')c[k]=null;}c.color?.set('#a0a0a0');c.emissive?.set('#000000');c.metalness=0;c.roughness=1;c.vertexColors=false;c.transparent=false;c.opacity=1;c.wireframe=mode==='wire';c.needsUpdate=true;return c;};
     mesh.material=Array.isArray(original)?original.map(convert):convert(original);
    });scene.queueRender();
    return {mode,meshes,triangles,orbit:el.getCameraOrbit(),target:el.cameraTarget,fov:el.getFieldOfView(),exposure:el.exposure,environment:el.environmentImage};
   },mode);
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   await page.locator('model-viewer').screenshot({path:out+'/'+view+'-'+mode+'.png'});manifest.views.push({view,...info});
  }
 }
 // 页面重载恢复所有原始材质；模型字节始终未改。
 await page.reload();await page.getByRole('button',{name:'正面视角',exact:true}).click();
 await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
 const control=page.getByRole('checkbox',{name:/截图使用中性底色/});
 for(const [checked,name] of [[false,'before-transparent'],[true,'after-neutral']] as const){
  await control.setChecked(checked);const d=page.waitForEvent('download');
  await page.getByRole('button',{name:'保存当前视角截图',exact:true}).click();await (await d).saveAs(out+'/'+name+'.png');
 }
 writeFileSync(out+'/manifest.json',JSON.stringify(manifest,null,2));
 expect(new Set(manifest.views.map((x:any)=>x.triangles)).size).toBe(1);
 expect(writes).toEqual([]);expect(errors).toEqual([]);
});
