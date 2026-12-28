import {AgentEntry} from '../agents/bridge';
import {useAssistantScene} from '../lingling/scene';
import {useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Box,
  Check,
  Clock3,
  LockKeyhole,
  Columns2,
  Eye,
  FileSearch,
  Landmark,
  Layers,
  ScanSearch,
  ZoomIn,
} from 'lucide-react';
import {errorText, jsonRequest} from '../../lib/api';
import {boxStyle} from '../../lib/photo';
import {Shell} from '../../ui/Shell';
import {Loading, Notice, Tag} from '../../ui/kit';
import {EvidenceFigure} from './qinian/EvidenceFigure';
import {modelName, useChapterRail} from './CaseTools';
import {resolveGuidedCase, STORY_STEPS, type Checkpoint, type GuidedCaseData, type ZoomTarget} from './qinian/model';
import {ZoomInspector} from './qinian/ZoomInspector';
import './cases.css';
import './qinian/qinian.css';

// 两次拍摄的机位不同。每段原话只链接自己的真实裁剪，保留原始长宽比。
function DetailLink({photo, label, onZoom}: {
  photo: {crop: string; pixels: number[]};
  label: string;
  onZoom: () => void;
}) {
  const [left, top, right, bottom] = photo.pixels;
  const width = right - left, height = bottom - top;
  return <button type="button" className="bare story-detail-link" aria-label={label} onClick={onZoom}>
    <img src={photo.crop} width={width} height={height} alt=""/>
    <span>
      <strong>{label}</strong>
      <small>R-01 · {width} × {height} px</small>
    </span>
    <ZoomIn size={18} aria-hidden="true"/>
  </button>;
}

function Choices({checkpoint, label, value, choose}: {
  checkpoint: Checkpoint;
  label: string;
  value: string;
  choose: (id: string) => void;
}) {
  return <div className="story-options" role="radiogroup" aria-label={label}>
    {checkpoint.options.map(opt => (
      <label key={opt.id} className={'story-option' + (value === opt.id ? ' picked' : '')}>
        <input type="radio" name={label} checked={value === opt.id} onChange={() => choose(opt.id)}/>
        <span>{opt.label}</span>
      </label>
    ))}
  </div>;
}

/** A standalone chapter host supplies its own verified archive and local exits. */
export type LessonHost = {
  data: GuidedCaseData;
  openArchive: () => void;
  restart: () => void;
  record: (point:'observe'|'compare', choice:string) => void;
  exercise: ReactNode;
};

