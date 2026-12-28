// Internal offline driver for audit_registration.py. Only two JPEGs, then one
// native source rectangle per request, cross this pipe. No answers or labels.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {createInterface} = require('node:readline');
const {chromium} = require('../frontend/node_modules/@playwright/test');
const esbuild = require('../frontend/node_modules/esbuild');
const root = path.resolve(__dirname, '..');
const offline = path.join(root, 'frontend/src/features/desk/offline');
const hash = (text, format = 'hex') => createHash('sha256').update(text).digest(format);

function pageDriver(openPhoto, validBox, pairInputs, nativeBox, locate, prepareSearch,
                    correspondence, projected, assess, calibrate, model) {
  let before, after, mapping, mappingMs;
  const open = encoded => openPhoto(new File(
    [Uint8Array.from(atob(encoded), c => c.charCodeAt(0))], 'image.jpg', {type:'image/jpeg'}));
  const census = photo => ({sha256:photo.photo_id, size:[photo.width, photo.height]});
  globalThis.loadPair = async ({source, target}) => {
    before = await open(source);
    after = await open(target);
    return [census(before), census(after)];
  };
  const normal = (box, image) => box.map((v, i) => v / (i % 2 ? image.height : image.width));
  function measure(fn, limit, overhead = 0) {
    const start = performance.now();
    try {
      const reply = fn();
      if (performance.now() - start + overhead > limit) return {error:'timeout'};
      if (reply.box !== null && !validBox(reply.box, after)) reply.error = 'invalid-box';
      return reply;
    } catch {
      return {error:'exception'};
    }
  }
  globalThis.check = pixels => {
    if (!validBox(pixels, before)) throw Error('invalid source');
    const input = pairInputs(before.bitmap, after.bitmap, pixels);
    const {relative, local, search} = input;
    if (!mapping) {
      const start = performance.now();
      mapping = correspondence(input.before, input.after);
      mappingMs = performance.now() - start;
    }
    // Call the production decision first, independently of the three diagnostics.
    const final = measure(() => {
      const reply = calibrate(mapping, relative, local, search, model);
      if (reply.box && (!reply.anchors?.length || !reply.support)) return {error:'invalid-reply'};
      return {box:reply.box ? nativeBox(reply.box, after) : null,
        reason:reply.reason, support:reply.support ?? 0};
    }, 25000, mappingMs);
    const single = measure(() => {
      const {options, reason} = locate(prepareSearch(local), prepareSearch(search), model);
      // Same margin rule as FindArea.compute. The single-region control uses
      // pairInputs' crop, with no receiver-side JPEG encoding or re-decoding.
      const shown = reason === 'ambiguous' && options.length < 2 ? [] : options;
      return {box:shown.length ? nativeBox(normal(shown[0].box, search), after) : null,
        reason, count:shown.length};
    }, 12000);
    const {a, b, pairs} = mapping;
    const src = relative.map((v, i) => v * (i % 2 ? a.height : a.width));
    const stage = fn => measure(() => {
      const fit = fn(pairs, a, b, src);
      // Preserve even off-screen projections. Do not clip them into the frame.
      return {box:fit ? nativeBox(normal(fit.box, b), after) : null, support:fit?.support ?? 0};
    }, 25000, mappingMs);
    return {single, projected:stage(projected), assess:stage(assess), final};
  };
}

async function bundle() {
  const result = await esbuild.build({
    bundle:true, minify:true, write:false, format:'iife', target:'es2022',
    jsx:'automatic', charset:'utf8', outdir:path.join(root, 'work/round3/alignment-qa'),
    define:{'process.env.NODE_ENV':'"production"'},
    stdin:{resolveDir:offline, contents:`
      import {openPhoto, validBox} from './caseFiles';
      import {pairInputs, nativeBox} from './alignment';
      import {locate, prepareSearch} from './locator.js';
      import {correspondence, projected, assess, calibrate} from './featureAlignment.js';
      import model from './locatorModel.json';
      (${pageDriver})(openPhoto, validBox, pairInputs, nativeBox, locate, prepareSearch,
        correspondence, projected, assess, calibrate, model);
    `},
    plugins:[{name:'offline-only', setup(build) {
      // No UI workers are instantiated in this harness. Import their exact
      // computation functions instead, to share correspondence within one pair.
      build.onResolve({filter:/^\.\/(locator|alignment)\.worker\?worker$/},
        () => ({path:'unused', namespace:'unused'}));
      build.onLoad({filter:/.*/, namespace:'unused'},
        () => ({contents:'export default function unused(){throw Error("unexpected worker")}' }));
      build.onLoad({filter:/fieldSheet\.css$/}, args => {
        assert.equal(args.path, path.join(root, 'frontend/src/features/desk/fieldSheet.css'));
        assert.equal(args.suffix, '?inline');
        return {contents:fs.readFileSync(args.path, 'utf8'), loader:'text'};
      });
    }}],
  });
  const js = result.outputFiles.find(f => f.path.endsWith('.js')).text.replace(/\r\n?/g, '\n');
  assert.doesNotMatch(js, /<\/script/i);
  const html = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy"
    content="default-src 'none'; connect-src 'none'; img-src blob: data:; base-uri 'none';
      form-action 'none'; script-src 'sha256-${hash(js, 'base64')}'"><script>${js}</script>`;
  return {html, sha256:hash(js)};
}

const output = value => process.stdout.write(JSON.stringify(value) + '\n');
async function main() {
  const {html, sha256} = await bundle();
  const browser = await chromium.launch({channel:'msedge', headless:true,
    args:['--disable-background-networking', '--disable-component-update', '--disable-sync']});
  try {
    const context = await browser.newContext({offline:true, acceptDownloads:false,
      serviceWorkers:'block', locale:'zh-CN'});
    let network = false, page, error;
    await context.route(/^https?:/i, route => {network = true; return route.abort();});
    const lines = createInterface({input:process.stdin, crlfDelay:Infinity});
    output({edge:browser.version(), node:process.versions.node, bundle:sha256, esbuild:esbuild.version,
      playwright:require('../frontend/node_modules/@playwright/test/package.json').version});
    for await (const line of lines) {
      const request = JSON.parse(line);
      if (!Array.isArray(request)) {
        assert.deepEqual(Object.keys(request).sort(), ['source', 'target']);
        await page?.close();
        page = await context.newPage();
        error = null;
        page.on('pageerror', () => {error = 'page-error';});
        await page.setContent(html);
        try {
          output(await page.evaluate(input => globalThis.loadPair(input), request));
        } catch {
          error = 'decode-error';
          output({error});
        }
      } else {
        assert.ok(request.length === 4 && request.every(Number.isSafeInteger));
        let result, timer;
        if (!error) {
          try {
            result = await Promise.race([
              page.evaluate(box => globalThis.check(box), request),
              new Promise((_, reject) => {timer = setTimeout(reject, 75000);}),
            ]);
          } catch (e) {
            error = e ? 'page-error' : 'timeout';
          } finally {clearTimeout(timer);}
        }
        output(error ? {error} : result);
      }
      assert.ok(!network);
    }
    await context.close();
    assert.ok(!network);
  } finally {await browser.close();}
}
// Keep all payloads, including decoder and browser diagnostic text, off disk.
main().catch(() => {console.error('Offline Edge driver failed.'); process.exitCode = 1;});
