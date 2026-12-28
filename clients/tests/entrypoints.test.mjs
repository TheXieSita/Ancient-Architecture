import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {guardNavigation} from '../electron/navigation.cjs';
import {checkService, exportName, serviceAddress, serviceOrigins} from '../shell/service.js';

test('desktop accepts single-argument Electron 45 navigation events and blocks foreign pages', () => {
  const contents = new EventEmitter();
  const origin = 'http://127.0.0.1:18765';
  guardNavigation(contents, origin);
  const blocked = (name, details, ...legacy) => {
    let cancelled = false;
    assert.ok(contents.emit(name, {...details, preventDefault() { cancelled = true; }}, ...legacy));
    return cancelled;
  };
  const url = origin + '/?case=qinian';
  for (const event of ['will-frame-navigate', 'will-navigate', 'will-redirect']) {
    assert.equal(blocked(event, {url, isMainFrame:true}), false);
    assert.equal(blocked(event, {url, isMainFrame:false}), true);
    assert.equal(blocked(event, {url:'http://127.0.0.1:18766/'}), true);
    assert.equal(blocked(event, {url:'https://elsewhere.invalid/'}, url), true);
    assert.equal(blocked(event, {url:'blob:' + origin + '/example'}), true);
    assert.equal(blocked(event, {}), true);
  }
  assert.equal(blocked('will-navigate', {}, url, false, true), false);
  assert.equal(blocked('will-redirect', {}, url, false, false), true);
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(manifest.build.files.includes('electron/navigation.cjs'));
});

test('mobile normalizes both sides and never broadens a path into an approved server', () => {
  assert.equal(serviceOrigins({productionUrl:'', trustedOrigins:[]}).size, 0);
  const invalid = ['http://demo.invalid', 'https://demo.invalid/path', 'https://demo.invalid/..',
    'https://demo.invalid/?x=1', 'https://demo.invalid/#', 'https://user@demo.invalid',
    'https://demo.invalid\\', 'https://demo.invalid//', 'bad', null];
  assert.equal(serviceOrigins({trustedOrigins:invalid}).size, 0);
  const trusted = serviceOrigins({productionUrl:'https://DEMO.invalid:443/', trustedOrigins:['https://two.invalid:9443/']});
  assert.equal(serviceAddress('https://demo.invalid', trusted), 'https://demo.invalid');
  assert.equal(serviceAddress('https://TWO.invalid:9443/', trusted), 'https://two.invalid:9443');
  for (const raw of [...invalid, 'https://elsewhere.invalid', 'https://demo.invalid:9443'])
    assert.throws(() => serviceAddress(raw, trusted), /预先授权/);
});

test('mobile requires explicit support from a matching server', () => {
  const data = {app:'gujian-workbench', client_protocol:1};
  for (const mobile_embed of [undefined, false, 'true', 1])
    assert.throws(() => checkService({status:200, data:{...data, mobile_embed}}), /未开放/);
  const ok = {...data, mobile_embed:true};
  assert.throws(() => checkService({status:403, data:ok}), /版本不匹配/);
  assert.throws(() => checkService({status:200, data:{...ok, app:'other'}}), /版本不匹配/);
  assert.doesNotThrow(() => checkService({status:200, data:ok}));
});

test('mobile accepts the case, viewer and photo exports, rejects unsafe or missing suffixes', () => {
  for (const raw of ['record.json', 'retake-clear.json', 'retake-blur.json', 'song-hall-blender-case.json',
      'gray-house-case.json', '古建外观.glb', '修复预览.png'])
    assert.equal(exportName(raw), raw);
  for (const raw of ['下载文件', 'test.json.exe', '.json', '../test.json', 'a'.repeat(96) + '.json', null])
    assert.equal(exportName(raw), '');
});
