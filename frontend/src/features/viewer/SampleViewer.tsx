import {useAgentAvailable, useAgentWorkspace} from '../agents/bridge';
import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, Download, Info, SlidersHorizontal } from 'lucide-react';
import { Shell } from '../../ui/Shell';
import { Fold, Modal } from '../../ui/kit';
import { routeSection } from '../../lib/router';
import { Viewer, type DetailViews } from './Viewer';
import { SONG_HOME_ORBIT, SONG_VIEWS } from './viewerState';

type VersionSpec = {
  label: string;
  file: string;
  homeOrbit?: string;
  detailViews?: DetailViews;
};

const COURTYARD_VIEWS: DetailViews = {
  front: { target: 'auto auto auto', orbit: '0deg 75deg 78%' },
  angle: { target: 'auto auto auto', orbit: '45deg 72deg 78%' },
  door: { target: '0m .85m 1.25m', orbit: '0deg 82deg 4.1m' },
  eave: { target: '0m 2.15m 0m', orbit: '35deg 65deg 5m' },
};

const VERSIONS: Record<string, VersionSpec> = {
  song: {
    label: '听雨轩 · 宋式园林书斋',
    file: 'song-hall',
    homeOrbit: SONG_HOME_ORBIT,
    detailViews: SONG_VIEWS,
  },
  refined: {
    label: '精修版 · 灰瓦屋倒角石材与枝叶',
    file: 'gray-house-refined',
    homeOrbit: '29deg 72deg 78%',
    detailViews: COURTYARD_VIEWS,
  },
  garden: {
    label: '庭院版 · 灰瓦屋石凳与花木',
    file: 'gray-house-garden',
    homeOrbit: '29deg 72deg 78%',
    detailViews: COURTYARD_VIEWS,
  },
  showcase: { label: '展示版 · 台阶与檐下层次', file: 'gray-house-showcase' },
  detail: { label: '旧版 · 灰瓦屋灯笼与菱花窗', file: 'gray-house' },
  plain: { label: '细化版 · 素面木窗', file: 'gray-house-plain' },
  original: { label: '原始版 · 体块', file: 'gray-house-original' },
};

function songQuality() {
  const value = new URLSearchParams(location.search).get('quality');
  if (value === 'blender' || value === 'ultra' || value === 'mobile') return '-' + value;
  if (value === 'standard') return '';
  return matchMedia('(max-width:640px)').matches || document.documentElement.dataset.power === 'low'
    ? '-mobile'
    : '';
}

function modelRevision() {
  const value = new URLSearchParams(location.search).get('revision') || 'song';
  return Object.hasOwn(VERSIONS, value) ? value : 'song';
}

