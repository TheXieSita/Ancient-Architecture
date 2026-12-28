import {useEffect, useState} from 'react';
import {sceneSources, type AtmosphereView} from '../lib/atmosphere';
import {useWeather} from './weather';
import '../styles/atmosphere.css';

export function AtmosphereBackdrop({atmo,paused=false}: {atmo: AtmosphereView;paused?:boolean}) {
  // 新图解码后才替换当前图，避免切页时闪白。最多保留相邻两张。
  const {objectPosition} = atmo.scene;
  const {src,srcSet,sizes:fullSize} = sceneSources(atmo);
  // The welcome artwork covers 82% of the viewport. Request the 4K file
  // only when the actual display area or an explicit quality setting needs it.
  const desk = !location.search && !window.qinianOffline;
  const sizes=fullSize && desk ? 'max(82vw, 116vh)' : fullSize;
  const [current, setCurrent] = useState({src,srcSet,sizes,objectPosition});
  const [previous, setPrevious] = useState<typeof current>();
  const canvasRef = useWeather(atmo,paused);
  useEffect(() => {
    if (current.src === src && current.srcSet === srcSet && current.sizes === sizes) return;
    let cancelled = false;
    const image = new Image();
    if (sizes) image.sizes=sizes;
    if (srcSet) image.srcset=srcSet;
    image.src = src;
    const show=()=>{
      if (cancelled) return;
      if (current.src!==src || current.srcSet!==srcSet) setPrevious(current);
      setCurrent({src,srcSet,sizes,objectPosition});
    };
    image.decode().then(show).catch(()=>{
      if (cancelled || !srcSet) return;
      image.removeAttribute('srcset');
      image.decode().then(show).catch(()=>{/* 网络中断时保留上一张 */});
    });
    return () => { cancelled = true; };
  }, [src, srcSet, sizes, objectPosition, current]);

  useEffect(()=>{
    if (!previous) return;
    const timer=setTimeout(()=>setPrevious(undefined),550);
    return ()=>clearTimeout(timer);
  },[previous]);

  return <div className="atmo-root" data-time={atmo.time} data-weather={atmo.weather} aria-hidden="true">
    <div className="atmo-paintings">
      {[previous,current].map(pic => pic && <img
        key={pic.srcSet ?? pic.src}
        sizes={pic.sizes}
        srcSet={pic.srcSet}
        src={pic.src}
        onError={e=>e.currentTarget.removeAttribute('srcset')}
        alt=""
        className={'atmo-scene' + (pic === current ? ' active' : '')}
        style={{objectPosition: pic.objectPosition}}
        fetchPriority={pic===current ? "high" : "auto"}
        decoding="async"
      />)}
    </div>

    <div className="atmo-wash"/>

    {/* 缓慢游移的淡墨山岚云雾 */}
    <div className="atmo-mist"/>

    {/* 实时天象粒子画布（烟雨、落英、飞雪、流萤） */}
    <canvas hidden={paused} ref={canvasRef} className="atmo-weather-canvas"/>
  </div>;
}
