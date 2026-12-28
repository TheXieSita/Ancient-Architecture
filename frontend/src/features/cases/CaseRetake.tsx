import {useCallback, useEffect, useState} from 'react';
import {errorText} from '../../lib/api';
import {readPhoto, type Photo} from '../../lib/photo';
import {Loading, Notice} from '../../ui/kit';
import {FollowupPanel, type Source} from '../desk/FollowupPanel';

export function CaseRetake({source, seq, name, focus, locate, done}: {
  source: Source; seq: number; name: string;
  focus?: {id: string; reason: string; mode?: string};
  locate: (s: Source[]) => void; done: () => void;
}) {
  const [retry, setRetry] = useState(0);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [error, setError] = useState('');
  const onLatest = useCallback(() => {}, []);

  useEffect(() => {
    setError(''); setPhoto(null);
    let active = true;
    let allocated: Photo | null = null;
    const controller=new AbortController();
    fetch(source.original,{signal:controller.signal})
      .then(r => {if (!r.ok) throw Error('原图读取失败'); return r.blob();})
      .then(b => readPhoto(new File([b], '原图', {type: b.type})))
      .then(p => {allocated = p; if (active) setPhoto(p); else URL.revokeObjectURL(p.url);})
      .catch(e => {if (active) setError(errorText(e));});
    return () => {controller.abort(); active = false; if (allocated) URL.revokeObjectURL(allocated.url);};
  }, [source.original, retry]);

  return <section id="retake-form" tabIndex={-1} className="case-paper case-section">
    <div className="case-section-head">
      <h2>补拍与重新复核</h2>
      <small>提交证据后才调用复核员；新判断追加保存，不覆盖修复效果和 3D</small>
    </div>
    {error && <Notice tone="danger" role="alert" action={<button className="small" onClick={() => setRetry(n => n + 1)}>重试读取原图</button>}>{error}</Notice>}
    {photo
      ? <FollowupPanel key={(focus?.mode || '') + (focus?.id || 'general')} photo={photo} seq={seq} name={name} focus={focus}
          locate={box => locate([{...source, box}])} locateSource={s => locate([s])} notify={done} onLatest={onLatest}/>
      : !error && <Loading>正在读取原图…</Loading>}
  </section>;
}
