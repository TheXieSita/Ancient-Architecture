import {expect, test, type Locator, type Page} from '@playwright/test';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import type {Item, Source, Version} from '../src/features/desk/FollowupPanel';
import type {Report} from '../src/features/desk/SurveyReport';
import type {ArchiveDates} from '../src/ui/ArchiveTimes';

test.use({serviceWorkers:'block', contextOptions:{reducedMotion:'reduce'}});
type CaseRecord = {photo:string; name:string; region:number; source:Source; follow:{versions:Version[]}};
const pointers = (images:Source[]) => images.map(({photo_id, crop, pixels}) => ({photo_id, crop, pixels}));

// Derive the expected evidence from the original case, independently of the
// report and its formatting helpers. A photo may have two different crops.
function evidenceLines(first:Version, version:Version) {
  const line = (claim:string, v:number, s:Source) =>
    claim+' 图证 · V'+v+' · 照片 '+s.photo_id.slice(0,12)+' · 像素框 ['+s.pixels.join(', ')+']';
  return [line('F1',1,first.images[0]), ...version.images.map(s=>line('H1',version.version,s))];
}

/** UI-only substitute. Reuse the public images and boxes, never attribute mock opinions to a model call. */
function fixture(): CaseRecord {
  const sample:CaseRecord = JSON.parse(readFileSync(new URL('../public/examples/retake/retake-blur.json', import.meta.url),'utf8'));
  const {photo, region, source} = sample;
  const name = '界面测试替身 · 仅复核 H1';
  const fact:Item = {id:'F1', kind:'事实', status:'支持', judgment:'初图匾面有灰块。', evidence:'灰块遮住了匾面。'};
  const hypotheses:Item[] = [
    {id:'H1', kind:'推测', status:'证据不足', judgment:'匾面可能有字。', evidence:'初图未显示字形。'},
    {id:'H1', kind:'推测', status:'支持', judgment:'有竖排字形。', evidence:'清晰补图中可见三处金色字形。'},
    {id:'H1', kind:'推测', status:'证据不足', judgment:'模糊补图无法辨字。', evidence:'模糊补图无法辨认笔画。'},
  ];
  const versions = sample.follow.versions.map(({version,mode,images,primary}, i) => ({
    version,mode,images,primary,name,questions:[],
    items:i===0 ? [fact,hypotheses[0]] : [
      {...fact, carried_forward:true, source_version:1, evidence_sources:pointers([source])},
      {...hypotheses[i], previous:hypotheses[i-1].judgment, previous_status:hypotheses[i-1].status,
        evidence_sources:pointers(images)},
    ],
  }));
  const result = {name, photo, region, source, repairs:[], follow:{versions, requests:[]}};
  return result;
}

async function verifyEvidence(page:Page, trigger:Locator, expected:(Source & ArchiveDates)[]) {
  await trigger.click();
  const dialog = page.getByRole('dialog',{name:'当时的照片与选区'});
  const cards = dialog.locator('.case-dialog-card');
  await expect(cards).toHaveCount(expected.length);
  for (const [i, source] of expected.entries()) {
    const card = cards.nth(i);
    await expect(card.getByAltText('证据原图 '+(i+1))).toHaveAttribute('src',source.original);
    const caption = card.locator('figcaption');
    await expect(caption.locator('.mono')).toHaveText('照片 '+source.photo_id.slice(0,12)+' · 像素框 '+source.pixels.join('，'));
    if ('photo_registered_at' in source || 'region_saved_at' in source) {
      await expect(caption).toContainText('归档时间按本地时区显示，不代表拍摄时间。');
      const dates = [source.photo_registered_at,source.region_saved_at].filter(v => v != null);
      await expect(caption.locator('time')).toHaveCount(dates.length);
      for (const [index, seconds] of dates.entries()) {
        await expect(caption.locator('time').nth(index)).toHaveAttribute('datetime',new Date(seconds * 1000).toISOString());
      }
    }
    const crop = card.getByAltText('当时裁剪 '+(i+1));
    const [left,top,right,bottom] = source.pixels;
    await expect(crop).toHaveAttribute('src',source.crop);
    await expect(crop).toHaveJSProperty('naturalWidth',right-left);
    await expect(crop).toHaveJSProperty('naturalHeight',bottom-top);
  }
  await dialog.getByRole('button',{name:'关闭证据'}).click();
  await expect(dialog).toHaveCount(0);
}

