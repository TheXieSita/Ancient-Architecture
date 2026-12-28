// Run with the frontend dependencies already installed. No server or model is needed.
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {buildSync} = require('../frontend/node_modules/esbuild');

const root = path.resolve(__dirname, '..');
const frontend = path.join(root, 'frontend');
const samples = path.join(frontend, 'public/examples/retake');
const out = path.join(root, 'work/round3/核对复拍记录.html');
const digest = (bytes, encoding = 'hex') => createHash('sha256').update(bytes).digest(encoding);
const note = '教学校注 · 初图灰块为人工添加，补图中央可见金色字形。请对照图 2 和图 4 重查模型沿用的遮挡判断。';

// Pin the public exercise. Never select an input directory, photo or service from a report.
const hashes = [
  'ae66826233ee95f5e6dd0ee2bd49f644ad8b5103e7c65c95937436b8412c4b41',
  'fffbe162eb9aae5a5f3040ad8dbbbde003c7e6c81a574fd80bcf30fa03741567',
  'cb0560d46e5200cf4547a55b7e807fc0a087561aca372d0edf71b821fc81f8fe',
  '354a5c85faef934a395853e32726198d227d0ea0f0ad18db03d70d4ed39f41d5',
];

function plate(image, index) {
  const [width, height] = [[3000, 2000], [3888, 2592]][index];
  const [left, top, right, bottom] = image.pixels;
  const box = image.box;
  assert.deepEqual(image.pixels, [Math.floor(box.left*width), Math.floor(box.top*height),
    Math.ceil(box.right*width), Math.ceil(box.bottom*height)]);
  assert.equal(image.photo_id, hashes[2*index]);
  function embed(isCrop) {
    const expected = hashes[2*index + Number(isCrop)];
    const name = expected.slice(0,20) + (isCrop ? '.png' : '.jpg');
    assert.equal(isCrop ? image.crop : image.original, '/examples/retake/' + name);
    const bytes = fs.readFileSync(path.join(samples, name));
    assert.equal(digest(bytes), expected, '示例图像与送审档案不一致 ' + name);
    if (isCrop) {
      assert.equal(bytes.readUInt32BE(16), right-left);
      assert.equal(bytes.readUInt32BE(20), bottom-top);
    }
    return 'data:image/' + (isCrop ? 'png' : 'jpeg') + ';base64,' + bytes.toString('base64');
  }
  const frame = `.view-${index} .frame{left:${100*left/width}%;top:${100*top/height}%;width:${100*(right-left)/width}%;height:${100*(bottom-top)/height}%}`;
  const label = index ? '补图' : '初图';
  const crop = `<figure>
    <img src="${embed(true)}" width="${right-left}" height="${bottom-top}" alt="${index ? '蓝底匾额可见金色字形' : '匾额区域被人工灰块完全覆盖'}">
    <figcaption><b>图 ${2*index+2}　${label}裁剪</b>　${index ? '中央可见金色字形' : '人工添加灰块'}</figcaption>
  </figure>`;
  const original = `<figure class="view-${index}">
    <div class="scene"><img src="${embed(false)}" width="${width}" height="${height}" alt="祈年殿${index ? '近景' : '远景，教学版模拟遮挡'}"><span class="frame"></span></div>
    <figcaption><b>图 ${2*index+1}　${label}全景</b>　${width} × ${height}<br>
      裁剪像素框 [${image.pixels.join(', ')}]<br>照片编号　${image.photo_id.slice(0,12)}</figcaption>
  </figure>`;
  return {frame, crop, original};
}

