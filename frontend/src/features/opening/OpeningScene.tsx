import { Component, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import type { TimePhase } from '../../lib/atmosphere';
import { OpeningArchitecture } from './OpeningArchitecture';
import { OpeningLandscape, OpeningSeal } from './OpeningLandscape';
import { markOpeningShown, preferences, type OpeningMode } from './preferences';
import { playOpening } from './timeline';
import { playFilm } from './projection';
import './opening.css';

type Props = { close: () => void; mode: OpeningMode; phase: TimePhase; strength: number; onPlaying?: () => void };
function Scene({ close, mode, phase, strength, onPlaying }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const [theme] = useState(() => (preferences().follow ? phase : 'day'));
  const [version] = useState<'full' | 'quick' | 'still'>(() =>
    matchMedia('(prefers-reduced-motion: reduce)').matches || strength === 0
      ? 'still'
      : mode === 'quick' || document.documentElement.dataset.power === 'low'
        ? 'quick'
        : 'full',
  );
  useLayoutEffect(() => {
    const node = root.current!;
    const active = document.activeElement;
    node.focus({ preventScroll: true });
    const dispose =
      version === 'full' ? playFilm(node, close, onPlaying) : playOpening(node, version, strength < 2, close);
    markOpeningShown(mode, version);
    return () => {
      dispose();
      if (active instanceof HTMLElement && active.isConnected && node.contains(document.activeElement))
        active.focus({ preventScroll: true });
    };
  }, [close, mode, version, strength, onPlaying]);
  return (
    <div
      className="opening"
      tabIndex={-1}
      data-phase={theme}
      data-cut={version}
      data-film={version === 'full' ? 'loading' : undefined}
      role="dialog"
      aria-modal="true"
      aria-label="初明 · 古建修缮局"
      ref={root}
    >
      {version === 'quick' ? (
        <div className="op-world" aria-hidden="true">
          <div className="op-sky" />
          <div className="op-scenery" />
          <div className="op-clearing" />
        </div>
      ) : (
        <OpeningLandscape night={theme === 'night'} />
      )}
      {version === 'full' && (
        <div className="op-screen">
          <canvas aria-hidden="true" />
        </div>
      )}
      {version === 'full' && (
        <aside className="op-caption" aria-label="建筑风貌">
          <small />
          <strong />
          <span />
        </aside>
      )}
      <div className="op-plan">
        <OpeningArchitecture />
      </div>
      <div className="op-heading">
        <div className="op-name">
          {[...'古建修缮局'].map((c) => (
            <span key={c}>{c}</span>
          ))}
        </div>
        <div className="op-stamp">
          <div className="op-stamp-face">
            <OpeningSeal />
          </div>
        </div>
      </div>
      <p className="op-verse">
        <span className="op-motto">循千年营造，见一木一瓦。</span>
      </p>
      {version === 'full' && <div className="op-loading-slot" />}
      <button className="bare op-skip" type="button">
        跳过序章
        <ArrowRight size={17} aria-hidden="true" />
      </button>
    </div>
  );
}

// 独立错误边界，渲染异常时首页仍可使用。
export class Opening extends Component<Props, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.close();
  }
  render(): ReactNode {
    return this.state.failed ? null : <Scene {...this.props} />;
  }
}