test('连续两次仅复核 H1，重开后 F1 仍只指向 V1，补拍证据逐轮对应，报告标明沿用', async ({page,baseURL},info) => {
  test.skip(process.env.GUJIAN_E2E_ISOLATED!=='1' || baseURL!==process.env.BASE_URL ||
    !/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL || ''), '仅运行于 check_local_ui 的独立临时工作台');
  const seeded = process.env.GUJIAN_LINEAGE_PHOTO;
  info.annotations.push({type:'数据来源', description:seeded ? '预填临时库，合成图片与模拟模型' : 'UI 替身，仅使用公开样例图片'});
  let record:CaseRecord;
  if (seeded !== undefined) {
    expect(seeded).toMatch(/^[a-f0-9]{64}$/);
    const instance = readFileSync(join(process.env.GUJIAN_AGENT_TEST_ROOT!,'instance.txt'),'utf8').trim();
    const identity = await page.request.get('/api/agent/instance',{maxRedirects:0});
    await expect(identity).toBeOK();
    expect(await identity.json()).toMatchObject({integrated:true, instance, port:Number(new URL(baseURL!).port)});
    const response = await page.request.get('/api/cases/'+seeded+'/1',{maxRedirects:0});
    await expect(response).toBeOK();
    record = await response.json();
    expect(record.photo).toBe(seeded);
  } else record = fixture();

  const {photo,source,follow:{versions}} = record;
  expect(versions.map(v=>v.version)).toEqual([1,2,3]);
  const [first,second,last] = versions;
  expect(first.images).toHaveLength(1);
  expect(second.images[1].crop).not.toBe(last.images[1].crop);
  expect(second.images[1].pixels).not.toEqual(last.images[1].pixels);
  if (seeded) expect([second,last].map(v=>v.images[1].box.left)).toEqual([.1,.2]);
  const base = '/api/detail-photos/'+photo;
  const casePath = '/api/cases/'+photo+'/1';
  const files = new Set(versions.flatMap(v=>v.images.flatMap(s=>[s.original,s.crop,s.thumbnail])));
  const regions = base+'/regions';
  const followups = regions+'/1/followups';
  const report = base+'/report';
  const blocked:string[] = [];
  let opens = 0;
  await page.route('**/*',route=>{
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (url.origin===baseURL && request.method()==='GET') {
      if (!path.startsWith('/api/')) return route.continue();
      if (path==='/api/agent/instance') return route.fulfill({status:404,json:{}});
      if (path===casePath) {
        opens++;
        return seeded ? route.continue() : route.fulfill({json:record});
      }
      if (seeded && (files.has(path+url.search) || [regions,followups,report].includes(path))) return route.continue();
      if (!seeded) {
        if (path===followups) return route.fulfill({json:record.follow});
        if (path===base+'/original') return route.fulfill({path:fileURLToPath(new URL('../public'+source.original,import.meta.url))});
        if (path===regions) return route.fulfill({json:[{photo_id:photo, number:1, name:record.name, box:source.box,
          thumbnail:source.crop, status:'example', notes:null, error:null}]});
        if (path===report) return route.fulfill({json:{photo_id:photo,generated:1700000000,unknowns:[],
          parts:[{region:1, name:record.name, version:3, images:last.images, evidence_history:versions,
            requests:[], supported:[], open:[]}]}});
      }
    }
    blocked.push(request.method()+' '+path);
    return route.abort();
  });
  await page.goto('/?case='+photo+'&region=1');
  await expect(page.locator('#case-event-follow3')).toBeVisible();
  await page.reload();
  await expect(page.locator('#case-event-follow3')).toBeVisible();
  expect(opens).toBe(2);

  for (const version of [second,last]) {
    const row = page.locator('#case-event-follow'+version.version);
    const f = row.locator('button.case-opinion').filter({hasText:'F1 ·'});
    await expect(f.locator('b')).toHaveText('F1 · 沿用 V1，本轮未复核');
    await expect(f).toContainText(first.items.find(i=>i.id==='F1')!.evidence);
    await expect(f).not.toContainText(/模型复核|更新判断|复核沿用了上一版依据|查看两张照片/);
    await expect(row.getByRole('button',{name:'定位补拍新证据'})).toHaveCount(1);
    await verifyEvidence(page,f,first.images);
    const h = row.locator('button.case-opinion').filter({hasText:'H1 · 模型复核'});
    await expect(h).toContainText(version.items.find(i=>i.id==='H1')!.evidence);
    await verifyEvidence(page,h,version.images);
    await verifyEvidence(page,row.getByRole('button',{name:'定位旧结论证据'}),versions[version.version-2].images);
    await verifyEvidence(page,row.getByRole('button',{name:'定位补拍新证据'}),[version.images[1]]);
  }
  await page.goto('/?photo='+photo+'&report=1');
  await expect(page.locator('.report-part > summary').first()).toContainText('R-01 ·');
  async function exportFile(button:string, filename:string) {
    const download = page.waitForEvent('download');
    await page.getByRole('button',{name:button,exact:true}).click();
    const target = info.outputPath(filename);
    await (await download).saveAs(target);
    return readFileSync(target,'utf8');
  }
  const json:Report = JSON.parse(await exportFile('导出报告 JSON','lineage.json'));
  expect(json.photo_id).toBe(photo);
  expect(json.parts).toHaveLength(1);
  expect(json.parts[0]).toMatchObject({region:1,version:3});
  const history = json.parts[0].evidence_history;
  expect(history.map(v=>v.version)).toEqual([1,2,3]);
  const md = await exportFile('导出 Markdown','lineage.md');
  for (const [i,version] of versions.entries()) {
    const entry = history[i];
    expect(pointers(entry.images)).toEqual(pointers(version.images));
    expect(entry.items).toEqual(version.items);
    const section = md.split('### V'+version.version+'　')[1].split('\n### ')[0];
    const sources = section.split(/\r?\n/).filter(line=>line.includes('图证'))
      .map(line=>line.replace(/^- /,'').replace(/\\([\[\]])/g,'$1'));
    expect(sources).toEqual(evidenceLines(first,version));
    if (version.version===1) continue;
    const fact = entry.items!.find(item=>item.id==='F1')!;
    const hypothesis = entry.items!.find(item=>item.id==='H1')!;
    expect(fact).toMatchObject({carried_forward:true,source_version:1});
    expect(fact.evidence_sources).toEqual(pointers(first.images));
    expect(hypothesis.carried_forward).not.toBe(true);
    expect(hypothesis.evidence_sources).toEqual(pointers(version.images));
    expect(section).toContain('F1 · 沿用 V1，本轮未复核');
    expect(section).not.toContain('复核员 · F1');
    expect(section).toContain('复核员 · H1');
    expect(section).toContain(version.items.find(i=>i.id==='H1')!.evidence);
    expect(section).toContain(version.images[1].pixels.join(', '));
  }

  await page.evaluate(()=>{window.print=()=>{document.body.dataset.print='ready';};});
  await page.getByRole('button',{name:'打印 / 另存为 PDF'}).click();
  await expect(page.locator('body')).toHaveAttribute('data-print','ready');
  await page.emulateMedia({media:'print'});
  const paper = page.locator('.survey-paper');
  await expect(paper).toBeVisible();
  await expect(page.locator('#root')).toBeHidden();
  await expect(paper.locator('.survey-original')).toHaveAttribute('src',base+'/original');
  const sections = paper.locator('section > section');
  await expect(sections).toHaveCount(3);
  for (const [i, version] of versions.entries()) {
    const printed = sections.nth(i);
    await expect(printed.locator('h3')).toContainText('V'+version.version+'　'+version.mode);
    const crops = printed.locator('.survey-plates img');
    await expect(crops).toHaveCount(version.images.length);
    for (const [j, image] of version.images.entries()) {
      await expect(crops.nth(j)).toHaveAttribute('src',image.thumbnail || image.crop);
    }
    const sources = await printed.locator('p').filter({hasText:'图证'}).allTextContents();
    expect(sources).toEqual(evidenceLines(first,version));
    if (version.version===1) continue;
    await expect(printed).toContainText('F1 · 沿用 V1，本轮未复核');
    await expect(printed).not.toContainText('复核员 · F1');
    await expect(printed).toContainText('复核员 · H1');
    await expect(printed).toContainText(version.items.find(item=>item.id==='H1')!.evidence);
  }
  await expect(paper).toContainText('待核实清单');
  const footer = paper.locator('footer');
  for (const text of ['持续未知','模型判断须由人工核实','记录人','复核人']) await expect(footer).toContainText(text);
  const pdf = await page.pdf({path:info.outputPath('lineage.pdf'),preferCSSPageSize:true,printBackground:true});
  expect(pdf.length).toBeGreaterThan(10000);
  await page.emulateMedia({media:'screen'});
  await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
  await expect(paper).toHaveCount(0);
  expect(blocked).toEqual([]);
});
