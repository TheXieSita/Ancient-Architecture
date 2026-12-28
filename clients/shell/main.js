import {Capacitor, CapacitorHttp} from '@capacitor/core';
import {App} from '@capacitor/app';
import {Filesystem, Directory} from '@capacitor/filesystem';
import {Share} from '@capacitor/share';
import deployment from '../deployment.json';
import {checkService, exportName, serviceAddress, serviceOrigins} from './service.js';
import './style.css';

const $ = id => document.getElementById(id);
const frame = $('desk');
const native = Capacitor.isNativePlatform();
const trusted = serviceOrigins(deployment);
let origin = '', port, saving = false, generation = 0, readyTimer;

const previous = localStorage.getItem('service-address');
$('address').value = trusted.has(previous) ? previous : trusted.values().next().value || '';
$('hint').textContent = trusted.size ? '仅可使用预先授权的 HTTPS 服务。' : '当前版本未配置可信服务，请联系部署人员。';
$('connect').disabled = !trusted.size;

function disconnect(message = '') {
  generation++;
  clearTimeout(readyTimer);
  port?.close();
  port = undefined;
  origin = '';
  frame.removeAttribute('src');
  frame.hidden = true;
  $('setup').hidden = false;
  $('connect').disabled = !trusted.size;
  $('status').textContent = message;
}

function awaitPage() {
  clearTimeout(readyTimer);
  readyTimer = setTimeout(() => disconnect('工作台没有响应，请检查网络、嵌入权限和前端版本。'), 20000);
}

$('connect').onclick = async () => {
  const attempt = ++generation;
  $('connect').disabled = true;
  $('status').textContent = '正在检查服务…';
  try {
    const url = serviceAddress($('address').value, trusted);
    const endpoint = url + '/api/client-info';
    const r = native ? await CapacitorHttp.get({url:endpoint, connectTimeout:10000, readTimeout:10000, disableRedirects:true})
      : await fetch(endpoint, {redirect:'error'}).then(async res => ({status:res.status, data:await res.json()}));
    if (attempt !== generation) return;
    checkService(r);
    origin = url;
    $('status').textContent = '正在打开工作台…';
    awaitPage();
    frame.src = url;
  } catch (e) {
    if (attempt === generation) disconnect('连接失败　' + e.message);
  }
};

$('settings').onclick = () => disconnect();
function back() { if (!frame.hidden) port?.postMessage({type:'gujian-back'}); }
$('back').onclick = back;
if (native) App.addListener('backButton', () => frame.hidden ? App.exitApp() : back());

frame.onload = () => {
  if (!trusted.has(origin)) return;
  port?.close();
  const channel = new MessageChannel();
  port = channel.port1;
  awaitPage();
  port.onmessage = ({data}) => {
    if (port !== channel.port1) return;
    if (data?.type === 'gujian-ready') {
      clearTimeout(readyTimer);
      localStorage.setItem('service-address', origin);
      frame.hidden = false;
      $('setup').hidden = true;
      $('status').textContent = '已连接';
    } else if (!frame.hidden) save(data);
  };
  frame.contentWindow.postMessage({type:'gujian-client'}, origin, [channel.port2]);
};

async function save(d) {
  if (!native || !trusted.has(origin) || saving || d?.type !== 'gujian-save'
      || typeof d.name !== 'string' || typeof d.data !== 'string' || d.data.length > 279620268) return;
  const name = exportName(d.name);
  if (!name) {
    alert('手机端不支持该文件名或格式，请在电脑下载。');
    return;
  }
  const path = 'exports/' + crypto.randomUUID() + '-' + name;
  if (!confirm('从 ' + origin + ' 保存「' + name + '」？')) return;
  saving = true;
  try {
    const file = await Filesystem.writeFile({path, data:d.data, directory:Directory.Cache, recursive:true});
    await Share.share({title:name, url:file.uri, dialogTitle:'保存或分享文件'});
  } catch { $('status').textContent = '本次分享未完成。'; }
  finally {
    await Filesystem.deleteFile({path, directory:Directory.Cache}).catch(() => { $('status').textContent = '请检查并清理应用导出缓存。'; });
    saving = false;
  }
}
