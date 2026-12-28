import {useEffect, useState} from 'react';
import {Download, Monitor, QrCode, Smartphone} from 'lucide-react';
import QRCode from 'qrcode';
import {errorText} from '../../lib/api';
import {Shell} from '../../ui/Shell';
import {WindowsDownload} from './WindowsDownload';
import {Loading, Notice, PageHead, Tag} from '../../ui/kit';
import './downloads.css';

type Release = {platform: string; ready: boolean; version: string; size: number; updated: string; url: string; signing: string; sha256: string};
type Distribution = {items: Release[]; downloadPageUrl?: string; productionUrl?: string};

function Platforms() {
  return <section className="sheet sheet-pad download-compare" aria-labelledby="platform-heading">
    <h2 id="platform-heading">网页版与客户端功能对比</h2>
    <table aria-labelledby="platform-heading">
      <thead><tr><th scope="col">使用方式</th><th scope="col">网页版</th><th scope="col">Windows 协作版</th><th scope="col">安卓客户端</th></tr></thead>
      <tbody>
        <tr><th scope="row">开始使用</th><td>用浏览器打开</td><td>安装到电脑，内置本机服务</td><td>安装到手机，连接指定服务</td></tr>
        <tr><th scope="row">照片会勘</th><td>选图，交给当前服务处理</td><td>本机管理档案，按需调用云端模型</td><td>从手机选图，通过可信服务处理</td></tr>
        <tr><th scope="row">网络条件</th><td>需要能访问工作台服务</td><td>本机可看内置案例，云端分析需联网</td><td>需连接预设的可信 HTTPS 服务</td></tr>
      </tbody>
    </table>
  </section>;
}

export function ClientDownloads() {
  const [data, setData] = useState<Distribution | null>(null);
  const [error, setError] = useState('');
  const [qr, setQr] = useState('');

  function load() {
    setError('');
    fetch('/api/client-releases')
      .then(r => {if (!r.ok) throw Error('无法读取下载清单，请检查后端版本'); return r.json();})
      .then(async d => {
        setData(d);
        if (d.downloadPageUrl) setQr(await QRCode.toDataURL(d.downloadPageUrl));
      })
      .catch(e => setError(errorText(e)));
  }
  useEffect(load, []);

  return <Shell section="downloads">
    <main className="page distribution stack-lg">
      <PageHead
        crumb={{href: '/', label: '返回首页'}}
        title="下载古建修缮局客户端"
        lead="在电脑上管理本机档案，或从手机选图会勘。云端分析需要联网。"
      />

      {error && <Notice tone="danger" role="alert" action={<button className="small" onClick={load}>重试</button>}>{error}</Notice>}
      {!data && !error && <Loading>正在检查安装文件…</Loading>}

      {data && <div className="distribution-area">
        {data.items.map((r) => <article className="sheet sheet-pad download-card" key={r.platform}>
          <div className="spread">
            <h2 className="row">
              {r.platform === 'windows' ? <Monitor size={20} aria-hidden="true"/> : <Smartphone size={20} aria-hidden="true"/>}
              {r.platform === 'windows' ? 'Windows 电脑' : '安卓手机'}
            </h2>
            <Tag tone={r.ready ? 'ok' : undefined}>{r.ready ? '可下载' : r.platform === 'android' ? '待定' : '准备中'}</Tag>
          </div>
          {r.ready ? <>
            <p className="download-version" data-version={r.version}>版本 V{r.version.replace(/^(\d+\.\d+)\.0$/, '$1')} · {(r.size / 1024 / 1024).toFixed(1)} MiB · {r.updated}</p>
            <small>{r.signing}</small>
            <p>{r.platform === 'windows'
              ? '协作版可与普通版并存，旧版档案不会自动迁移。木作建模需要另装 Blender。'
              : '安装前请核对来源和摘要。安卓仅可连接客户端预先配置的可信 HTTPS 服务。'}</p>
            <details className="download-integrity">
              <summary>高级 · 校验文件完整性</summary>
              <strong>SHA-256 校验值</strong>
              <p className="mono wrap-any">{r.sha256}</p>
            </details>
            {r.platform === 'windows' ? <WindowsDownload key={r.sha256} file={r}/> :
              <a className="btn primary" href={r.url} download><Download size={15} aria-hidden="true"/>下载安装包</a>}
          </> : <>
            <p>{r.platform === 'windows'
              ? '协作版内置本机服务，适合管理照片、选区和历史版本。木作建模需另装 Blender。'
              : '安卓安装包的发布时间待定。手机可先通过浏览器访问工作台。'}</p>
            {r.platform !== 'android' && <small className="download-pending">尚无可下载并通过校验的安装文件。</small>}
          </>}
        </article>)}

        <section className="sheet sheet-pad download-card">
          <h2 className="row"><QrCode size={20} aria-hidden="true"/>手机扫码打开下载页</h2>
          {qr ? <>
            <img className="download-qr" src={qr} alt="下载页二维码" width="168"/>
            <p className="mono wrap-any">{data.downloadPageUrl}</p>
          </> : <p>部署并核实公网下载页后，可在这里扫码打开。</p>}
          <small className="download-pending">安卓默认服务：{data.productionUrl || '尚未配置可信 HTTPS 服务，请联系部署人员。'}</small>
        </section>
      </div>}
      <Platforms/>
    </main>
  </Shell>;
}
