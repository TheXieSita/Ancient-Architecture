// Uses the installed frontend and two pinned public teaching photographs. No user files or network.
const path = require('node:path');
const fs = require('node:fs/promises');
const {createHash} = require('node:crypto');
const {build} = require('../frontend/node_modules/esbuild');
const {strict:assert} = require('node:assert');

const root = path.resolve(__dirname,'..');
const dir = path.join(root,'frontend/src/features/desk');
const out = path.resolve(process.argv[2] || path.join(root,'work/round3/我的复拍任务.html'));
const hash = text=>createHash('sha256').update(text).digest('base64');

async function render() {
  // Inline this fixed, locally compiled worker in the hash-checked main script.
  const compile=async name=>(await build({
    entryPoints:[path.join(dir,'offline/'+name+'.worker.ts')],minify:true,bundle:true,write:false,
    format:'iife',target:'es2022',charset:'utf8',
  })).outputFiles[0].text;
  const workers={locator:await compile('locator'),alignment:await compile('alignment'),
    crossView:await compile('crossView')};
  // The standalone document and the exported receiver both carry dependency notices.
  const credits=await Promise.all(['motion-primitives','motion','motion-dom','motion-utils','framer-motion','tslib'].map(async name=>
    name+'\n'+await fs.readFile(path.join(root,'frontend/public/licenses',name+'.txt'),'utf8')));
  const notices=credits.join('\n\n');
  assert.doesNotMatch(notices,/\*\//);
  const built = await build({
    banner:{js:'/*!\n'+notices+'\n*/'},
    entryPoints:[path.join(dir,'offline/FieldCase.tsx')],
    bundle:true, write:false, minify:true, charset:'utf8', legalComments:'inline',
    jsx:'automatic', target:'es2022', outdir:path.dirname(out),
    define:{'process.env.NODE_ENV':'"production"'},
    plugins:[{name:'field-form-styles',setup(b) {
      b.onResolve({filter:/^\.\/(locator|alignment|crossView)\.worker\?worker$/},args=>({path:args.path.split('/')[1].split('.')[0],namespace:'inlined'}));
      b.onLoad({filter:/^(locator|alignment|crossView)$/,namespace:'inlined'},args=>({
        contents:`export default function start() {
          const blob=new Blob([${JSON.stringify(workers[args.path])}],{type:'text/javascript'});
          const url=URL.createObjectURL(blob);
          try{return new Worker(url)}finally{URL.revokeObjectURL(url)}
        }`,loader:'js',
      }));
      b.onLoad({filter:/fieldSheet\.css$/},async args=>{
        assert.equal(args.path,path.join(dir,'fieldSheet.css'));
        assert.equal(args.suffix,'?inline');
        return {contents:await fs.readFile(args.path,'utf8'),loader:'text'};
      });
    }}],
  });
  const content = ext=>built.outputFiles.find(f=>f.path.endsWith(ext)).text.replace(/\r\n?/g,'\n');
  const css=content('.css'), js=content('.js');
  assert.doesNotMatch(css,/<\/style/i);
  assert.doesNotMatch(js,/<\/script/i);
  const csp = `default-src 'none'; connect-src 'none'; img-src data: blob:; worker-src blob:; style-src 'sha256-${hash(css)}'; script-src 'sha256-${hash(js)}'; base-uri 'none'; form-action 'none'`;
  const examples=await Promise.all([
    ['wide','4e365b83d59941d9dd0f70d8c4bfad986c4ea68f3f162e03daa0399292cd4e38'],
    ['near','cb0560d46e5200cf4547a55b7e807fc0a087561aca372d0edf71b821fc81f8fe'],
  ].map(async ([key,id])=>{
    const source=await fs.readFile(path.join(root,'frontend/public/examples/qinian',key+'.jpg'));
    assert.equal(createHash('sha256').update(source).digest('hex'),id);
    return '<template id="public-'+key+'">'+source.toString('base64')+'</template>';
  }));
  const html=`<!doctype html><html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<title>我的复拍任务 · 古建修缮局</title><style id="case-styles">${css}</style></head>
<body><main id="app"></main><noscript>请使用启用 JavaScript 的浏览器离线打开，才能选择照片及读取记录。</noscript>
${examples.join('')}<script id="case-program">${js}</script></body></html>`;
  await fs.mkdir(path.dirname(out),{recursive:true});
  await fs.writeFile(out,html);
  console.log('已生成',out,Buffer.byteLength(html),'bytes');
}

render().catch(error=>{console.error(error);process.exitCode=1;});
