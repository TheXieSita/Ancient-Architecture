import { memo, useId } from 'react';

const copies = (n: number, fn: (i: number) => React.ReactNode) => Array.from({ length: n }, (_, i) => fn(i));
const steps = (n: number, fn: (i: number) => string) => Array.from({ length: n }, (_, i) => fn(i)).join('');
const pair = [-1, 1];

// 听雨轩的正投影意绘。中心为 x=0，左右翼角共用一套笔法。
// 描线与设色分开，pathLength 将长短不同的笔画归一。
export const OpeningArchitecture = memo(function OpeningArchitecture() {
  const id = 'elevation' + useId().replaceAll(':', '');
  const paint = (s: string) => 'url(#' + id + s + ')';
  const roof =
    'M-205 47 Q-218 92 -262 129 Q-309 165 -380 151 Q-321 199 0 200 Q321 199 380 151 Q309 165 262 129 Q218 92 205 47Z';
  const eaves = 'M-380 151 Q-321 199 0 200 Q321 199 380 151 L345 184 Q280 218 0 216 Q-280 218 -345 184Z';
  const pillar = 'M-8 231L-10 355 Q0 359 10 355 L8 231Z';
  const stone = 'M-306 370H306L326 383V389H305V409H322L330 418H-330L-322 409H-305V389H-326V383Z';
  const stairs = 'M-90 370H90L128 431H-128Z';
  const pillars = [-260, -102, 102, 260];
  const bracket =
    'M-7 0H7V-7Q18 -7 20 -14H24V-19H13V-16H5V-21H-5V-16H-13V-19H-24V-14H-20Q-18 -7 -7 -7ZM-11 -6H11M-5 -15V-9H5V-15M-17 -13H17';
  const ridge = 'M-214 51Q0 46 214 51M-207 43Q0 38 207 43M-205 47Q0 42 205 47';
  const finial =
    'M193 43Q206 41 201 28Q208 34 210 30Q211 22 223 17Q218 28 222 32Q224 40 217 45L220 51H203M206 40Q214 39 216 31M206 50Q220 76 227 78L224 69L236 82';
  const grids =
    steps(12, (i) => 'M' + (-66 + i * 12) + ' 270v61') + steps(5, (i) => 'M-72 ' + (274 + i * 12) + 'h144');
  const tiles = steps(87, (i) => {
    const t = (i - 43) / 44,
      r = Math.abs(t);
    return (
      'M' +
      (t * 201).toFixed(1) +
      ' 51Q' +
      (t * 222).toFixed(1) +
      ' 118 ' +
      (t * 264).toFixed(1) +
      ' 139T' +
      (t * 367).toFixed(1) +
      ' ' +
      (198 - 35 * r ** 4).toFixed(1)
    );
  });
  return (
    <svg
      className="song-elevation"
      viewBox="-420 0 840 452"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.55"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id={id + 'shade'}>
          <stop stopColor="#102120" stopOpacity=".55" />
          <stop offset="1" stopColor="#102120" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={id + 'glow'}>
          <stop stopColor="#ffcd68" stopOpacity=".88" />
          <stop offset="1" stopColor="#e68933" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={id + 'roof'} x2="0" y2="1">
          <stop stopColor="var(--tile-top)" />
          <stop offset=".62" stopColor="var(--tile-mid)" />
          <stop offset="1" stopColor="var(--tile-bottom)" />
        </linearGradient>
        <linearGradient id={id + 'wood'}>
          <stop stopColor="#502822" />
          <stop offset=".36" stopColor="#ba5c40" />
          <stop offset="1" stopColor="#672f25" />
        </linearGradient>
        <linearGradient id={id + 'stone'} x2="0" y2="1">
          <stop stopColor="var(--terrace)" />
          <stop offset="1" stopColor="var(--plinth)" />
        </linearGradient>
        <pattern id={id + 'frieze'} width="36" height="12" patternUnits="userSpaceOnUse">
          <path d="M0 0h36v12H0z" fill="#234845" />
          <path
            d="M0 5h6l6-4h12l6 4h6M0 7h6l6 4h12l6-4h6M10 6l8-4 8 4-8 4z"
            stroke="#d6b777"
            strokeWidth=".95"
          />
        </pattern>
        <clipPath id={id + 'cut'}>
          <path d={roof} />
        </clipPath>
      </defs>
      <g className="op-guides" stroke="var(--rule)" strokeWidth="1">
        <path pathLength="1" data-stroke="1130" d="M0 215V4M0 215V448" strokeWidth="1.6" />
        <path pathLength="1" data-stroke="1240" d="M-414 151H414M-410 371H410M-296 42H296" />
        <path
          strokeDasharray="4 7"
          d="M-260 8V434M260 8V434M-102 125V420M102 125V420M-382 121V389M382 121V389M-388 216H388"
        />
        {pair.map((s) => (
          <path
            key={s}
            transform={'scale(' + s + ' 1)'}
            d="M373 143l16 16M373 363l16 16M252 34l16 16M238 42h44M260 23v38M0 215L260 42"
          />
        ))}
        <circle cy="215" r="196" strokeDasharray="1 6" />
      </g>
      <g data-wash="2200" stroke="none">
        <ellipse cy="422" rx="381" ry="20" fill={paint('shade')} />
        <path d={stone} fill={paint('stone')} />
        <path d={stairs} fill="var(--terrace)" />
        <path d="M-267 211H267V368H-267Z" fill="var(--joinery)" />
        {[-175, 0, 175].map((x, i) => (
          <g key={i} transform={'translate(' + x + ' 0)'}>
            <path d="M-72 268H72V332H-72Z" fill="var(--window)" data-lamp={2420 + 145 * i} />
          </g>
        ))}
        {pillars.map((x) => (
          <path key={x} transform={'translate(' + x + ' 0)'} d={pillar} fill={paint('wood')} />
        ))}
        <path d="M-285 232H285V249H-285Z" fill={paint('frieze')} />
        <path d={eaves} fill="#163635" />
        <path d={roof} fill={paint('roof')} />
      </g>
      <g strokeWidth="1.35">
        <path data-stroke="1320" pathLength="1" d={stone + 'M-326 383H326M-326 389H326M-305 409H305'} />
        <path
          data-stroke="1430"
          pathLength="1"
          d={
            stairs +
            'M-79 370L-110 431M79 370L110 431' +
            steps(8, (i) => 'M' + (-79 - i * 4) + ' ' + (374 + i * 7.5) + 'h' + (158 + 8 * i))
          }
        />
        {pair.map((s) => (
          <g key={s} transform={'scale(' + s + ' 1)'}>
            <path
              data-stroke="1480"
              pathLength="1"
              d="M100 370H305M115 395H294V404H121Z M165 395V404M231 395V404 M106 346H299V352H106Z"
            />
            {copies(4, (i) => (
              <path
                key={i}
                data-stroke="1570"
                data-wash="1570"
                pathLength="1"
                transform={'translate(' + (110 + i * 61) + ' 370)'}
                d="M-6 0V-24L-3 -28Q-6 -33 0 -35Q6 -33 3 -28L6 -24V0M-7 -24H7M-6 -7H6"
                fill="var(--terrace)"
              />
            ))}
            <path
              data-stroke="1570"
              pathLength="1"
              d="M116 357h49v8h-49zM177 357h49v8h-49zM238 357h49v8h-49z"
            />
          </g>
        ))}
      </g>
      {pillars.map((x) => (
        <g key={x} transform={'translate(' + x + ' 0)'}>
          <path
            data-stroke={Math.abs(x) > 150 ? 1580 : 1510}
            pathLength="1"
            d={pillar + 'M-12 356H12L16 363H-16ZM-17 364H17V369H-17Z M-10 252H10M-9 258H9'}
            strokeWidth="2"
          />
          <path data-wash="2380" d="M-4 253L-5 347M-11 259H10" stroke="#f2be80" strokeWidth="1.1" />
        </g>
      ))}
      <path
        data-stroke="1680"
        pathLength="1"
        strokeWidth="2.4"
        d="M-275 250H275M-286 233H286M-273 253H273M-283 245H283"
      />
      <g className="op-carpentry">
        {[-260, -181, -102, 0, 102, 181, 260].map((x) => (
          <g key={x} transform={'translate(' + x + ' 233)'}>
            <path
              data-stroke={1760 + Math.abs(x) * 0.46}
              pathLength="1"
              d={bracket + 'M-24 -20H24M-28 -24H28M-4 -4H4'}
              strokeWidth="2"
            />
          </g>
        ))}
        <path data-stroke="1810" pathLength="1" d="M-310 203Q0 233 310 203M-336 192Q0 232 336 192" />
      </g>
      <path data-stroke="1880" pathLength="1" d={roof} strokeWidth="3" />
      {pair.map((s) => (
        <g key={s} transform={'scale(' + s + ' 1)'}>
          <path
            data-stroke="1990"
            pathLength="1"
            d="M0 216 Q280 218 345 184 L382 150 Q374 152 365 139 Q368 150 360 153 M193 52Q216 109 264 138 Q315 166 367 158"
            strokeWidth="2.4"
          />
          <path data-stroke="2120" pathLength="1" d={finial} strokeWidth="2.4" />
          <path
            data-wash="2320"
            d="M0 207Q284 206 349 174M0 212Q266 213 340 182"
            stroke="#c59e69"
            strokeDasharray="3 4"
            strokeWidth="3.2"
          />
        </g>
      ))}
      <path data-stroke="2080" pathLength="1" d={ridge} strokeWidth="2.1" />
      <g clipPath={paint('cut')}>
        <g data-sweep="2180">
          <path d={tiles} stroke="#0f3235" strokeWidth="2.6" opacity=".68" />
          <path d={tiles} transform="translate(1.8 0)" stroke="var(--glaze)" strokeWidth="1.1" />
          <path
            stroke="var(--glaze)"
            opacity=".6"
            strokeWidth=".8"
            d={
              steps(
                17,
                (i) => 'M-379 ' + (50 + 5.6 * i) + ' Q0 ' + (48 + 5.6 * i) + ' 379 ' + (50 + 5.6 * i),
              ) +
              steps(
                7,
                (i) =>
                  'M-388 ' +
                  (139 + i * 3) +
                  'Q-267 ' +
                  (141 + i * 8) +
                  ' 0 ' +
                  (148 + i * 8) +
                  'Q267 ' +
                  (141 + i * 8) +
                  ' 388 ' +
                  (139 + i * 3),
              )
            }
          />
        </g>
      </g>
      <path
        data-sweep="2310"
        d="M-380 151 Q-321 199 0 200 Q321 199 380 151"
        stroke="var(--gold-edge)"
        strokeDasharray="1 4.6"
        strokeWidth="3"
      />
      {[-175, 0, 175].map((x, i) => (
        <g key={i} transform={'translate(' + x + ' 0)'} data-sweep={2270 + 50 * i} stroke="#492f24">
          <path d={grids} strokeWidth="1.8" />
          <path
            d="M-72 268H72V332H-72ZM-72 281H72M-72 320H72M0 268V366M-47 268V366M47 268V366M-72 335H72M-72 365H72"
            strokeWidth="3"
          />
          <path
            d={steps(6, (j) => 'M' + (-69 + j * 24) + ' 339h18v22h-18Z')}
            stroke="#bd9969"
            strokeWidth=".9"
          />
          <path
            d={steps(12, (j) => 'M' + (-72 + j * 12) + ' 272l6 6 6-6M' + (-72 + j * 12) + ' 326l6-6 6 6')}
            strokeWidth="1.2"
          />
        </g>
      ))}
      <g data-wash="2460" stroke="#dfbd79">
        <path d="M-47 221H47V256H-47Z" fill="#482d21" strokeWidth="2" />
        <path d="M-42 225H42V252H-42Z" fill="#153b3b" />
        <text
          y="246"
          textAnchor="middle"
          fill="#edce8d"
          stroke="none"
          fontSize="20"
          letterSpacing="3"
          fontFamily="KaiTi,STKaiti,serif"
        >
          听雨轩
        </text>
      </g>
      {pair.map((s) => (
        <g key={s} data-lamp={2590 + 95 * s} transform={'translate(' + s * 82 + ' 0)'} stroke="#653026">
          <circle className="lantern-halo" cy="272" r="46" fill={paint('glow')} stroke="none" />
          <path d="M0 245V258M0 284V304" strokeWidth="2" />
          <path d="M-6 258Q-22 271 -6 286H6Q22 271 6 258Z" fill="var(--lantern)" strokeWidth="1.3" />
          <path d="M-5 259Q-11 272 -5 285M5 259Q11 272 5 285M0 260V284M-6 257H6M-6 287H6" stroke="#9d482a" />
          <path d="M-3 294V305M3 294V305" stroke="#be603b" strokeWidth="2" />
        </g>
      ))}
    </svg>
  );
});
