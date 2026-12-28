import {Button} from '../../ui/Button';
import {EditProbe} from '../repair/EditProbe';
import {useEffect, useId, useState, useRef} from 'react';
import {ArrowLeft, Box, CloudSun, ImagePlus, MessagesSquare, ScanEye, ShieldCheck} from 'lucide-react';
import {errorText, jsonRequest, putJson, postJson} from '../../lib/api';
import {WEATHER_META, useAtmosphere} from '../../lib/atmosphere';
import {httpDemo, isLocalHost} from '../../lib/nav';
import {Loading, Modal, Notice, PageHead} from '../../ui/kit';
import {AtmosphereSettingsPanel} from './AtmosphereSettings';
import './settings.css';
import {guardNavigation} from '../../lib/router';

type Entry = {provider: string; model: string; configured: boolean; base_url?: string; protocol?: string};
type Config = Record<string, Entry>;

const GROUPS = [
  {name: '文字会商', icon: MessagesSquare, description: '用于照片决策与听雨书院的四角色会商。请选择支持函数工具调用的模型。'},
  {name: '视觉复核', icon: ScanEye, description: '用于照片观察、局部复核和截图复核。接口兼容不等于模型支持读图，请选择支持多图输入的模型。'},
  {name: '图片编辑', icon: ImagePlus, description: '需要支持原图和蒙版的 /images/edits 接口。仅兼容聊天的服务不能生成修复图。'},
  {name: '三维生成', icon: Box, description: '选择 Meshy 或 Tripo 国内站。Tripo 使用 v3.1 图生 3D，可提交单图或指定方向的多图；生成结果保存后在工作台查看。'},
];

const PRESETS: Record<string, string> = {
  OpenAI: 'https://api.openai.com/v1',
  Claude: 'https://api.anthropic.com/v1',
  Gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
  DeepSeek: 'https://api.deepseek.com',
  '阿里云百炼': 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  '硅基流动': 'https://api.siliconflow.cn/v1',
  OpenRouter: 'https://openrouter.ai/api/v1',
  '本机视觉': 'http://127.0.0.1:18196/v1',
};

function CatalogueCheck({group}: {group:string}) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  async function check() {
    setBusy(true);
    setResult('');
    try {
      const data = await postJson<{http:number|null;message:string}>('/api/provider-settings/probe', {group},
        {headers:{'X-Workbench-Settings':'1'},signal:AbortSignal.timeout(12000)});
      setResult((data.http ? 'HTTP ' + data.http + ' · ' : '') + data.message);
    } catch (e) {setResult(errorText(e,'未连接工作台，请检查本机服务。'));}
    finally {setBusy(false);}
  }
  return <div className="stack">
    <div className="row">
      <button type="button" onClick={check} disabled={busy}>{busy ? '正在查询模型目录…' : '模型连接体检'}</button>
      <small>只查模型目录，使用已保存的密钥。不会发送照片或测试推理。</small>
    </div>
    {result && <p role="status" className="inset">{result}</p>}
  </div>;
}

