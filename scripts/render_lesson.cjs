// Build the existing story against a fixed public teaching archive. No user files or service.
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {readFile,writeFile,mkdir,realpath} = require('node:fs/promises');
const {resolve,dirname,join} = require('node:path');
const {pathToFileURL} = require('node:url');

const root = resolve(__dirname,'..');
const front = join(root,'frontend');
const publicRoot = join(front,'public','examples');
const digest = (value,format='hex')=>createHash('sha256').update(value).digest(format);
const inputs = {
  'qinian/wide.jpg':'4e365b83d59941d9dd0f70d8c4bfad986c4ea68f3f162e03daa0399292cd4e38',
  'qinian/wide-crop.png':'91fdcc074a79eca2fb531c5e53bf3759063a36d585ba96e78024d97ec53a955c',
  'retake/ae66826233ee95f5e6dd.jpg':'ae66826233ee95f5e6dd0ee2bd49f644ad8b5103e7c65c95937436b8412c4b41',
  'retake/fffbe162eb9aae5a5f30.png':'fffbe162eb9aae5a5f3040ad8dbbbde003c7e6c81a574fd80bcf30fa03741567',
  'retake/cb0560d46e5200cf4547.jpg':'cb0560d46e5200cf4547a55b7e807fc0a087561aca372d0edf71b821fc81f8fe',
  'retake/354a5c85faef934a3958.png':'354a5c85faef934a395853e32726198d227d0ea0f0ad18db03d70d4ed39f41d5',
  'retake/4062aa0ea120b88430c3.jpg':'4062aa0ea120b88430c3661f616bc9d38b6cac35575643ec989b759e6d7c3058',
  'retake/e8b375d4a34c815a7fb4.png':'e8b375d4a34c815a7fb497af6c0c3c7aa0383d6de56d078e21c7d0183ebc461e',
  'retake/retake-clear.json':'4ab911660db20003b98bc1b56fe1a0afd54d0a9186115661ba69c0c0e1c1294b',
  'retake/retake-blur.json':'8f0e5598e25e110b6a38b1a5db14d13fadbcd7f9d8a936244a2c73926d414b6f',
};

async function material() {
  const data={};
  for (const [key,expected] of Object.entries(inputs)) {
    const file=resolve(publicRoot,key);
    assert.equal(await realpath(file),file,'公开素材路径已改变');
    const bytes=await readFile(file);
    // Accept checkout line endings, but embed the bytes as read.
    const normalized=key.endsWith('.json')?bytes.toString('utf8').replaceAll('\r\n','\n'):bytes;
    assert.equal(digest(normalized),expected,'核对公开素材与引用 '+key);
    data['/examples/'+key]=bytes.toString('base64');
  }
  // Keep the original bytes, including both failed requests, for exact readback.
  return JSON.stringify(data).replaceAll('<','\\u003c').replaceAll('>','\\u003e').replaceAll('&','\\u0026');
}

async function compile(payload) {
  const {build}=await import(pathToFileURL(join(front,'node_modules/vite/dist/node/index.js')).href);
  const {output}=await build({
    root:front,configFile:false,envFile:false,publicDir:false,logLevel:'error',
    define:{__LESSON_DIGEST__:JSON.stringify(digest(payload))},
    esbuild:{jsx:'automatic'},
    // Rollup drops the unused React.lazy closure. Exclude its dependency graph
    // before Vite's asset plugin tries to emit unrelated 3D assets.
    build:{write:false,modulePreload:false,cssCodeSplit:false,
      rollupOptions:{input:join(front,'src/features/cases/offline-lesson.tsx'),
        external:(id,from)=>['./WorkbenchPanel','./AgentCenter'].includes(id)&&
          !!from?.replaceAll('\\','/').endsWith('/features/agents/bridge.tsx'),
        treeshake:{manualPureFunctions:['lazy']},
        output:{format:'iife',inlineDynamicImports:true}}}
  });
  const scripts=output.filter(f=>f.type==='chunk');
  const styles=output.filter(f=>f.type==='asset'&&f.fileName.endsWith('.css'));
  assert.equal(scripts.length,1);assert.equal(styles.length,1);
  assert.equal(output.length,2,output.map(f=>f.fileName).join(' '));
  const chunk=scripts[0];
  assert.equal(chunk.dynamicImports.length+chunk.imports.length+chunk.referencedFiles.length,0);
  assert.ok(Object.keys(chunk.modules).some(m=>m.endsWith('/QinianStory.tsx')));
  assert.ok(!Object.keys(chunk.modules).some(m=>/\/(WorkbenchPanel|FollowupPanel|Viewer)\.tsx$/.test(m)));
  const js=chunk.code.replace(/\r\n?/g,'\n');
  const css=String(styles[0].source).replace(/\r\n?/g,'\n');
  assert.doesNotMatch(js,/<\/script/i);
  assert.doesNotMatch(css,/<\/style|url\s*\(|@import/i);
  return {js,css};
}

async function render(out) {
  const payload=await material();
  const {js,css}=await compile(payload);
  const notices=[await readFile(join(root,'docs/third-party-notices.md'),'utf8'),
    await readFile(join(front,'node_modules/@noble/hashes/LICENSE'),'utf8')].join('\n\n').replaceAll('--','—');
  // Edge's native image-only tab inherits the blob creator's policy and uses style
  // attributes to size the image. Keep both the app script and stylesheet hash-bound.
  const csp="default-src 'none'; base-uri 'none'; connect-src 'none'; form-action 'none'; img-src blob:; style-src-attr 'unsafe-inline'; "+
    "style-src 'sha256-"+digest(css,'base64')+"'; script-src 'sha256-"+digest(js,'base64')+"'";
  const html=['<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    '<meta http-equiv="Content-Security-Policy" content="'+csp+'">',
    '<title>祈年殿找错课 · 古建修缮局</title><style>'+css+'</style></head><body>',
    '<div id="root">正在核对离线教材。若未能打开，请使用启用脚本的浏览器并确认文件完整。</div>',
    '<script id="lesson-files" type="application/json">'+payload+'</script>',
    '<script>'+js+'</script></body></html>',
    '<!--\n'+notices+'\n-->',''].join('\n');
  await mkdir(dirname(out),{recursive:true});
  try { await writeFile(out,html,{flag:'wx'}); }
  catch(e) {
    if(e.code!=='EEXIST')throw e;
    if(digest(await readFile(out))!==digest(html))throw Error('目标已存在，请指定新的 HTML 路径。');
  }
  console.log(out,Buffer.byteLength(html),'bytes',digest(html));
}
if(require.main===module){
  assert.ok(process.argv.length<=3,'用法 node scripts/render_lesson.cjs [全新输出文件.html]');
  const out=resolve(process.argv[2]||join(root,'work/round3/祈年殿找错课.html'));
  assert.match(out,/\.html$/i);
  render(out).catch(err=>{console.error(err);process.exitCode=1;});
}
module.exports={inputs};
