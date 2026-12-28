import {test, expect, type Page} from '@playwright/test';
import {join} from 'node:path';
import {writeFileSync} from 'node:fs';

// CDP pinch zoom pans the visual viewport. Playwright's locator hit test
// can use the panned offset twice. Bring the control into view, then use
// visual coordinates for the pointer and layout coordinates for hit testing.
async function tool(page: Page, name: string) {
  const button=page.getByRole('button',{name,exact:true});
  if (await page.evaluate(()=>window.visualViewport?.scale===1)) return button.click();
  await expect(button).toBeEnabled();
  const point=await button.evaluate(el=>{
    el.scrollIntoView({block:'center',inline:'center',behavior:'instant'});
    const rect=el.getBoundingClientRect();
    const x=rect.x+rect.width/2, y=rect.y+rect.height/2, v=window.visualViewport!;
    const visible=x>=v.offsetLeft && x<v.offsetLeft+v.width && y>=v.offsetTop && y<v.offsetTop+v.height;
    return {x:x-v.offsetLeft,y:y-v.offsetTop,clear:visible && el.contains(document.elementFromPoint(x,y))};
  });
  expect(point.clear).toBe(true);
  await page.mouse.click(point.x,point.y);
}

async function draw(page:Page, box:number[], name:string, reverse=false) {
  await tool(page,'框选细节');
  const plane=page.locator('.detail-plane');
  await plane.scrollIntoViewIfNeeded();
  const rect=(await plane.boundingBox())!;
  const a={x:rect.x+rect.width*box[0],y:rect.y+rect.height*box[1]};
  const b={x:rect.x+rect.width*box[2],y:rect.y+rect.height*box[3]};
  const [start,end]=reverse?[b,a]:[a,b];
  await page.mouse.move(start.x,start.y);
  await page.mouse.down();
  await page.mouse.move(end.x,end.y,{steps:7});
  await page.mouse.up();
  await page.getByLabel('区域名称').fill(name);
  const saved=page.waitForResponse(r=>r.url().endsWith('/regions') && r.request().method()==='POST');
  await tool(page,'观察这里');
  const response=await saved;
  expect(response.status()).toBe(200);
  const card=await response.json();
  await expect(page.locator('.region-card').last()).toBeEnabled();
  return card;
}

async function checkHighlight(page:Page, box:Record<string,number>) {
  const frame=(await page.locator('.detail-plane').boundingBox())!;
  const mark=(await page.locator('.detail-highlight').boundingBox())!;
  expect(Math.abs(mark.x-frame.x-frame.width*box.left)).toBeLessThan(.3);
  expect(Math.abs(mark.y-frame.y-frame.height*box.top)).toBeLessThan(.3);
  expect(Math.abs(mark.width-frame.width*(box.right-box.left))).toBeLessThan(.3);
  expect(Math.abs(mark.height-frame.height*(box.bottom-box.top))).toBeLessThan(.3);
}

for(const [tag,w,h,zoom] of [['横图',440,240,1],['竖图',240,440,1.5]] as const) {
  test(tag+'框选、逐像素裁剪、缩放与回点高亮',async({page})=>{
    // Test the real photo workspace. The introductory overlay owns the pointer while playing.
    await page.addInitScript(()=>localStorage.setItem('gujian-prologue-v1',JSON.stringify({enabled:false})));
    await page.goto('/');
    // 只拦截模型分析。保存原图 / 选区、取裁剪与恢复均使用真实本机后端。
    await page.route('**/regions/*/survey',async route=>{
      const root=route.request().url().split('/regions/')[0];
      const saved=await(await page.request.get(root+'/regions')).json();
      await route.fulfill({json:{id:'test',photo_id:saved.at(-1).photo_id,region:saved.at(-1).number,state:'失败',error:'坐标测试跳过模型调用',observer:null,reviewer:null,calls:[],unknowns:[]}});
    });
    const png=await page.evaluate(([w,h])=>{
      const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
      const ctx=canvas.getContext('2d')!;const pixels=ctx.createImageData(w,h);
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        const i=4*(y*w+x);pixels.data.set([x%256,y%256,(x+3*y)%256,255],i);
      }
      ctx.putImageData(pixels,0,0);
      return canvas.toDataURL().split(',')[1];
    },[w,h]);
    await page.getByLabel('选择现场照片').setInputFiles({name:'坐标校准.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
    await page.locator('.original-photo').evaluate(async el=>await (el as HTMLImageElement).decode());
    await page.getByRole('button',{name:'框选细节',exact:true}).click({trial:true});
    await page.evaluate(z=>document.documentElement.style.zoom=String(z),zoom);
    if(tag==='横图'){
      const cdp=await page.context().newCDPSession(page);
      await cdp.send('Emulation.setPageScaleFactor',{pageScaleFactor:1.25});
      await expect.poll(()=>page.evaluate(()=>window.visualViewport!.scale)).toBeCloseTo(1.25,2);
    }
    const target=[.18,.21,.65,.7];
    const card=await draw(page,target,'定位测试',tag==='竖图');
    const expected=target.map((n,i)=>n*(i%2?h:w));
    card.pixels.forEach((n:number,i:number)=>expect(Math.abs(n-expected[i])).toBeLessThanOrEqual(2));
    expect(await page.evaluate(async c=>{
      const original=document.querySelector<HTMLImageElement>('.original-photo')!;
      const crop=new Image();crop.src=c.crop;await crop.decode();
      const [x,y,r,b]=c.pixels;
      if(crop.naturalWidth!==r-x||crop.naturalHeight!==b-y)return false;
      function rgba(image:HTMLImageElement,sx:number,sy:number){
        const canvas=document.createElement('canvas');canvas.width=r-x;canvas.height=b-y;
        const ctx=canvas.getContext('2d')!;ctx.drawImage(image,-sx,-sy);
        return ctx.getImageData(0,0,r-x,b-y).data;
      }
      const a=rgba(original,x,y),d=rgba(crop,0,0);
      return a.every((v,i)=>v===d[i]);
    },card)).toBe(true);
    await page.reload();
    const label='定位 R-'+String(card.number).padStart(2,'0')+' 定位测试';
    await tool(page,label);
    await checkHighlight(page,card.box);
    await page.setViewportSize({width:470,height:860});
    await page.evaluate(()=>document.documentElement.style.zoom='0.85');
    await tool(page,label);
    await checkHighlight(page,card.box);
  });
}

test('楼阁照片两处真实裁剪（无密钥现场验证）',async({page})=>{
  test.skip(!process.env.DETAIL_DEMO_DIR || process.env.PHOTO_QA_NO_KEY!=='1','仅在无密钥示范验证时执行');
  const dir=process.env.DETAIL_DEMO_DIR!;
  await page.goto('/');
  await page.getByLabel('选择现场照片').setInputFiles(join(dir,'courtyard.jpg'));
  const roof=await draw(page,[215/640,64/427,326/640,124/427],'右侧屋檐');
  const wall=await draw(page,[112/640,112/427,192/640,150/427],'上层墙面与窗格');
  for(const [key,c] of [['eave',roof],['wall',wall]] as const){
    const reply=await page.request.get(c.crop);
    expect(reply.status()).toBe(200);
    writeFileSync(join(dir,key+'-actual.png'),await reply.body());
    await page.getByRole('button',{name:'定位 R-'+String(c.number).padStart(2,'0')+' '+c.name,exact:true}).click();
    await checkHighlight(page,c.box);
  }
  writeFileSync(join(dir,'region-example.json'),JSON.stringify([roof,wall],null,2));
});