function Form({group, description, config, done, changed, active}: {active:boolean;changed:(dirty:boolean)=>void;group: string; description: string; config: Entry; done: (c: Config) => void}) {
  const presets = group === '三维生成' ? ['Meshy', 'Tripo'] : group === '图片编辑' ? ['OpenAI', '自定义兼容接口'] : [...Object.keys(PRESETS), '自定义兼容接口'];
  const choices = isLocalHost() ? presets : presets.filter(p => p !== '本机视觉' && p !== '自定义兼容接口');
  const initialProvider = choices.includes(config.provider) ? config.provider : choices[0];
  const [provider, setProvider] = useState(initialProvider);
  const [model, setModel] = useState(config.model);
  const [base, setBase] = useState(config.base_url || '');
  const [protocol, setProtocol] = useState(config.protocol || 'chat');
  const [show,setShow]=useState(false);
  const [key, setKey] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const keyId = useId();

  const is3d = group === '三维生成';
  const custom = provider === '自定义兼容接口';
  const endpoint = custom ? base : PRESETS[provider] || '';
  const needsKey = !config.configured || (is3d && provider !== config.provider) || (!is3d && endpoint.replace(/\/$/, '') !== (config.base_url || PRESETS[config.provider] || '').replace(/\/$/, ''));
  const dirty = provider !== initialProvider || model !== config.model || !!key || endpoint !== (PRESETS[initialProvider] || config.base_url || '') || protocol !== (config.protocol || 'chat');

  useEffect(()=>{changed(dirty);},[dirty, changed]);
  useEffect(()=>{if(!active)setShow(false);},[active]);
  function reset() {
    setProvider(initialProvider); setModel(config.model); setBase(config.base_url || '');
    setProtocol(config.protocol || 'chat'); setKey(''); setShow(false); setFailed(false); setMsg('已恢复上次保存值。');
  }

  async function save() {
    setBusy(true); setMsg('');
    try {
      const c = await putJson<Config>('/api/provider-settings', {
        group, provider, model: model.trim(), key: key || null, base_url: custom ? base.trim() : null, protocol,
      }, {headers: {'X-Workbench-Settings': '1'}});
      done(c);setModel(c[group].model);
      setProvider(c[group].provider); setBase(c[group].base_url || ''); setKey(''); setShow(false); setFailed(false);
      setMsg('已保存，仅对后续任务生效。');
    } catch (e) {
      setFailed(true);
      setMsg(errorText(e, '保存失败，可重试。'));
    } finally {setBusy(false);}
  }

  return <form className="settings-editor settings-form repair-form" onSubmit={e => {e.preventDefault(); void save();}}>
    <header className="stack">
      <h2>{group}</h2>
      <p className="muted">{description}</p>
    </header>

    <fieldset disabled={busy}>
      <label className="field">服务商
        <select aria-label="服务商" required value={provider} onChange={e => {
          setProvider(e.target.value); setBase(PRESETS[e.target.value] || ''); setModel(''); setKey(''); setShow(false); setMsg('');
        }}>
          {choices.map(c => <option key={c}>{c}</option>)}
        </select>
      </label>

      {!is3d && <>
        <label className="field">接口基础地址
          <input required value={endpoint} readOnly={!custom} onChange={e => setBase(e.target.value)} placeholder="https://服务域名/v1"/>
          <small>{custom ? '必填，例如 https://服务域名/v1' : isLocalHost() ? '使用其他地域或网关时，请选择自定义兼容接口。' : '使用平台预设的 HTTPS 服务。'}</small>
        </label>
        <div className="fields">
          <label className="field">模型名称
            <input required maxLength={150} pattern="[A-Za-z0-9._:\/\-]+" value={model} onChange={e => setModel(e.target.value)} placeholder="填写模型 ID"/>
            <small>必填，请使用服务商控制台中的模型 ID。</small>
          </label>
          {group !== '图片编辑' && <label className="field">接口协议
            <select value={protocol} onChange={e => setProtocol(e.target.value)}>
              <option value="chat">Chat Completions（兼容接口）</option>
              <option value="responses">Responses（需服务支持）</option>
            </select>
            <small>请选择该模型支持的协议。</small>
          </label>}
        </div>
      </>}

      {is3d && <Notice tone="plain">
        {provider === 'Tripo'
          ? 'Tripo 国内站 · openapi.tripo3d.com/v3 · v3.1-20260211。请填写创建时显示的完整 API Key，不是列表中的 tcli_ Client ID。'
          : 'Meshy · api.meshy.ai · meshy-7.1。切换厂商不会改写已提交任务。'}
      </Notice>}

      <div className="field settings-secret">
        <div className="spread">
          <label htmlFor={keyId}>新的 API 密钥</label>
          <label className="check"><input type="checkbox" checked={show} onChange={e=>setShow(e.target.checked)}/>显示本次输入的密钥</label>
        </div>
        <input id={keyId} aria-describedby={keyId+'-hint'} type={show?"text":"password"} required={needsKey}
          autoComplete="new-password" spellCheck={false} value={key} onChange={e => setKey(e.target.value)} placeholder={config.configured ? '已配置 · ••••' : '尚未配置'}/>
        <small id={keyId+'-hint'}>{needsKey ? '必填，请使用当前服务对应的密钥。' : '选填，留空保留服务端密钥。'}</small>
      </div>
      <p className="settings-security"><ShieldCheck size={18} aria-hidden="true"/>密钥仅保存在服务端。保存设置不会调用模型或发起付费任务。</p>

      <div className="row">
        <Button type="submit" tone="primary" busy={busy} state={failed?'error':msg.startsWith('已保存')&&!dirty?'success':undefined} disabled={!dirty}>{busy ? '保存中…' : '保存' + group + '设置'}</Button>
        <button type="button" onClick={reset} disabled={!dirty}>取消修改</button>
      </div>
    </fieldset>

    {(group==='文字会商' || group==='视觉复核') && isLocalHost() && !dirty && <CatalogueCheck group={group}/>}
    {group==='图片编辑' && isLocalHost() && !dirty && <div className="row"><EditProbe/><small>检查已保存的服务地址，不提交图片。</small></div>}
    {msg && <p role={failed ? 'alert' : 'status'} className={failed ? 'region-failure' : 'inset'}>{msg}</p>}
  </form>;
}

