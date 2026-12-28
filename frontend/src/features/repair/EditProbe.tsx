import {useState} from 'react';
import {Wifi} from 'lucide-react';
import {errorText, jsonRequest} from '../../lib/api';
import {REPAIR_ROOT, type Probe} from './types';

const LAYER: Record<string, string> = {dns: '域名解析', tcp: 'TCP 连接', tls: 'TLS 握手', http: 'HTTPS 接口'};

/** 连接诊断：区分域名、TCP、TLS 还是 HTTPS 接口本身。 */
export function EditProbe() {
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState('');

  async function run() {
    setBusy(true); setText('');
    try {
      const r = await jsonRequest<Probe>(REPAIR_ROOT + '/edit-service/probe');
      setText(`${LAYER[r.layer] || r.layer}${r.ip ? ' · ' + r.ip : ''} · ${r.detail.replace(/。$/, '')}（${(r.elapsed_ms / 1000).toFixed(1)} 秒）`);
    } catch (e) {setText(errorText(e));}
    finally {setBusy(false);}
  }

  return <span className="edit-probe">
    <button type="button" className="small" disabled={busy} onClick={run}><Wifi size={14} aria-hidden="true"/>{busy ? '正在测试连接…' : '测试编辑服务连接'}</button>
    {text && <small role="status">{text}</small>}
  </span>;
}
