import {Focus, Download} from 'lucide-react';
import type {ReactNode} from 'react';
import {dateTime} from '../../lib/format';
import {saveJson} from '../../lib/native';
import {regionLabel} from '../../lib/photo';
import {Fold, Notice, Tag, verdictTone} from '../../ui/kit';

export type Claim = {id: string; kind: string; text: string; boundary_note?: string};
export type Check = {claim_id: string; verdict: string; review_note?: string; basis: string; correction: string};
export type Call = {
  id: string; role: string; model: string; status: string; start: number; end: number | null;
  request: {context: {image_sha256: string[]; observer_opinion?: {call_id: string}}};
  error: string | null; response?: unknown;
};
export type Survey = {
  id: string; state: string; error: string | null; photo_id: string; region: number; unknowns: string[];
  observer: {claims: Claim[]; limitations: string[]; call_id: string} | null;
  reviewer: {checks: Check[]; retake: string | null; call_id: string} | null;
  calls: Call[];
};

export function SurveyPanel({survey, locate, comparison}: {survey: Survey; locate: () => void; comparison?: ReactNode}) {
  const {observer, reviewer} = survey;
  const exportFile = () => saveJson(survey, '会勘-' + survey.photo_id.slice(0, 10) + '-R' + survey.region + '.json');

  return <div className="survey">
    <div className="survey-bar" aria-live="polite">
      <div className="row">
        <Tag tone={verdictTone(survey.state)}>{survey.state}</Tag>
        <small>选区 {regionLabel(survey.region)}</small>
      </div>
    </div>

    {comparison ?? <div className="survey-columns">
      <section className="survey-col">
        <div className="survey-col-head">
          <h4>看图员 · 初步观察</h4>
          <button className="small" onClick={locate}><Focus size={14} aria-hidden="true"/>初审定位</button>
        </div>
        {observer ? <>
          {['事实', '推测'].map(kind => <div className="survey-group" key={kind}>
            <h5>{kind === '事实' ? '可见事实' : '待验证的推测'}</h5>
            {observer.claims.filter(c => c.kind === kind).map(c => <p className="claim-line" key={c.id}>
              <b>{c.id}</b>{c.text}
              {c.boundary_note && <small className="boundary-note">{c.boundary_note}</small>}
            </p>)}
            {!observer.claims.some(c => c.kind === kind) && <p className="muted">未提出</p>}
          </div>)}
          {observer.limitations.length > 0 && <div className="survey-group">
            <h5>观察限制</h5>
            {observer.limitations.map((v, i) => <p className="claim-line" key={i}>{v}</p>)}
          </div>}
        </> : <p className="muted">等待有效的初审结果。</p>}
      </section>

      <section className="survey-col">
        <div className="survey-col-head">
          <h4>复核员 · 逐条复核</h4>
          <button className="small" onClick={locate}><Focus size={14} aria-hidden="true"/>复核定位</button>
        </div>
        {reviewer ? reviewer.checks.map(c => <div className="review-item" key={c.claim_id}>
          <div className="review-item-head">
            <h5>{c.claim_id} · {c.verdict}{c.claim_id.startsWith('H') && c.verdict === '支持' ? '（仍属推测）' : ''}</h5>
            <Tag tone={verdictTone(c.verdict)}>{c.verdict}</Tag>
          </div>
          {c.review_note && <p className="retake"><b>转人工核对</b>　{c.review_note}</p>}
          <p>{c.basis}</p>
          {c.correction && <p><b>修正为</b> {c.correction}</p>}
        </div>) : <p className="muted">{observer ? '初审已保存，等待复核结果。' : '初审完成后，复核员将查看同一组图片和初审意见。'}</p>}
      </section>
    </div>}

    {reviewer?.retake && <p className="retake"><strong>地面补拍</strong>　{reviewer.retake}</p>}
    <p className="survey-unknown"><strong>单张照片无法确定</strong>　{survey.unknowns.join('、')}</p>

    {survey.error && <Notice tone="danger" role="alert">
      <p>{survey.error}</p>
      <p style={{marginTop: 6}}>{observer
        ? '初审已保留，复核尚未通过。重试会从复核阶段继续。'
        : '尚未取得有效的初审结果，复核员还未开始。照片和选区已保留，可点击下方重试会勘。'} 示例回放读取已保存结果，不代表实时调用一定成功。</p>
    </Notice>}

    <Fold summary={`查看调用记录（${survey.calls.length}）`}>
      {survey.calls.map(c => <div className="call-entry" key={c.id}>
        <div className="row"><b>{c.role} · {c.status}</b><span className="mono">{c.model}</span></div>
        <small>{dateTime(c.start)} · {c.end ? ((c.end - c.start).toFixed(1) + ' 秒') : '进行中'}</small>
        <small className="mono">原图 {c.request.context.image_sha256[0].slice(0, 10)} · 局部 {c.request.context.image_sha256[1].slice(0, 10)}
          {c.request.context.observer_opinion && <> · 引用初审调用 {c.request.context.observer_opinion.call_id.slice(0, 12)}</>}</small>
        {c.error && <p className="region-failure">{c.error}</p>}
        {c.response != null && <Fold flat summary="查看模型原始返回（未通过校验的内容不能作为结论）">
          <pre>{JSON.stringify(c.response, null, 2)}</pre>
        </Fold>}
      </div>)}
      <div style={{marginTop: 12}}>
        <button className="small" onClick={exportFile}><Download size={14} aria-hidden="true"/>导出完整会勘记录</button>
      </div>
    </Fold>
  </div>;
}