function example() {
  const data = JSON.parse(fs.readFileSync(path.join(samples, 'retake-clear.json'), 'utf8'));
  const [first, second] = data.follow.versions;
  assert.deepEqual([data.region, first.version, second.version], [1,1,2]);
  assert.equal(data.source.photo_id, hashes[0]);
  assert.deepEqual(first.images, [second.images[0]]);
  for (const key of ['box','pixels','original','crop']) assert.deepEqual(data.source[key], first.images[0][key]);
  const saved = data.retake_calls.flat().find(r => r.id === second.call_id && r.state === '成功');
  assert.ok(saved, '未找到清晰补图的送审档案');
  assert.deepEqual(saved.request.input.images, second.images);
  assert.deepEqual(saved.request.input.sha256, hashes);
  assert.deepEqual(second.image_sha256, hashes);
  const photos = second.images.map(plate);
  // Match frontend/tests/field-sheet.spec.ts. Keep the checklist inputs, omit call logs and model transcripts.
  const history = [first, second].map(({version, mode, images, items, questions, retake, review_notes}) =>
    ({version, mode, images, items, questions, retake, review_notes}));
  const report = {photo_id:data.source.photo_id, generated:second.created, unknowns:['结构安全'], parts:[{
    region:1, name:'祈年殿匾额', version:2, evidence_history:history, open:[note],
    images:second.images, supported:[], requests:[],
  }]};
  return {report, photos};
}

function client(report) {
  const build = buildSync({
    stdin: {loader:'jsx', resolveDir:frontend, contents:`
      import {createRoot} from 'react-dom/client';
      import {flushSync} from 'react-dom';
      import {FieldReturn} from './src/features/desk/FieldReturn';
      const root = createRoot(document.getElementById('review'));
      flushSync(() => root.render(<FieldReturn report={${JSON.stringify(report)}}/>));
      document.querySelector('#review details').open = true;
    `},
    write:false, bundle:true, minify:true, charset:'utf8', jsx:'automatic', legalComments:'inline',
    outdir:path.dirname(out), define:{'process.env.NODE_ENV':'"production"'},
  });
  const content = ext => build.outputFiles.find(f => f.path.endsWith(ext)).text.replace(/\r\n?/g,'\n');
  const script = content('.js'), css = content('.css');
  assert.doesNotMatch(script, /<\/script/i);
  assert.doesNotMatch(css, /<\/style/i);
  return {script, css};
}

const styles = `
*{box-sizing:border-box}
body{margin:0;background:#e7efed;color:#183a35;font:16px/1.65 "Microsoft YaHei",sans-serif}
main{max-width:940px;margin:auto;background:white;min-height:100vh;padding:clamp(16px,4vw,42px);overflow-wrap:anywhere}
header,.row,.title{display:flex;align-items:center;flex-wrap:wrap;gap:8px 20px}
header,.title{justify-content:space-between}
header{border-bottom:3px double #32695d;padding-bottom:10px;font-size:14px;letter-spacing:.05em}
h1,h2,p,figure{margin:0}
h1,h2{font-family:"Songti SC",SimSun,serif;line-height:1.4}
h1{font-size:clamp(27px,4vw,38px)}
h2{font-size:22px;margin:24px 0 12px}
.title{margin:16px 0 8px}
.title b,figcaption b,.note b{color:#8a3c20}
small,figcaption,footer,.hint{color:#4c655f;font-size:14px}
:is(.field-return,.field-batch){padding:14px 0;border-color:#9cb3a9}
.field-return{margin-top:18px}
:is(.field-return,.field-batch) summary,summary{font-size:18px;font-weight:600;cursor:pointer}
:is(.field-return,.field-batch) label{font-size:14px;min-width:0}
:is(.field-return,.field-batch) input{color:#4c655f;font:inherit}
input::file-selector-button,button{background:white;color:#155349;border:1px solid #155349;border-radius:5px;min-height:44px;font:600 15px/1.45 "Microsoft YaHei",sans-serif;padding:8px 15px;cursor:pointer;white-space:normal}
input::file-selector-button,:is(.field-return,.field-batch) section button{background:#155349;color:white;margin-right:10px}
button:hover,input::file-selector-button:hover{box-shadow:inset 0 0 0 2px #b28742}
:focus-visible{outline:3px solid #a95a2b;outline-offset:3px}
:is(.field-return,.field-batch) .row{margin-top:12px}
:is(.field-return,.field-batch) section{border-color:#2c6c5f;padding:14px 16px;background:#edf4f1}
:is(.field-return,.field-batch) [role=status]{margin-top:12px;font-weight:600}
:is(.field-return,.field-batch) [role=alert]{margin-top:14px;border-left:3px solid currentColor;padding-left:12px}
.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 20px}
img{display:block;width:100%;height:auto}
.crops img{background:#edf4f1;object-fit:contain;height:clamp(142px,20vw,225px)}
figcaption{margin-top:6px}
.note{margin:16px 0 8px;padding-left:14px;border-left:3px solid #a95a2b}
details[data-part]{margin:20px 0;padding:14px 0;border-block:1px solid #9cb3a9;scroll-margin:16px}
.scene{position:relative}
.frame{position:absolute;border:2px solid white;box-shadow:0 0 0 2px #a54016,inset 0 0 0 2px #a54016}
#boxes{width:20px;height:20px;accent-color:#155349;vertical-align:middle;margin:14px 8px 16px 0}
#boxes:not(:checked)~.pair .frame{display:none}
a{color:#155349;text-underline-offset:4px}
footer p+p{margin-top:6px}
@media(max-width:640px){
 .pair{grid-template-columns:1fr}
 .crops img{height:auto}
 :is(.field-return,.field-batch) section button{max-width:100%;margin-right:0}
 .title b{font-size:14px}
}
`;

