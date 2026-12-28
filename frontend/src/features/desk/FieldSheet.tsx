import {sha256} from '@noble/hashes/sha256';
import type {Report} from './SurveyReport';
import {fieldChecklist} from './fieldChecklist';
import {stamp} from './reportExport';
import {fieldRuntime} from './fieldRuntime';
import {evidenceStamp} from './fieldReceipt';
import styles from './fieldSheet.css?inline';

type Props = {report: Report; images: Map<string, string>};

export function FieldSheet({report, images}: Props) {
  return <article data-photo={report.photo_id} data-generated={report.generated}>
    <header>
      <div className="mast"><b>古建修缮局</b><span>原报告生成于 {stamp(report.generated)}</span></div>
      <div className="title"><h1>现场复拍单</h1><strong id="progress" aria-live="polite">共 {report.parts.length} 个选区</strong></div>
      <p>先按图找到同一部位，保留周围参照物，再拍局部。只在允许拍摄的位置取景。</p>
      <p className="hint">勾选只表示完成拍摄。现场记录留在副本里，不会修改原档或签认模型判断。</p>
    </header>
    <div className="toolbar">
      <button id="save">保存交接副本</button><button id="print">打印 / 另存 PDF</button>
      <button id="json">导出无图 JSON</button>
      <small>不自动保存。交接副本含裁剪图，转交前请核实授权。</small>
      <small className="save-message" id="message" role="status"></small>
    </div>
    <noscript>浏览器未启用脚本，请打印空表后手写记录。</noscript>
    {report.parts.map(part => {
      const {plates, suggested, issues} = fieldChecklist(part);
      const code = 'R-' + String(part.region).padStart(2, '0');
      return <section key={part.region} data-region={part.region} data-version={part.version} data-evidence={evidenceStamp(part)}>
        <h2><span>{code}</span> {part.name} <small>{part.version ? 'V' + part.version : '待观察'}</small></h2>
        <div className="plates">{plates.map(({ref, source}) =>
          <figure key={ref}>
            <img src={images.get(source.crop)} alt={code + ' ' + ref + ' 选区裁剪'}/>
            <figcaption><b>{ref}</b>　照片 {source.photo_id.slice(0,12)}　像素框 [{source.pixels?.join(', ') || '未归档'}]</figcaption>
          </figure>)}</div>
        {suggested && <p className="tip"><b>V{suggested.version} 拍摄建议</b>　{suggested.retake}</p>}
        <h3>对图核查 <small>以下内容仍需人工确认</small></h3>
        {issues.length ? <ul>{issues.map(({text, ref}) =>
          <li key={text}>{ref && <b>{ref}　</b>}{text}</li>)}</ul> : <p>本次未列待核事项，可按现场需要补拍。</p>}
        <div className="record">
          <div className="checks">
            {['环境定位照','局部细节照'].map((shot,i) =>
              <div key={shot} data-shot={i ? 'detail' : 'context'}>
                <label><input type="checkbox" autoComplete="off" aria-label={code + ' 已拍' + shot}/>已拍{shot}</label>
                <input type="text" maxLength={120} autoComplete="off" spellCheck={false}
                  aria-label={code + ' ' + shot + '编号'} placeholder={shot + '编号或文件名'}/>
                <span className="mirror"/>
              </div>)}
          </div>
          <small className="warning" aria-live="polite"/>
          <label>现场记录
            <textarea aria-label={code + ' 现场记录'} autoComplete="off" spellCheck={false} rows={3} maxLength={1200}
              placeholder="拍摄日期、机位与仍看不清的地方。未拍请注明原因。"/>
            <span className="mirror"/>
          </label>
        </div>
      </section>;
    })}
    <div className="save-bar">
      <button id="save-bottom" type="button">保存交接副本</button>
      <small className="save-message" aria-hidden="true"></small>
    </div>
    <footer>主档 SHA-256　{report.photo_id}<br/>图号按各版送审顺序标注。像素框为左、上、右、下，照片编号取摘要前 12 位。<br/>
      在工作台报告的「核对现场复拍记录」中读取无图 JSON。另附对应原片，回到同一选区发起补图复核。照片不能确定病因或结构安全。</footer>
  </article>;
}

export function fieldDocument(host: HTMLElement) {
  const article = host.querySelector('article');
  if (!article?.querySelector('img') || article.querySelector('img:not([src^="data:image/jpeg;base64,"])')) throw Error();
  const hash = btoa(String.fromCharCode(...sha256(new TextEncoder().encode(fieldRuntime))));
  return new Blob(['<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'sha256-${hash}'; base-uri 'none'; form-action 'none'">`,
    '<title>古建修缮局 · 现场复拍单</title><style>',styles,'</style></head><body>',
    article.outerHTML,'<script>',fieldRuntime,'</script></body></html>'], {type:'text/html;charset=utf-8'});
}

