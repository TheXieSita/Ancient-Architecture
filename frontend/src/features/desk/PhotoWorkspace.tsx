import {lazy, Suspense, useEffect, useRef, useState} from 'react';
import {PhotoDesk} from './PhotoDesk';
import {restoreDeskPath} from '../../lib/nav';
import {routeGroup, navigateTo} from '../../lib/router';

export const loadSettings=()=>import('../settings/ModelSettings').then(m=>({default:m.ModelSettings}));
const ModelSettings=lazy(loadSettings);
const settingsPage = () => new URLSearchParams(location.search).has('settings');

/** 会勘工作台与设置页共用挂载实例：进出设置不丢失已上传照片与草稿选区，极速平滑切换。 */
export function PhotoWorkspace() {
  const [open, setOpen] = useState(settingsPage);
  const openRef = useRef(open);
  const visited = useRef(!open);
  const scroll = useRef(0);

  useEffect(() => {
    let frame=0;
    function update() {
      if (routeGroup(location.search) !== 'workspace') return;
      const next = settingsPage();
      if(next&&!openRef.current)scroll.current=window.scrollY;
      if (openRef.current && !next && visited.current) restoreDeskPath();
      if (!next) visited.current = true;
      openRef.current = next;
      setOpen(next);
      cancelAnimationFrame(frame);
      frame=requestAnimationFrame(() => {
        document.getElementById(next ? 'settings-heading' : 'desk-settings')?.focus({preventScroll: true});
        window.scrollTo(0, next ? 0 : scroll.current);
      });
    }
    window.addEventListener('desksettings', update);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('desksettings', update);
    };
  }, []);

  return <div>
    {visited.current && <div hidden={open}><PhotoDesk/></div>}
    {open && <Suspense fallback={<div className="route-loading" role="status">正在打开设置…</div>}><ModelSettings back={() => {
      if (history.state?.fromDesk) history.back();
      else navigateTo('/');
    }}/></Suspense>}
  </div>;
}