function requestedTab() {
  const value = new URLSearchParams(location.search).get('settings');
  return value === 'atmosphere' ? GROUPS.length : value === 'vision' ? 1 : 0;
}

export function ModelSettings({back}: {back: () => void}) {
  useEffect(()=>{if(history.state?.fromDesk)document.getElementById('settings-heading')?.focus({preventScroll:true});},[]);
  const remote = !isLocalHost();
  const atmo = useAtmosphere('settings');
  const [cfg, setCfg] = useState<Config | null>(null);
  const [err, setErr] = useState('');
  const [attempt, retry] = useState(0);
  const [tab, setTab] = useState(requestedTab);

  useEffect(() => {
    const c = new AbortController();
    jsonRequest<Config>('/api/provider-settings', {signal: c.signal})
      .then(setCfg)
      .catch(e => {if (!c.signal.aborted) setErr(errorText(e));});
    return () => c.abort();
  }, [attempt]);

  const isAtmoTab = tab === GROUPS.length;
  const [dirty,mark]=useState<Record<number,boolean>>({});
  const [leave,ask]=useState<(()=>void)|null>(null);
  const touched=Object.values(dirty).some(Boolean);
  const bypass=useRef(false);
  useEffect(()=>{
    const sync=()=>setTab(requestedTab());
    window.addEventListener('desksettings',sync);
    return ()=>window.removeEventListener('desksettings',sync);
  },[]);
  useEffect(()=>{
    if(!touched)return;
    const guard=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true;};
    const unguard=guardNavigation((url,proceed)=>{
      if(bypass.current||url.searchParams.has('settings'))return false;
      ask(()=>proceed);
      return true;
    });
    window.addEventListener('beforeunload',guard);
    return ()=>{unguard();window.removeEventListener('beforeunload',guard);};
  },[touched]);

  return <main className="page service-settings">

    <PageHead
      titleId="settings-heading"
      title="设置"
      aside={<button className="small" onClick={()=>back()}><ArrowLeft size={15} aria-hidden="true"/>返回会勘工作台</button>}
      lead={httpDemo ? '模型由本站提供，无需登录或填写密钥。' : remote ? '仅作用于当前浏览器访客配置。' : '按能力分组配置，仅对后续任务生效。'}
    />

    {err && <Notice tone="danger" role="alert" action={<button className="small" onClick={() => {setErr(''); retry(n => n + 1);}}>重试读取</button>}>{err}</Notice>}


    <div className="settings-layout">
      <nav className="settings-nav" aria-label="服务设置分组">
        {GROUPS.map((g, i) => <button key={g.name} disabled={!cfg} aria-pressed={tab === i} onClick={() => setTab(i)}>
          <g.icon size={19} aria-hidden="true"/>
          <span className="settings-nav-copy">
            <b>{g.name}</b>
            <small>{!cfg ? (err?'读取失败':'读取中…') : httpDemo ? (cfg[g.name].configured ? '已启用' : '暂未开放') : dirty[i]?'修改未保存':cfg[g.name].configured ? '密钥已配置' : '待配置'}</small>
          </span>
        </button>)}
        <button aria-label="界面意境" aria-pressed={isAtmoTab} onClick={() => setTab(GROUPS.length)}>
          <CloudSun size={19} aria-hidden="true"/>
          <span className="settings-nav-copy">
            <b>界面意境</b>
            <small>{atmo.scene.title} · {WEATHER_META[atmo.weather].label}</small>
          </span>
        </button>
        <button aria-pressed={tab===-1} onClick={()=>setTab(-1)}>
          <ShieldCheck size={19} aria-hidden="true"/>
          <span className="settings-nav-copy">
            <b>数据与隐私</b>
            <small>存证边界与密钥说明</small>
          </span>
        </button>
      </nav>
      <div className="preference-body">
        {cfg&&GROUPS.map((group,i)=>(tab===i||dirty[i])&&<div key={group.name} hidden={tab!==i} className="panel-flip">
          {httpDemo ? <section className="settings-editor">
            <h2>{group.name}</h2>
            <p>{cfg[group.name].configured ? '本站已启用此服务。' : '本站暂未开放此服务。'}</p>
            <p>HTTP 传输未加密。使用 AI 时，提交的内容会发送给模型服务，请只使用公开资料。</p>
            <a href="/?story=qinian">体验祈年殿案例</a>
          </section> : <Form group={group.name} active={tab===i} description={group.description} config={cfg[group.name]} done={setCfg} changed={value=>mark(d=>!!d[i]===value ? d : {...d,[i]:value})}/>}
        </div>)}
        {tab===-1 ? <section className="settings-editor">
          <h2>数据与隐私</h2><p>照片先在浏览器预览。全图观察会发送原图，最近一次成功结果保存在本标签页。确认框选会在当前服务端保存原图、裁剪与记录。</p>
          <p>{httpDemo ? '本站通过浏览器 Cookie 区分访客，HTTP 传输未加密。请勿提交私密资料或在共用设备上保留记录。' : remote?'公开站仅支持内置 HTTPS 服务。请勿上传私密影像。':'服务端密钥不会回显。更换接口地址时需要提供对应的新密钥。'}</p>
          <h3>关于古建修缮局</h3><p>数字会勘以照片证据为基础。书院与预算为教学模拟，AI 预览只用于交流与复核。</p>
          <a href="/?archive=1">查看数字档案</a>
        </section> : isAtmoTab
          ? <AtmosphereSettingsPanel/>
          : !cfg?<section className="settings-editor">{err?<p className="muted">暂未读取到服务配置，可点击上方重试，或切至「界面意境」与「数据与隐私」。</p>:<Loading>正在读取配置…</Loading>}</section>:null}
        {leave&&<Modal title="离开设置？" onClose={()=>ask(null)}>
          <div className="stack"><p>还有未保存的服务设置，离开将丢弃这些修改。</p>
          <div className="row"><button onClick={()=>ask(null)}>继续编辑</button><button className="danger" onClick={()=>{bypass.current=true;leave();}}>放弃修改并离开</button></div></div>
        </Modal>}
      </div>
    </div>
  </main>;
}