export function SampleViewer({ active = true }: { active?: boolean }) {
  const [quality, setQuality] = useState(songQuality);
  const [revision, setRevision] = useState(modelRevision);
  const [about, setAbout] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const choices = useRef<HTMLButtonElement>(null);
  const [component, suggestComponent] = useState<'hall' | 'column' | 'dougong'>('hall');
  const current = VERSIONS[revision];
  const isSong = revision === 'song';
  const enabled = useAgentAvailable();
  useAgentWorkspace(enabled && active ? {page:'gallery', kind:'model', component:isSong ? component : 'hall'} : null);
  const summaryFile = (isSong ? 'song-hall' + quality : 'gray-house') + '-case.json';

  // A new navigation from the main menu resumes the open exhibit. Explicit links
  // and previously visited history entries always get their own URL's selection.
  useLayoutEffect(() => {
    if (!active) {setAbout(false); setAdjusting(false);}
    function sync() {
      if (routeSection() !== 'gallery') return;
      const url = new URL(location.href);
      const params = url.searchParams;
      if (!active && !history.state?.hallVisited && !params.has('revision') && !params.has('quality')) {
        if (!isSong) params.set('revision', revision);
        if (quality !== songQuality()) params.set('quality', quality.slice(1) || 'standard');
      }
      if (!history.state?.hallVisited) history.replaceState({ ...history.state, hallVisited: true }, '', url);
      setRevision(modelRevision());
      setQuality(songQuality());
    }
    if (active) sync();
    window.addEventListener('appnav', sync);
    return () => window.removeEventListener('appnav', sync);
  }, [active, quality, revision, isSong]);

  function changeSelection(key: 'revision' | 'quality', value: string) {
    const url = new URL(location.href);
    url.searchParams.set(key, key === 'quality' ? value.slice(1) || 'standard' : value);
    history.replaceState(history.state, '', url);
    if (key === 'revision') setRevision(value);
    else setQuality(value);
  }

  return (
    <Shell section="gallery">
      <main className="page showroom" hidden={!active}>
        <header className="gallery-toolbar" onKeyDown={e=>{
          if(e.key==='Escape' && adjusting){
            setAdjusting(false);
            choices.current?.focus({preventScroll:true});
          }
        }}>
          <div className="gallery-title">
            <h1>{isSong ? '听雨轩' : '灰瓦屋'}</h1>
            <span>{isSong ? '宋式歇山书斋' : current.label.split(' · ')[0]}</span>
            <button className="bare gallery-about" aria-haspopup="dialog" onClick={() => setAbout(true)}>
              <Info size={16} aria-hidden /> 模型说明
            </button>
          </div>
          <button className="bare gallery-toggle" type="button" ref={choices}
            aria-expanded={adjusting} aria-controls="gallery-versions" onClick={()=>setAdjusting(v=>!v)}>
            <SlidersHorizontal size={16} aria-hidden/>版本与精度
          </button>
          <div className="gallery-toolbar-selects" id="gallery-versions" data-open={adjusting}>
            <label className="gallery-inline-field">
              <span>示例版本</span>
              <select value={revision} onChange={(e) => changeSelection('revision', e.target.value)}>
                {Object.entries(VERSIONS).map(([id, info]) => (
                  <option key={id} value={id}>{info.label}</option>
                ))}
              </select>
            </label>
            {isSong && (
              <label className="gallery-inline-field">
                <span>模型精度</span>
                <select value={quality} onChange={(e) => changeSelection('quality', e.target.value)}>
                  <option value="-mobile">轻量</option>
                  <option value="">标准</option>
                  <option value="-ultra">高清</option>
                  <option value="-blender">Blender 精修</option>
                </select>
              </label>
            )}
            {!isSong && (
              <a className="btn small" href="/?case=retake-clear" aria-label="返回照片会勘案例（独立档案）">
                <ArrowLeft size={16} aria-hidden /> 返回照片会勘案例
              </a>
            )}
          </div>
        </header>

        <Viewer
          active={active}
          onComponentChange={suggestComponent}
          key={isSong ? 'song' : 'gray'}
          preserveCamera
          homeOrbit={current.homeOrbit}
          detailViews={current.detailViews}
          url={'/examples/' + current.file + (isSong ? quality : '') + '.glb'}
        />

        {active && about && (
          <Modal title="关于这个模型 · 来源与设计边界" onClose={() => setAbout(false)}>
            <div className="stack">
              <p>
                {isSong
                  ? '听雨轩取意于宋式木构。门后是书斋，庭前以翠竹、疏梅和漏石成景。尺寸、配色和陈设为教学设计，未作年代或结构鉴定。'
                  : '灰瓦屋是程序化构建的原创教学模型。精修版细化了石材倒角、窗台收边、陶盆曲面与分枝叶片，保留了一门两窗和庭院布置。'}
                新增陈设仅供演示，不能当作照片证据或施工方案。
              </p>
              <p>模型由本地脚本生成，未使用输入照片或已确认的修复效果图，与祈年殿的修复档案相互独立。</p>
              <Fold flat summary="模型来源与版本档案">
                <div className="stack">
                  <p>当前文件 <span className="mono">{current.file}{isSong ? quality : ''}.glb</span>。
                    {isSong ? '可切换轻量、标准、高清或 Blender 精修。' : '可在示例版本中切换六个历史版本，同机位对照。'}
                  </p>
                  <img
                    className="gallery-preview-thumb"
                    src={isSong && quality === '-blender' ? '/examples/song-hall-blender-preview.jpg' :
                      isSong ? '/examples/song-hall-preview.png' : '/examples/gray-house-preview.png'}
                    alt={isSong && quality === '-blender' ? '听雨轩 Blender 精修预览' : isSong ? '听雨轩原始设计缩略图' : '灰瓦屋原始设计缩略图'}
                    loading="lazy"
                  />
                  <a
                    className="btn small"
                    href={'/examples/' + summaryFile}
                    download={summaryFile}
                  >
                    <Download size={14} aria-hidden /> 下载模型来源、版本与文件摘要
                  </a>
                </div>
              </Fold>
              <div className="row">
                <a className="btn small" href="/">返回工作台</a>
                {isSong && <a className="btn small" href="/?case=retake-clear">返回照片会勘案例（独立档案）</a>}
              </div>
            </div>
          </Modal>
        )}
      </main>
    </Shell>
  );
}
