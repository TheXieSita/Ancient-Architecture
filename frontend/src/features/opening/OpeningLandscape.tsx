import { memo, useId } from 'react';

// 固定的山骨和分形细皴，重播、旋转屏幕时不重排山形。
function ridge(points: number[], seed: number) {
  const height = (x: number) => {
    const u = (x / 1600) * (points.length - 1),
      i = Math.floor(u);
    const t = u - i;
    const y = points[i] + ((points[i + 1] ?? points[i]) - points[i]) * t * t * (3 - 2 * t);
    return Math.round(
      y +
        Math.sin(x * 0.019 + seed) * 25 +
        Math.sin(x * 0.057 + seed) * 9 +
        Math.sin(x * 0.16 + seed) * 4 +
        Math.sin(x * 1.7) * 2,
    );
  };
  let edge = 'M0 ' + height(0),
    brush = '';
  for (let i = 2; i <= 1600; i += 2) {
    const y = height(i);
    edge += 'L' + i + ' ' + y;
    if (i % 6 === 0) {
      const length = 9 + Math.round(32 * (1 + Math.sin(i * 0.034 + seed)) * (1 + 0.55 * Math.cos(2 * i)));
      const dx = Math.round(length * 0.25 * Math.cos(i * 0.013));
      brush += 'M' + i + ' ' + y + 'q' + dx + ' 17 ' + (dx - 7) + ' ' + length;
    }
  }
  return { edge: edge + 'V900H0Z', brush };
}
function createRidges() {
  return [
    ridge([340, 268, 288, 232, 380, 348, 421, 407, 452, 325, 389, 299, 354, 271, 320, 258, 234], 2),
    ridge([288, 376, 297, 446, 403, 493, 539, 525, 540, 555, 502, 470, 389, 308, 409, 335, 285], 8),
    ridge([425, 493, 559, 542, 657, 664, 673, 705, 642, 631, 670, 599, 561, 583, 499, 534, 417], 3),
  ];
}
let ridges: ReturnType<typeof createRidges> | undefined;

function Mountains({ index }: { index: number }) {
  const id = 'ridge' + useId().replaceAll(':', '');
  const { edge, brush } = (ridges ??= createRidges())[index];
  return (
    <svg className={'op-ridge op-range-' + index} viewBox="0 0 1600 900" preserveAspectRatio="none">
      <defs>
        <linearGradient id={id} x2="0" y2="1">
          <stop stopColor="currentColor" />
          <stop offset=".35" stopColor="currentColor" stopOpacity=".55" />
          <stop offset=".7" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={edge} fill={'url(#' + id + ')'} />
      <path d={brush} stroke="currentColor" opacity=".13" fill="none" strokeWidth="2" />
    </svg>
  );
}

function Bamboo() {
  return (
    <svg className="op-bamboo" viewBox="0 0 380 325" fill="currentColor">
      <path d="M-12 5Q78 70 214 79Q59 61-8-12M56 52Q86 116 188 159Q91 109 63 49M117 113Q117 160 144 218Q122 164 121 116M161 74Q234 63 270 34Q213 69 154 70M191 78L293 118L197 77" />
      {[
        [57, 50, -38],
        [88, 97, 34],
        [115, 116, -25],
        [135, 142, 23],
        [128, 184, 64],
        [183, 156, 8],
        [200, 77, 23],
        [261, 39, -19],
        [279, 112, 26],
        [145, 72, -31],
      ].map(([x, y, r], i) => (
        <g
          key={i}
          transform={
            'translate(' + x + ' ' + y + ') rotate(' + r + ') scale(' + (i % 3 === 0 ? 1 : 0.71) + ')'
          }
        >
          <path d="M0 0Q22 -10 73 10Q35 3 0 0M2 0Q38 9 72 53Q33 21 2 0M2 0Q16 8 20 67Q5 30 2 0M0 0Q22 -17 49 -16Q17 -4 0 0" />
        </g>
      ))}
    </svg>
  );
}

export const OpeningLandscape = memo(function OpeningLandscape({ night }: { night: boolean }) {
  return (
    <div className="op-world" aria-hidden="true">
      <div className="op-sky" />
      {night && (
        <svg className="op-stars" viewBox="0 0 1600 900" preserveAspectRatio="none">
          {Array.from({ length: 47 }, (_, i) => (
            <circle
              key={i}
              cx={(i * 113) % 1600}
              cy={(i * i * 79) % 325}
              r={i % 6 === 0 ? 1.45 : 0.85}
              opacity={0.2 + (i % 7) * 0.08}
              fill="#ffedbd"
            />
          ))}
        </svg>
      )}
      <div className="op-orb" />
      <div className="op-bloom">
        <Mountains index={0} />
        <div className="op-scenery" />
        <div className="op-drop" />
      </div>
      <Mountains index={1} />
      <div className="op-fog" />
      <Mountains index={2} />
      <div className="op-clearing" />
      {!night && (
        <svg viewBox="0 0 150 56" className="op-flight" fill="currentColor">
          <path d="M0 22Q14 20 24 30Q28 16 49 11Q33 18 25 35Q16 26 0 22M57 40Q67 37 75 43Q78 35 91 33Q80 38 76 47Q69 41 57 40M100 13Q110 10 115 16Q122 7 135 7Q123 11 115 20Q110 15 100 13" />
        </svg>
      )}
      <div className="op-frame">
        <Bamboo />
      </div>
      <div className="op-paper" />
    </div>
  );
});

export function OpeningSeal() {
  // 守古，白文竖印。四边留有小缺口，裂隙随印面一起着纸。
  return (
    <svg viewBox="0 0 42 62" aria-label="守古" role="img">
      <path
        fill="currentColor"
        d="M2 3L8 1 24 2 25 4 26 2 39 1 41 9 40 26 39 29 41 30 40 57 38 61 7 60 3 61 1 56 2 34 4 33 1 30Z"
      />
      <g stroke="#fff0d0" strokeWidth="2.35" fill="none" strokeLinecap="square" strokeLinejoin="round">
        <path strokeWidth="1.2" d="M6 26V6H19M23 6H36V43M36 46V56H6V30" />
        <path d="M21 9V12M10 17V13H32V17M10 21H32M25 17V29H19M13 25L16 28M10 37H32M21 33V42M12 43H30V52H12Z" />
        <path
          strokeWidth=".8"
          opacity=".78"
          d="M8 7l6 1m21 17l-3 2m-5 27l2 4M9 48l3-3m-2-17h1m18 9l3-3M8 31l2 2"
        />
      </g>
    </svg>
  );
}