export function QinianStory({lesson}: {lesson?:LessonHost} = {}) {
  const [remote, setData] = useState<GuidedCaseData | null>(null);
  const data = lesson?.data ?? remote;
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [step, setStep] = useState(0);
  const rail = useChapterRail(step);
  const stageRef = useRef<HTMLElement>(null);
  const focusStage = useRef(false);
  useEffect(() => {
    if (focusStage.current) {
      stageRef.current?.focus({preventScroll: true});
      focusStage.current = false;
    }
  }, [step]);

  const [observeChoice, setObserveChoice] = useState('');
  const [observeSubmitted, setObserveSubmitted] = useState(false);

  const [compareLayout, setCompareLayout] = useState<'side' | 'toggle'>(() =>
    typeof window !== 'undefined' && window.innerWidth < 720 ? 'toggle' : 'side',
  );
  const [activePhoto, setActivePhoto] = useState<'before' | 'after'>('after');
  const [frameMode, setFrameMode] = useState<'crop' | 'full'>('crop');
  const [aiTab, setAiTab] = useState<'both' | 'before' | 'after'>('both');
  const [errorChoice, setErrorChoice] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [zoomTarget, setZoomTarget] = useState<ZoomTarget | null>(null);
  useAssistantScene({section:'case', status: '祈年殿 · 第 ' + (step + 1) + '/5 章。' +
    (revealed ? '已揭晓' : '请先独立判断，暂不揭晓答案。'), commands: []});

  const standalone = !!lesson;
  useEffect(() => {
    if (standalone) return;
    const c = new AbortController();
    setError('');
    setData(null);
    jsonRequest<GuidedCaseData>('/examples/retake/retake-clear.json', {signal: c.signal})
      .then(res => { if (!c.signal.aborted) setData(res); })
      .catch(e => { if (!c.signal.aborted) setError(errorText(e)); });
    return () => c.abort();
  }, [retry, standalone]);

  const resolved = useMemo(() => (data ? resolveGuidedCase(data) : null), [data]);
  const hideBeforeReveal = resolved?.disclosureRule === 'before_reveal_hide_annotations';

  function goStep(next: number) {
    if (next >= 2 && !observeSubmitted) return;
    if (next >= 3 && (!revealed || !errorChoice)) return;
    focusStage.current = step !== next;
    setStep(next);
    window.scrollTo({top: 0, behavior: 'instant'});
  }

  function revealAnswers() {
    if (!observeSubmitted || !errorChoice) return;
    lesson?.record('compare', errorChoice);
    focusStage.current = true;
    setRevealed(true);
    setStep(3);
    window.scrollTo({top: 0, behavior: 'instant'});
  }

  return <Shell section="case">
    <main className="page case-desk story-page">
      <header className="case-heading">
        <div className="case-title">
          <h1>祈年殿<span className="case-subtitle">两张照片，一次 AI 误判</span></h1>
          <div className="case-context">
            {!lesson && <a href="/"><ArrowLeft size={14} aria-hidden="true"/>返回首页工作台</a>}
            <span><Clock3 size={14} aria-hidden="true"/>免密钥 · 约 {resolved?.durationMinutes ?? 3} 分钟</span>
            {!lesson && <AgentEntry register className="small case-agent" target={{page:'case', kind:'review'}}/>}
            {lesson && <span>离线教材 · 本页作答不上传</span>}
            {revealed && (lesson
              ? <button type="button" className="small" onClick={lesson.openArchive}>技术档案</button>
              : <a href="/?case=retake-clear"><FileSearch size={14} aria-hidden="true"/>完整技术档案</a>)}
          </div>
        </div>
        <nav className="story-rail chapter-rail" aria-label="三分钟体验步骤" ref={rail}>
          {STORY_STEPS.map(s => {
            const locked = (s.id >= 2 && !observeSubmitted) || (s.id >= 3 && !revealed);
            const active = step === s.id;
            const done = s.id < step || (s.id <= 1 && observeSubmitted) || (s.id <= 3 && revealed);
            const hint = s.id === 2 ? '完成上一章的初图判断后解锁' : '完成双图判断后解锁';
            return <button
              key={s.id}
              type="button"
              className="bare story-rail-btn"
              disabled={!resolved || locked}
              aria-current={active ? 'step' : undefined}
              data-done={done && !active}
              title={locked ? hint : undefined}
              onClick={() => goStep(s.id)}
            >
              <span className="story-rail-no" aria-hidden="true">
                {locked ? <LockKeyhole size={15}/> : done && !active ? <Check size={17}/> : '0' + (s.id + 1)}
              </span>
              <span>{s.short}</span>
              {locked && <span className="visually-hidden">{hint}</span>}
            </button>;
          })}
        </nav>
      </header>

      {error && <Notice tone="danger" role="alert" action={<button className="small" onClick={() => setRetry(n => n + 1)}>重试读取</button>}>{error}</Notice>}
      {!resolved && !error && <Loading>正在打开祈年殿导览案卷…</Loading>}

      {resolved && <>
        {/* 第 1 步：全景认识祈年殿 */}
        {step === 0 && <section className="story-stage story-overview story-overview-grid" ref={stageRef} tabIndex={-1} aria-labelledby="stage-overview-title">
            <div className="story-pano-col">
              <button
                type="button"
                className="bare story-pano-frame"
                onClick={() => setZoomTarget({side: 'overview', mode: 'full'})}
                aria-label="放大查看祈年殿全景与 R-01 选区"
              >
                <img src={resolved.overview.original} width={resolved.overview.width} height={resolved.overview.height} alt="北京天坛祈年殿未遮挡全景远景"/>
                <span className="story-box" style={boxStyle(resolved.overview.box)}><span>R-01 上层匾额</span></span>
              </button>
              <div className="story-pano-meta">
                <button className="quiet small" onClick={() => setZoomTarget({side: 'overview', mode: 'full'})}>
                  <ZoomIn size={16} aria-hidden="true"/>放大全景图
                </button>
                <span>{resolved.overview.width} × {resolved.overview.height} px</span>
              </div>
            </div>

            <div className="story-guide-col">
              <div className="story-stage-head">
                <h2 id="stage-overview-title">{resolved.overview.building_name}</h2>
                <p className="muted">{resolved.overview.detail_guide.title}</p>
              </div>
              <div className="story-guide-box">
                <h3>这一章要做什么</h3>
                <p>{resolved.overview.detail_guide.summary}</p>
                <DetailLink photo={resolved.overview} label="查看远景局部" onZoom={() => setZoomTarget({side: 'overview', mode: 'crop'})}/>
                <ul className="story-watch-list">
                  {resolved.overview.detail_guide.watch_points.map((pt, i) => <li key={i}>{pt}</li>)}
                </ul>
              </div>
              <details className="story-background">
                <summary>背景知识</summary>
                <p>{resolved.overview.era_and_type}</p>
                <p>{resolved.overview.intro}</p>
                <p>{resolved.neutralSummary}</p>
              </details>
              <div className="story-actions story-next" data-avoid>
                <span aria-label="第 1 章，共 5 章">1 / 5</span>
                <button className="primary" onClick={() => goStep(1)}>
                  认识好了，去看初图局部<ArrowRight size={16} aria-hidden="true"/>
                </button>
              </div>
            </div>
        </section>}

        {/* 第 2 步：只看初图局部，先自己判断 */}
        {step === 1 && <section className="story-stage story-observe-grid" ref={stageRef} tabIndex={-1} aria-labelledby="stage-observe-title">
          <div className="story-observe-photo">
            <EvidenceFigure
              slot={resolved.before}
              side="before"
              mode="full"
              title={`${resolved.before.short_label} · 整图定位`}
              actionLabel="放大整图"
              altOverride="祈年殿初图整图与 R-01 选区"
              footerLeft="红框即初图提交的 R-01 选区"
              onZoom={() => setZoomTarget({side: 'before', mode: 'full'})}
            />
          </div>
          <div className="story-quiz-card">
            <h2 id="stage-observe-title">观察初图的 R-01 选区</h2>
            <EvidenceFigure
              slot={resolved.before}
              side="before"
              mode="crop"
              title={`${resolved.before.short_label} · 局部裁剪`}
              subtitle="送入模型核查的局部画面"
              actionLabel="放大局部"
              altOverride="祈年殿初图选区裁剪"
              footerLeft={`真实裁剪尺寸 ${resolved.before.crop_size[0]} × ${resolved.before.crop_size[1]} px`}
              footerRight="点图可放大核对"
              onZoom={() => setZoomTarget({side: 'before', mode: 'crop'})}
            />
            <h3><Eye size={17} aria-hidden="true"/>{resolved.observeCheckpoint.prompt}</h3>
            {!observeSubmitted && resolved.observeCheckpoint.hint && <small>{resolved.observeCheckpoint.hint}</small>}
            <Choices checkpoint={resolved.observeCheckpoint} label="初图判断选项" value={observeChoice} choose={value => {
              setObserveChoice(value);
              if (!revealed) setObserveSubmitted(false);
            }}/>
            {observeSubmitted && (
              <Notice role="status" tone={observeChoice === resolved.observeCheckpoint.expected_option_id ? 'ok' : 'info'}>
                {observeChoice === resolved.observeCheckpoint.expected_option_id ? '判断准确。' : '再看一眼选区。'}
                灰块是人为添加的模拟遮挡，初图无法辨认字样。
                <details><summary>查看素材处理说明</summary>{resolved.overview.derived_note}</details>
              </Notice>
            )}

            <div className="story-actions">
              <button className="quiet" onClick={() => goStep(0)}><ArrowLeft size={15} aria-hidden="true"/>回看全景</button>
              {!observeSubmitted ? (
                <button className="primary" disabled={!observeChoice} onClick={() => {
                  lesson?.record('observe', observeChoice);
                  setObserveSubmitted(true);
                }}>确认我的判断</button>
              ) : (
                <button className="primary" onClick={() => goStep(2)}>进入双图对照<ArrowRight size={16} aria-hidden="true"/></button>
              )}
            </div>
          </div>
        </section>}

        {/* 第 3 步：双图对照 + 模型原话 + 指出 AI 误判 */}
        {step === 2 && observeSubmitted && <section className="story-stage story-compare-grid" ref={stageRef} tabIndex={-1} aria-labelledby="stage-compare-title">
          <div className="story-stage-head">
            <h2 id="stage-compare-title">对照两张照片与模型原话</h2>
            <div className="story-view-toolbar">
              <div className="seg" role="group" aria-label="对比方式">
                <button className="small" aria-pressed={compareLayout === 'side'} onClick={() => setCompareLayout('side')}><Columns2 size={14} aria-hidden="true"/>并排看</button>
                <button className="small" aria-pressed={compareLayout === 'toggle'} onClick={() => setCompareLayout('toggle')}><Layers size={14} aria-hidden="true"/>切换看</button>
              </div>
              <div className="seg" role="group" aria-label="画面范围">
                <button className="small" aria-pressed={frameMode === 'crop'} onClick={() => setFrameMode('crop')}>局部裁剪</button>
                <button className="small" aria-pressed={frameMode === 'full'} onClick={() => setFrameMode('full')}>整图选区</button>
              </div>
            </div>
          </div>

          <div className="story-comparison">
          {compareLayout === 'side' ? (
            <div className="story-compare-pair">
              <EvidenceFigure slot={resolved.before} side="before" mode={frameMode} onZoom={() => setZoomTarget({side: 'before', mode: frameMode})}/>
              <EvidenceFigure slot={resolved.after} side="after" mode={frameMode} onZoom={() => setZoomTarget({side: 'after', mode: frameMode})}/>
            </div>
          ) : (
            <div className="story-compare-toggle">
              <div className="story-photo-tabs" role="tablist" aria-label="切换初图与补图">
                {(['before', 'after'] as const).map(side => {
                  const selectedTab = activePhoto === side;
                  return <button
                    key={side}
                    id={`story-photo-tab-${side}`}
                    role="tab"
                    tabIndex={selectedTab ? 0 : -1}
                    aria-selected={selectedTab}
                    aria-controls="story-photo-tabpanel"
                    className={selectedTab ? 'primary small' : 'small'}
                    onClick={() => setActivePhoto(side)}
                    onKeyDown={e => {
                      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
                      e.preventDefault();
                      const next = side === 'before' ? 'after' : 'before';
                      setActivePhoto(next);
                      document.getElementById(`story-photo-tab-${next}`)?.focus();
                    }}
                  >{side === 'before' ? resolved.before.short_label : resolved.after.short_label}</button>;
                })}
              </div>
              <div id="story-photo-tabpanel" role="tabpanel" aria-labelledby={`story-photo-tab-${activePhoto}`}>
                {activePhoto === 'before'
                  ? <EvidenceFigure slot={resolved.before} side="before" mode={frameMode} onZoom={() => setZoomTarget({side: 'before', mode: frameMode})}/>
                  : <EvidenceFigure slot={resolved.after} side="after" mode={frameMode} onZoom={() => setZoomTarget({side: 'after', mode: frameMode})}/>}
              </div>
            </div>
          )}

          <div className="story-ai-quotes" aria-labelledby="ai-quotes-heading">
            <div className="story-ai-head">
              <div>
                <h3 id="ai-quotes-heading"><ScanSearch size={17} aria-hidden="true"/>模型原话</h3>
                <small title={resolved.quotes.model}>{modelName(resolved.quotes.model)} · 未改写</small>
              </div>
              <div className="seg" role="group" aria-label="筛选模型原话阶段">
                <button className="small" aria-pressed={aiTab === 'both'} onClick={() => setAiTab('both')}>全部对照</button>
                <button className="small" aria-pressed={aiTab === 'before'} onClick={() => setAiTab('before')}>只看初图原话</button>
                <button className="small" aria-pressed={aiTab === 'after'} onClick={() => setAiTab('after')}>只看补图原话</button>
              </div>
            </div>

            <div className={'story-quote-grid' + (aiTab === 'both' ? '' : ' single')}>
              {(aiTab === 'both' || aiTab === 'before') && (
                <article className="quote-card model-quote">
                  <div className="quote-card-head">
                    <Tag tone="warn">初图原话</Tag>
                    <span className="mono">结论：{resolved.quotes.v1Verdict}</span>
                  </div>

                  <div className="quote-block">
                    <small title={'调用 ' + resolved.quotes.v1ObserverCallId}>看图员初审（F1）</small>
                    <blockquote>{resolved.quotes.v1Fact}</blockquote>
                  </div>
                  <div className="quote-block">
                    <small title={'调用 ' + resolved.quotes.v1ReviewerCallId}>复核员初审依据</small>
                    <blockquote>{resolved.quotes.v1Basis}</blockquote>
                  </div>
                </article>
              )}

              {(aiTab === 'both' || aiTab === 'after') && (
                <article className="quote-card model-quote">
                  <div className="quote-card-head">
                    <Tag tone="warn">补图原话</Tag>
                    <span className="mono">状态：{resolved.quotes.v2Status} · 清晰度：{resolved.quotes.v2Clarity}</span>
                  </div>

                  <div className="quote-block">
                    <small title={'调用 ' + resolved.quotes.v2CallId}>补图后更新判断（F1）</small>
                    <blockquote>{resolved.quotes.v2Judgment}</blockquote>
                  </div>
                  <div className="quote-block">
                    <small>补图后图像依据</small>
                    <blockquote>{resolved.quotes.v2Evidence}</blockquote>
                  </div>
                  <div className="quote-block">
                    <small>模型给出的变化理由</small>
                    <blockquote>{resolved.quotes.v2Reason}</blockquote>
                  </div>
                </article>
              )}
            </div>
          </div>

          </div>
          <div className="story-quiz-card">
            <h3><Eye size={18} aria-hidden="true"/>找出 AI 误判</h3>
            <details className="story-recheck">
              <summary>复看两张裁剪与模型原话</summary>
              <div>{[resolved.before, resolved.after].map((slot, i) =>
                <button key={slot.crop} onClick={() => setZoomTarget({side: i ? 'after' : 'before', mode: 'crop'})}>
                  <img src={slot.crop} alt={i ? '补图局部' : '初图局部'}/>{i ? '补图' : '初图'}
                </button>)}</div>
              <p><b>初审</b>　{resolved.quotes.v1Fact}</p>
              <p><b>补拍后</b>　{resolved.quotes.v2Judgment}</p>
              <p><b>依据</b>　{resolved.quotes.v2Evidence}</p>
            </details>
            <p className="story-quiz-prompt">{resolved.errorCheckpoint.prompt}</p>
            <Choices checkpoint={resolved.errorCheckpoint} label="指出 AI 误判选项" value={errorChoice} choose={setErrorChoice}/>
            <div className="story-actions">
              <button className="quiet" onClick={() => goStep(1)}><ArrowLeft size={15} aria-hidden="true"/>回看初图</button>
              <button className="primary" disabled={!errorChoice} onClick={revealAnswers}>
                提交判断，揭晓人工校注
              </button>
            </div>
          </div>
        </section>}

        {/* 第 4 步：揭晓人工校注 */}
        {step === 3 && (!hideBeforeReveal || revealed) && <section className="story-stage story-reveal" ref={stageRef} tabIndex={-1} aria-labelledby="stage-reveal-title">
          <div className="story-stage-head">
            <h2 id="stage-reveal-title">核对结果 · 模型原话与人工校注</h2>
            <div className="story-actions">
              <button className="quiet" onClick={() => goStep(2)}><ArrowLeft size={15} aria-hidden="true"/>回到双图对照</button>
              <button className="primary" onClick={() => goStep(4)}>带走一条保护原则<ArrowRight size={16} aria-hidden="true"/></button>
            </div>
          </div>
          <Notice tone={errorChoice === resolved.errorCheckpoint.expected_option_id ? 'ok' : 'info'}>
            <b>{errorChoice === resolved.errorCheckpoint.expected_option_id ? '判断准确。' : '再核对一次。'}</b>
            清晰补图已能看见“祈年殿”三个字。AI 仍逐字沿用初图的灰块描述，却把结论从“证据不足”改成了“支持”。
          </Notice>

          <div className="reveal-split">
            <div className="reveal-column model-col">
              <div className="reveal-col-head">
                <div className="row">
                  <Tag tone="warn">模型原话</Tag>
                  <strong>补图复核记录</strong>
                </div>
                <small title={'调用 ' + resolved.quotes.v2CallId}>{modelName(resolved.quotes.model)}</small>
              </div>
              <div className="reveal-status-flip">
                <span>初图复核：<Tag tone="warn">{resolved.statusFlip.from}</Tag></span>
                <ArrowRight size={14} aria-hidden="true"/>
                <span>补图复核：<Tag tone="warn">{resolved.statusFlip.to}</Tag></span>
                <span className="muted">（清晰度：{resolved.statusFlip.clarity}）</span>
              </div>
              <div className="reveal-quote-item">
                <strong>补图更新判断（F1 原话）</strong>
                <blockquote className="verbatim-highlight">{resolved.quotes.v2Judgment}</blockquote>
              </div>
              <div className="reveal-quote-item">
                <strong>补图图像依据（F1 原话）</strong>
                <blockquote className="verbatim-highlight">{resolved.quotes.v2Evidence}</blockquote>
              </div>
              <div className="reveal-quote-item">
                <strong>补图变化理由（F1 原话）</strong>
                <blockquote className="verbatim-highlight">{resolved.contradictoryReasonText || resolved.quotes.v2Reason}</blockquote>
              </div>
              <div className="story-mini-pair">
                <DetailLink photo={resolved.before} label="放大核对初图选区" onZoom={() => setZoomTarget({side: 'before', mode: 'crop'})}/>
                <DetailLink photo={resolved.after} label="放大核对补图选区" onZoom={() => setZoomTarget({side: 'after', mode: 'crop'})}/>
              </div>
            </div>

            <div className="reveal-column human-col">
              <div className="reveal-col-head">
                <div className="row">
                  <Tag tone="info">人工校注</Tag>
                  <strong>双图逐项核对</strong>
                </div>
                <span className="muted">基于两张实拍与原文比对的人工核对结论</span>
              </div>

              <div className="annotation-item rubric-summary">
                <div className="spread">
                  <h4>原文逐字比对结果</h4>

                </div>
                <ul className="story-watch-list">
                  {resolved.verbatimChecks.map((chk, idx) => (
                    <li key={idx}><b>{chk.label}：</b>{chk.isExactMatch ? '补图复核与初图原话逐字完全相同' : '存在改写，请对照原文'}</li>
                  ))}
                  <li><b>变化理由核对：</b>模型称“遮挡物的边界和位置与原图一致”，与清晰补图可见的“祈年殿”匾面矛盾。</li>
                </ul>
              </div>

              <div className="annotation-list">
                {resolved.annotations.map(ann => (
                  <article key={ann.id} className="annotation-item">
                    <div className="spread">
                      <h4>{ann.title}</h4>
                      <Tag tone="info">{ann.source}</Tag>
                    </div>
                    <p>{ann.detail}</p>
                    <div className="annotation-meta">
                      <span>对应部位：{ann.claim_id}</span>
                      {ann.call_id && <details className="case-tech"><summary>关联调用</summary><code>{ann.call_id}</code></details>}
                      {ann.evidence_side === 'both' ? (
                        <span className="row">
                          <button className="quiet small" onClick={() => setZoomTarget({side: 'before', mode: 'crop'})}><ZoomIn size={13} aria-hidden="true"/>看{resolved.before.short_label}</button>
                          <button className="quiet small" onClick={() => setZoomTarget({side: 'after', mode: 'crop'})}><ZoomIn size={13} aria-hidden="true"/>看{resolved.after.short_label}</button>
                        </span>
                      ) : (
                        <button className="quiet small" onClick={() => setZoomTarget({side: ann.evidence_side === 'before' ? 'before' : 'after', mode: 'crop'})}>
                          <ZoomIn size={13} aria-hidden="true"/>看{ann.evidence_side === 'before' ? resolved.before.short_label : resolved.after.short_label}
                        </button>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            </div>
          </div>

          <div className="spread">
            {lesson
              ? <button type="button" onClick={lesson.openArchive}><FileSearch size={15} aria-hidden="true"/>查看技术档案与原始 JSON</button>
              : <a className="btn" href={resolved.related.raw_archive.href}><FileSearch size={15} aria-hidden="true"/>查看完整技术档案与原始 JSON</a>}
            <button className="primary" onClick={() => goStep(4)}>继续学习保护原则<ArrowRight size={16} aria-hidden="true"/></button>
          </div>
        </section>}

        {step === 4 && revealed && <section className="story-stage story-lesson" ref={stageRef} tabIndex={-1} aria-labelledby="stage-lesson-title">
          <div className="story-lesson-images">
            <DetailLink photo={resolved.before} label="回看初图，哪些部分看不清？" onZoom={() => setZoomTarget({side: 'before', mode: 'crop'})}/>
            <DetailLink photo={resolved.after} label="核对补图，哪些说法应当撤回？" onZoom={() => setZoomTarget({side: 'after', mode: 'crop'})}/>
          </div>
          <div className="story-guide-col">
            <h2 id="stage-lesson-title">一条判断，要能回到一处证据。</h2>
            <p>模型把复核状态从“证据不足”改为“支持”，却仍在描述初图的遮挡。两张照片中可见的内容已经改变，判断也必须重新对照。</p>
            <p>把可见现象、推测和未知分开记录。不能从画面确认的成因，留给现场勘察。</p>
            <div className="story-actions">
              <button className="quiet" onClick={() => goStep(3)}><ArrowLeft size={15} aria-hidden="true"/>回看校注</button>
              {lesson
                ? <button type="button" onClick={lesson.restart}>重新练习</button>
                : <a className="btn primary" href="/">上传我自己的照片试试<ArrowRight size={16} aria-hidden="true"/></a>}
            </div>
          </div>
        </section>}
        {lesson && step === 4 && revealed && lesson.exercise}
        {!lesson && revealed && <section className="story-stage story-related" aria-labelledby="story-related-title">
          <div className="spread">
            <h2 id="story-related-title">继续探索 · 独立示例与更多入口</h2>
            <small>以下 3D 模型与沙盘均为独立教学示例，非祈年殿照片生成。</small>
          </div>
          <div className="story-related-grid">
            <article className="story-related-card">
              <img src={resolved.related.gray_house_3d.preview} alt="原创灰瓦屋 3D 示例模型预览" loading="lazy"/>
              <div className="story-related-body">
                <div className="spread"><h3>{resolved.related.gray_house_3d.title}</h3><Tag tone="info">独立 3D 示例</Tag></div>
                <p>{resolved.related.gray_house_3d.note}</p>
                <a className="btn small" href={resolved.related.gray_house_3d.href}><Box size={14} aria-hidden="true"/>单独查看灰瓦屋 3D 模型</a>
              </div>
            </article>

            <article className="story-related-card">
              <div className="story-related-body">
                <div className="spread"><h3>{resolved.related.tingyu_scene.title}</h3><Tag tone="info">教学沙盘</Tag></div>
                <p>在无密钥教学沙盘里体验古建勘察、多角色会商与修缮分支推演。</p>
                <a className="btn small" href={resolved.related.tingyu_scene.href}><Landmark size={14} aria-hidden="true"/>进入听雨书院</a>
              </div>
            </article>

            <article className="story-related-card">
              <div className="story-related-body">
                <div className="spread"><h3>完整技术档案与旧版对照</h3><Tag>原始案卷</Tag></div>
                <p>查阅各次复核时间，比较模糊补图，或回看原版四步会勘过程。</p>
                <div className="row">
                  <a className="btn small" href="/?case=retake-clear"><BookOpen size={14} aria-hidden="true"/>技术档案</a>
                  <a className="btn small" href="/?case=retake-blur">模糊补图对照</a>
                  <a className="btn small" href="/?replay=qinian">旧版回放</a>
                </div>
              </div>
            </article>
          </div>
        </section>}
        <footer className="story-credits" data-avoid>
          <p><b>素材与信息边界：</b>照片仅用于表面可见细节核对，不能替代现场结构安全、内部腐朽或维修费用勘察。</p>
          <div className="row">
            {observeSubmitted
              ? data?.credits?.map((c, i) => <small key={i}>{lesson ? c.credit : <a href={c.source} target="_blank" rel="noreferrer">{c.credit}</a>}</small>)
              : <small>{lesson ? resolved.overview.credit : <a href={resolved.overview.source} target="_blank" rel="noreferrer">{resolved.overview.credit}</a>}</small>}
          </div>
        </footer>
      </>}

      {resolved && zoomTarget && (
        <ZoomInspector
          target={zoomTarget}
          onChangeTarget={setZoomTarget}
          overview={{
            label: '祈年殿全景母图（未遮挡）',
            original: resolved.overview.original,
            crop: resolved.overview.crop,
            box: resolved.overview.box,
            pixels: resolved.overview.pixels,
            note: resolved.overview.credit,
          }}
          before={resolved.before}
          after={resolved.after}
          allowAfter={step >= 2 || revealed}
          onClose={() => setZoomTarget(null)}
        />
      )}
    </main>
  </Shell>;
}
