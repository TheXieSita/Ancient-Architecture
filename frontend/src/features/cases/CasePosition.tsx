import {useEffect, useState} from 'react';
import {X} from 'lucide-react';
import {tooSmall, type Box} from '../../lib/photo';
import {ErrorLine, Loading} from '../../ui/kit';
import type {Verdict} from '../../ui/PositionDecision';
import {useDialogMotion} from '../../ui/useDialogMotion';
import type {Version} from '../desk/FollowupPanel';
import {RetakeEditor} from '../desk/RetakeWorkspace';
import {loadCaseFrame, type Frame} from './caseFrame';
import {CaseQuality} from './CaseQuality';
import './casePosition.css';

export function CasePosition({version, previous, controlled, close}: {version: Version; previous?: Version; controlled: boolean; close: () => void}) {
  const {dialogProps, dismiss} = useDialogMotion(close);
  const [pair, setPair] = useState<[Frame, Frame] | null>();
  const [retry, setRetry] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const [match, decide] = useState<Verdict | ''>('');
  const kind = !controlled ? '原案例' : version.version === 2 ? '清晰补图' : '模糊补图';
  const title = '核对位置 · ' + kind + ' V' + version.version;

  useEffect(() => {
    const controller = new AbortController();
    const {signal} = controller;
    const urls: string[] = [];
    const dispose = () => {
      controller.abort();
      urls.splice(0).forEach(url => URL.revokeObjectURL(url));
    };
    const [before, after] = version.images;
    void Promise.all([loadCaseFrame(before, 'wide', controlled, signal, urls),
      loadCaseFrame(after, 'near', controlled, signal, urls)]).then(frames => {
      if (signal.aborted) return;
      setBox(frames[1].box);
      setPair(frames);
    }, () => {
      if (!signal.aborted) {dispose(); setPair(null);}
    });
    return dispose;
  }, [version, controlled, retry]);

  const change = (next: Box | null) => {setBox(next); decide('');};
  return <dialog {...dialogProps} className="retake-stage case-position" aria-label={title}
    onCancel={event => {
      // React also forwards Escape from the nested crop viewer.
      if (event.target === event.currentTarget) dialogProps.onCancel(event);
    }}>
    <div className="retake-top">
      <strong>{title}</strong>
      {pair && <button type="button" className="small" disabled={box === pair[1].box}
        onClick={() => change(pair[1].box)}>还原选框</button>}
      <button type="button" className="small" aria-label="关闭位置核对" onClick={dismiss}>
        <X size={18} aria-hidden="true"/>
      </button>
    </div>
    <p className="case-position-note">{controlled && '初图用灰块模拟遮挡。'}两图年份和机位不同。本机试选，关闭即清除。</p>
    {pair ? <RetakeEditor photo={pair[0].photo} first={pair[0].box} second={pair[1].photo}
      archivedBox={pair[1].box} name={version.name} version={version.version} busy={false}
      value={box} change={change} match={match} decide={decide}
      review={box&&!tooSmall(box,pair[1].photo)&&
        <CaseQuality key={[version.version,box.left,box.top,box.right,box.bottom,match,box===pair[1].box].join('/')}
          current={{...pair[1],box}} version={version.version} controlled={controlled}
          original={!controlled&&match==='同一处'?pair[0]:undefined}
          earlier={box===pair[1].box?previous?.images[1]:undefined}/>}/>
      : pair === null
        ? <ErrorLine message="无法核对本版照片和选区，请检查案例文件后重试。"
            retry={() => {setPair(undefined); setRetry(n => n + 1);}}/>
        : <Loading>正在读取两张案例照片…</Loading>}
  </dialog>;
}