function render() {
  const {report, photos} = example();
  const {script, css} = client(report);
  const style = (css + styles + photos.map(p=>p.frame).join('')).replace(/\r\n?/g,'\n');
  const policy = `default-src 'none'; img-src data:; connect-src 'none'; style-src 'sha256-${digest(style,'base64')}'; script-src 'sha256-${digest(script,'base64')}'; base-uri 'none'; form-action 'none'`;
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<title>核对复拍记录 · 祈年殿匾额</title><style>${style}</style></head>
<body><main id="case-report">
<header><b>古建修缮局</b><span>离线核对 · 教学示例</span></header>
<div class="title"><h1>祈年殿匾额</h1><b>R-01　V2</b></div>
<p>先在《现场复拍单》中选择“导出无图 JSON”，再到这里单份或批量核对。</p>
<p class="hint">本页只核对随附的祈年殿示例。其他项目请使用对应的工作台报告。</p>
<noscript>请在启用 JavaScript 的浏览器中打开此页以读取记录。</noscript>
<div id="review"></div>
<h2>送审选区对照</h2>
<div class="pair crops">${photos.map(p=>p.crop).join('')}</div>
<p class="note"><b>教学校注</b>　${note.slice('教学校注 · '.length)}</p>
<p class="hint">两张照片拍摄年份不同，不能据此推断同期状态、病因或结构安全。</p>
<details data-part="1">
  <summary>对照原图　R-01 · 祈年殿匾额</summary>
  <input type="checkbox" id="boxes" checked><label for="boxes">标出裁剪位置</label>
  <div class="pair">${photos.map(p=>p.original).join('')}</div>
  <p class="hint">像素框依次为左、上、右、下。选区按两张照片各自的坐标标注。</p>
  <a href="#review">返回核对记录</a>
</details>
<footer>
<p><b>图像来源</b>　Wikimedia Commons</p>
<p>图 1、2　Fong Chen（Charlie fong），2010 年，公有领域。远景测试版人工覆盖匾额，用于模拟遮挡。</p>
<p>图 3、4　Gary Todd，2008 年，CC0 1.0。近景采用未改动原件及其裁剪。</p>
<p>主照片 SHA-256　${report.photo_id}</p>
</footer></main><script>${script}</script></body></html>`;
  fs.mkdirSync(path.dirname(out), {recursive:true});
  fs.writeFileSync(out, html);
  console.log('已生成', out, Buffer.byteLength(html), 'bytes');
}

render();
