import {CloudRain, Shield, ShieldAlert} from 'lucide-react';
import {REGION_IDS, REGION_NAMES} from './constants';
import type {RegionId, VisibleState} from './types';

const AXIS_X = [176, 298, 502, 624] as const;
const AXIS_LABELS = ['①', '②', '③', '④'] as const;
const BRACKET_X = [176, 237, 298, 400, 502, 563, 624] as const;

// 生成歇山正坡弧形筒板瓦垄线，贴合宋式屋面举折曲线
const TILE_RIBS = Array.from({length: 39}, (_, i) => {
  const t = (i - 19) / 19; // -1 .. 1
  const topX = 400 + t * 184;
  const midX = 400 + t * 238;
  const botX = 400 + t * 304;
  const botY = 145 - 8 * Math.pow(Math.abs(t), 3.2);
  return `M${topX.toFixed(1)} 58 Q${midX.toFixed(1)} 104 ${botX.toFixed(1)} ${botY.toFixed(1)}`;
}).join(' ');

export function TingyuElevation({
  state: s,
  region,
  onSelectRegion,
  statusLabel,
}: {
  state: VisibleState;
  region: RegionId;
  onSelectRegion: (id: RegionId) => void;
  statusLabel: (id: RegionId) => string;
}) {
  const rainSettled = s.events.length > 0;
  const shielded = !!s.protected || !!s.roof_fixed;
  return <div className={'building-scene' + (s.rain_damage ? ' is-rain-damaged' : shielded ? ' is-shielded' : '')}>
      <div className="drawing-caption">
        <span className="drawing-title">营造勘察卷 · 听雨书院正立面图（叁开间歇山制）</span>
        <span className="drawing-disclaimer">非测绘图 / 不按比例</span>
      </div>

      <div className="building-svg-wrap">
        <svg viewBox="0 0 800 382" aria-label="听雨书院二维建筑示意图" role="img" className="tingyu-blueprint">
          <defs>
            <pattern id="ty-draft-grid" width="20" height="20" patternUnits="userSpaceOnUse">
              <path d="M20 0V20M0 20H20" fill="none" stroke="rgba(42, 58, 54, .065)" strokeWidth=".65"/>
            </pattern>
            <pattern id="ty-draft-major" width="100" height="100" patternUnits="userSpaceOnUse">
              <rect width="100" height="100" fill="url(#ty-draft-grid)"/>
              <path d="M100 0V100M0 100H100" fill="none" stroke="rgba(146, 110, 52, .16)" strokeWidth=".85"/>
            </pattern>
            <pattern id="ty-dado-brick" width="24" height="10" patternUnits="userSpaceOnUse">
              <path d="M0 5H24M0 10H24M12 0V5M24 5V10" fill="none" stroke="#9aa49e" strokeWidth=".65"/>
            </pattern>
            <pattern id="ty-tarp-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
              <path d="M0 0V8" stroke="#2d5f7c" strokeWidth="1.2" strokeOpacity=".42"/>
            </pattern>
            <linearGradient id="ty-roof-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#26383a"/>
              <stop offset="58%" stopColor="#354b4e"/>
              <stop offset="100%" stopColor="#1e2d30"/>
            </linearGradient>
            <linearGradient id="ty-timber-grad" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#5a3525"/>
              <stop offset="38%" stopColor="#86523b"/>
              <stop offset="100%" stopColor="#4f2e20"/>
            </linearGradient>
            <linearGradient id="ty-stone-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#dedad0"/>
              <stop offset="100%" stopColor="#bfbab0"/>
            </linearGradient>
            <clipPath id="ty-roof-clip">
              <path d="M212 56 Q400 51 588 56 L628 104 Q668 134 722 132 Q702 149 668 148 H132 Q98 149 78 132 Q132 134 172 104 Z"/>
            </clipPath>
          </defs>

          {/* 1. 营造图纸乌丝双栏边框与方格坐标底 */}
          <rect x="8" y="8" width="784" height="366" fill="url(#ty-draft-major)" stroke="var(--bp-frame, #8b7653)" strokeOpacity=".5" strokeWidth="1.1"/>
          <rect x="13" y="13" width="774" height="356" fill="none" stroke="var(--bp-frame, #8b7653)" strokeOpacity=".28" strokeWidth=".65"/>

          {/* 2. 柱网轴线、开间尺寸线与左侧标高引线 */}
          <g className="blueprint-guides" fontFamily="var(--mono)" fontSize="9.5" fill="var(--bp-guide, #54625e)">
            {/* 中轴线（文字落于台基下方，与顶部「明间」零碰撞） */}
            <path d="M400 20V358" stroke="var(--bp-axis-red, #ad3427)" strokeOpacity=".42" strokeWidth=".8" strokeDasharray="6 3 1.5 3"/>
            <text x="406" y="355" fill="var(--bp-axis-red, #9a2f23)" fontSize="8.5">中轴</text>
            {/* 四柱轴线与编号圆圈 */}
            {AXIS_X.map((x, idx) => (
              <g key={x}>
                <path d={`M${x} 33V332`} stroke="var(--bp-guide, #5c6b67)" strokeOpacity=".34" strokeWidth=".75" strokeDasharray="3 3"/>
                <circle cx={x} cy="23.5" r="7.5" fill="var(--bp-circle-bg, #fbf8f1)" stroke="var(--bp-guide, #6c7a75)" strokeWidth=".9"/>
                <text x={x} y="27" textAnchor="middle" fontSize="9.5" fill="var(--bp-circle-fg, #2c3836)">{AXIS_LABELS[idx]}</text>
              </g>
            ))}
            {/* 顶部开间尺寸标注线 */}
            <path d="M176 38H624M176 35V41M298 35V41M502 35V41M624 35V41" stroke="var(--bp-guide, #78847f)" strokeWidth=".75"/>
            <text x="237" y="34.5" textAnchor="middle" fontSize="8.5">次间</text>
            <text x="400" y="34.5" textAnchor="middle" fontSize="8.5">明间</text>
            <text x="563" y="34.5" textAnchor="middle" fontSize="8.5">次间</text>

            {/* 左侧标准建筑倒三角标高符号 */}
            {[
              {y: 54, label: '+6.15 正脊'},
              {y: 148, label: '+3.42 檐口'},
              {y: 298, label: '±0.00 台明'},
            ].map(d => (
              <g key={d.label} transform={`translate(24 ${d.y})`}>
                <path d="M0 -5H10L5 0ZM0 0H54" fill="none" stroke="var(--bp-guide, #6d7a76)" strokeWidth=".75"/>
                <text x="2" y="-8.5" fontSize="8.5">{d.label}</text>
              </g>
            ))}
          </g>

          {/* 3. 第 8 天烟雨氛围斜丝（竣工验收后不再残留警示红雨丝，左侧避开标高标注） */}
          {!s.acceptance?.passed && (!rainSettled || s.rain_damage || !shielded) && (
            <g className="blueprint-rain" stroke={s.rain_damage ? 'var(--bp-axis-red, #a83a2d)' : 'var(--bp-rain, #6c8b8e)'} strokeOpacity={s.rain_damage ? '.36' : '.26'} strokeWidth=".85" strokeDasharray="7 5">
              <path d="M108 30L86 86M148 26L122 92M656 26L626 98M708 32L678 104M748 54L722 118M742 138L718 196"/>
            </g>
          )}

          {/* 4. 须弥座条石台基、散水与御路垂带踏道 */}
          <g className="blueprint-plinth">
            {/* 地坪散水 */}
            <path d="M46 326H754" stroke="#5d6a66" strokeWidth="1.4"/>
            <path d="M88 326L102 318H698L712 326Z" fill="#cfd2c8" stroke="#6b7773" strokeWidth=".9"/>
            {/* 台基主体：压阑石、束腰壶门、圭角 */}
            <rect x="114" y="298" width="572" height="20" fill="url(#ty-stone-grad)" stroke="#55615d" strokeWidth="1.1"/>
            <rect x="110" y="295" width="580" height="4.5" fill="#e7e3d8" stroke="#55615d" strokeWidth=".95"/>
            <rect x="112" y="314" width="576" height="4.5" fill="#c7c3b8" stroke="#55615d" strokeWidth=".9"/>
            {/* 台基束腰壶门分格 */}
            {[136, 206, 534, 604].map(x => (
              <rect key={x} x={x} y="302.5" width="54" height="9" rx="1.5" fill="#d3cfc4" stroke="#76817d" strokeWidth=".75"/>
            ))}
            {/* 明间中央踏道与垂带石 */}
            <path d="M326 298H474L490 327H310Z" fill="#e4e0d5" stroke="#525e5a" strokeWidth="1.1"/>
            <path d="M326 298L310 327L322 327L336 298ZM474 298L490 327L478 327L464 298Z" fill="#cbc7bc" stroke="#525e5a" strokeWidth=".9"/>
            {[304, 310, 316, 322].map((y, idx) => (
              <path key={y} d={`M${333 - idx * 3} ${y}H${467 + idx * 3}`} stroke="#687470" strokeWidth=".95"/>
            ))}
          </g>

          {/* 5. 檐下墙体（白灰上身 + 青砖下碱槛墙） */}
          <g className="blueprint-walls">
            <rect x="166" y="182" width="468" height="113" fill="var(--bp-wall, #f6f3ea)" stroke="#5f6b67" strokeWidth="1.1"/>
            {/* 左右次间青砖下碱 */}
            <rect x="166" y="256" width="132" height="39" fill="url(#ty-dado-brick)" stroke="#7c8782" strokeWidth=".85"/>
            <rect x="502" y="256" width="132" height="39" fill="url(#ty-dado-brick)" stroke="#7c8782" strokeWidth=".85"/>
            <rect x="166" y="253.5" width="132" height="3" fill="#b8beb8" stroke="#6a7571" strokeWidth=".7"/>
            <rect x="502" y="253.5" width="132" height="3" fill="#b8beb8" stroke="#6a7571" strokeWidth=".7"/>

            {/* 墙体病害 vs 修缮态 */}
            {!s.wall_fixed ? (
              <g className="pathology-wall">
                {/* 返潮水渍晕染与灰皮剥落露砖 */}
                <path
                  d={s.rain_damage
                    ? 'M514 294 Q534 236 568 248 Q598 226 626 258 V294 Z'
                    : 'M538 294 Q556 254 584 262 Q606 248 624 272 V294 Z'}
                  fill={s.rain_damage ? '#9e7b6e' : '#8da39a'}
                  fillOpacity=".48"
                  stroke="#9c3b2e"
                  strokeWidth="1"
                  strokeDasharray="3 2"
                />
                <path d="M566 268H596M572 275H608M554 282H592M580 268V275M594 275V282" stroke="#6b4e42" strokeWidth="1.1"/>
                <path d="M182 294 Q198 270 218 278 Q232 272 246 294 Z" fill="#8da39a" fillOpacity=".36"/>
              </g>
            ) : (
              <g className="restored-wall" opacity=".82">
                {/* 修缮后麻刀灰找平压光细节线 */}
                <path d="M524 248H612M544 251H616" stroke="#b9c2bc" strokeWidth=".8"/>
              </g>
            )}
          </g>

          {/* 6. 次间破子直棂窗与明间四扇宋式格扇门 */}
          <g className="blueprint-openings">
            {/* 左右次间直棂窗 */}
            {[202, 528].map(x => (
              <g key={x}>
                <rect x={x - 3} y="203" width="76" height="51" fill="#dcd6c6" stroke="#533928" strokeWidth="1.4"/>
                <rect x={x + 1} y="207" width="68" height="43" fill="#ebe5d6" stroke="#684935" strokeWidth="1"/>
                {Array.from({length: 11}, (_, k) => (
                  <line key={k} x1={x + 6.8 + k * 5.6} y1="207" x2={x + 6.8 + k * 5.6} y2="250" stroke="#6c4d38" strokeWidth="1.05"/>
                ))}
                <line x1={x + 1} y1="228.5" x2={x + 69} y2="228.5" stroke="#533928" strokeWidth="1.6"/>
                {/* 石榻板窗台 */}
                <rect x={x - 6} y="253" width="82" height="4" fill="#afb6b0" stroke="#5b6662" strokeWidth=".8"/>
              </g>
            ))}

            {/* 明间门框、门簪与四扇格扇门 */}
            <rect x="314" y="196" width="172" height="99" fill="#3b4846" stroke="#492f21" strokeWidth="1.5"/>
            {/* 四枚六角门簪 */}
            {[340, 380, 420, 460].map(x => (
              <circle key={x} cx={x} cy="199.5" r="3.2" fill="#c79e5b" stroke="#492f21" strokeWidth=".8"/>
            ))}
            {[320, 360, 400, 440].map((x, idx) => (
              <g key={idx}>
                <rect x={x} y="204" width="38" height="90" fill="#8b654a" stroke="#462c1e" strokeWidth="1.1"/>
                {/* 格心直棂方格 */}
                <rect x={x + 3} y="207" width="32" height="47" fill="#efe9da" stroke="#543726" strokeWidth=".9"/>
                <path
                  d={`M${x + 11} 207V254M${x + 19} 207V254M${x + 27} 207V254M${x + 3} 218.5H${x + 35}M${x + 3} 230.5H${x + 35}M${x + 3} 242.5H${x + 35}`}
                  stroke="#74523b"
                  strokeWidth=".85"
                />
                {/* 绦环板 */}
                <rect x={x + 3} y="257" width="32" height="10" fill="#6f4b35" stroke="#462c1e" strokeWidth=".8"/>
                <rect x={x + 6} y="259.5" width="26" height="5" fill="none" stroke="#c8a263" strokeWidth=".65"/>
                {/* 裙板 */}
                <rect x={x + 3} y="270" width="32" height="20" fill="#78523b" stroke="#462c1e" strokeWidth=".8"/>
              </g>
            ))}
            {/* 下槛条石 */}
            <rect x="312" y="293.5" width="176" height="4.5" fill="#9ea6a0" stroke="#535f5b" strokeWidth=".8"/>
          </g>

          {/* 7. 木构架层：覆盆柱础、四根檐柱、阑额、普拍枋、七朵斗拱铺作 */}
          <g className="blueprint-timber">
            {/* 阑额与普拍枋（带霸王拳出头） */}
            <path d="M158 179H642L638 184H162Z" fill="#683e2b" stroke="#3c2317" strokeWidth=".95"/>
            <rect x="165" y="184" width="470" height="9.5" fill="#7f4c35" stroke="#3c2317" strokeWidth="1"/>
            <path d="M168 188.5H632" stroke="#b98a56" strokeOpacity=".55" strokeWidth=".8"/>

            {/* 四根檐柱与覆盆柱础 */}
            {AXIS_X.map((x, idx) => {
              const replacedCol = s.timber_fixed && s.replaced > 0 && idx === 0;
              return (
                <g key={x}>
                  {/* 檐柱柱身 */}
                  <rect
                    x={x - 7}
                    y="184"
                    width="14"
                    height="107"
                    fill={replacedCol ? '#9e6849' : 'url(#ty-timber-grad)'}
                    stroke="#3c2317"
                    strokeWidth="1"
                  />
                  <line x1={x - 2.5} y1="187" x2={x - 2.5} y2="288" stroke="#c7956d" strokeOpacity=".36" strokeWidth="1"/>
                  {/* 柱头箍头与额枋交接 */}
                  <rect x={x - 8} y="183.5" width="16" height="4.5" fill="#5e3726" stroke="#3c2317" strokeWidth=".8"/>
                  {/* 保留修补时的墩接加固铁箍示意 */}
                  {s.timber_fixed && s.replaced === 0 && idx === 0 && (
                    <g stroke="#2a3a38" strokeWidth="1.2" fill="#c7a05e">
                      <rect x={x - 7.5} y="196" width="15" height="3"/>
                      <rect x={x - 7.5} y="204" width="15" height="3"/>
                    </g>
                  )}
                  {/* 宋式覆盆莲瓣柱础 */}
                  <path d={`M${x - 11} 295H${x + 11}L${x + 8.5} 291H${x - 8.5}Z`} fill="#a8b0aa" stroke="#4f5a56" strokeWidth=".9"/>
                  <rect x={x - 13} y="295" width="26" height="3" fill="#929b95" stroke="#4f5a56" strokeWidth=".85"/>
                </g>
              );
            })}

            {/* 撩檐槫与替木垫板 */}
            <rect x="138" y="158" width="524" height="6" fill="#4b2e20" stroke="#2d1b12" strokeWidth=".9"/>
            {/* 七朵宋式斗拱铺作（栌斗 + 华栱泥道栱 + 交互斗 + 耍头昂嘴） */}
            {BRACKET_X.map(x => (
              <g key={x} transform={`translate(${x} 179)`}>
                {/* 栌斗 */}
                <path d="M-7 0H7L9 -4.5H-9Z" fill="#5e3624" stroke="#331d13" strokeWidth=".85"/>
                {/* 第一跳泥道栱 */}
                <rect x="-17" y="-8.5" width="34" height="4" rx=".6" fill="#855139" stroke="#331d13" strokeWidth=".8"/>
                {/* 第二跳慢栱与交互斗 */}
                <rect x="-24" y="-13.5" width="48" height="4" rx=".6" fill="#734530" stroke="#331d13" strokeWidth=".8"/>
                <rect x="-18" y="-10" width="4" height="2" fill="#4d2c1e"/>
                <rect x="14" y="-10" width="4" height="2" fill="#4d2c1e"/>
                <rect x="-2" y="-10" width="4" height="2" fill="#4d2c1e"/>
                {/* 耍头与令栱托替木 */}
                <rect x="-28" y="-17.5" width="56" height="3.5" fill="#613927" stroke="#331d13" strokeWidth=".75"/>
                <path d="M-4 -4.5L0 -15L4 -4.5Z" fill="#9e6446" stroke="#331d13" strokeWidth=".7"/>
              </g>
            ))}

            {/* 檐下圆椽与飞子端头 */}
            <rect x="118" y="151" width="564" height="7" fill="#283638" stroke="#182325" strokeWidth=".9"/>
            <g fill="#d5b887">
              {Array.from({length: 45}, (_, i) => (
                <circle key={i} cx={128 + i * 12.35} cy="154.5" r="1.45"/>
              ))}
            </g>

            {/* 木构架待调查 / 已查明未修状态线索 */}
            {!s.timber_fixed && !s.surveyed && (
              <g className="pathology-timber-unknown">
                <rect x="156" y="160" width="160" height="134" rx="3" fill="rgba(184, 132, 24, .08)" stroke="#9b650c" strokeWidth="1.6" strokeDasharray="5 3"/>
                <circle cx="176" cy="193" r="5" fill="none" stroke="#9b650c" strokeWidth="1.4"/>
              </g>
            )}
            {!s.timber_fixed && s.surveyed && (
              <g className="pathology-timber-surveyed">
                {/* 查明两处病害节点：左檐柱头与次间阑额榫口 */}
                <rect x="163" y="177" width="26" height="28" rx="2" fill="rgba(173, 52, 39, .14)" stroke="#ad3427" strokeWidth="1.4" strokeDasharray="3 2"/>
                <rect x="224" y="178" width="32" height="18" rx="2" fill="rgba(173, 52, 39, .14)" stroke="#ad3427" strokeWidth="1.4" strokeDasharray="3 2"/>
                <path d="M231 188L247 191" stroke="#ad3427" strokeWidth="1.3"/>
              </g>
            )}
          </g>

          {/* 8. 宋式歇山屋顶、瓦垄、正脊鸱吻、山花博风与勾头滴水 */}
          <g className="blueprint-roof">
            {/* 屋面底色与飞檐举折翼角 */}
            <path
              d="M212 56 Q400 51 588 56 L628 104 Q668 134 722 132 Q702 149 668 148 H132 Q98 149 78 132 Q132 134 172 104 Z"
              fill="url(#ty-roof-grad)"
              stroke="#172426"
              strokeWidth="1.8"
            />
            {/* 筒板瓦垄弧线肌理 */}
            <g clipPath="url(#ty-roof-clip)">
              <path d={TILE_RIBS} fill="none" stroke="#152224" strokeWidth="2.1" opacity=".72"/>
              <path d={TILE_RIBS} transform="translate(1.4 0)" fill="none" stroke="#6f8789" strokeWidth=".9" opacity=".78"/>
              {[72, 88, 104, 120, 134].map(y => (
                <path key={y} d={`M96 ${y} Q400 ${y + 5} 704 ${y}`} fill="none" stroke="#536b6d" strokeWidth=".65" opacity=".5"/>
              ))}
            </g>

            {/* 歇山两山面山花、博风板、悬鱼与垂脊戗脊 */}
            <path d="M212 56 L176 98 H244 Z M588 56 L556 98 H624 Z" fill="#1e2c2e" stroke="#8aa0a0" strokeWidth="1.1"/>
            <path d="M212 63V75M588 63V75" stroke="#d5b271" strokeWidth="1.4"/>
            <path d="M212 56 Q188 92 162 114 Q126 138 80 133 M588 56 Q612 92 638 114 Q674 138 720 133" fill="none" stroke="#8ea3a3" strokeWidth="2.2"/>
            <path d="M176 98 Q144 128 96 144 M624 98 Q656 128 704 144" fill="none" stroke="#758b8c" strokeWidth="1.6"/>

            {/* 正脊叠瓦与两端宋式鸱吻 */}
            <path d="M208 56 Q400 50.5 592 56 M210 51.5 Q400 46 590 51.5" fill="none" stroke="#182527" strokeWidth="2.4"/>
            <path d="M210 53.5 Q400 48 590 53.5" fill="none" stroke="#93a8a7" strokeWidth="1"/>
            {/* 左鸱吻 */}
            <path d="M212 56 Q199 44 205 33 Q212 40 215 36 Q218 44 221 53 Z" fill="#2d4244" stroke="#162224" strokeWidth="1.2"/>
            {/* 右鸱吻 */}
            <path d="M588 56 Q601 44 595 33 Q588 40 585 36 Q582 44 579 53 Z" fill="#2d4244" stroke="#162224" strokeWidth="1.2"/>

            {/* 檐口勾头瓦当连珠线 */}
            <path d="M96 146.5 Q400 150 704 146.5" fill="none" stroke="#d5b476" strokeWidth="2.4" strokeDasharray="1.6 4.4" strokeLinecap="round"/>

            {/* 屋面病害（缺瓦露望板渗水） vs 临时防雨苫护 vs 已修补齐整 */}
            {!s.roof_fixed && (
              <g className="pathology-roof">
                {/* 缺瓦错位露望板区域 */}
                <path d="M476 82 L528 86 L540 116 L468 113 Z" fill="#664938" stroke="#ad3427" strokeWidth="1.5"/>
                <path d="M474 91H532M471 100H536M470 108H538" stroke="#3e2a1f" strokeWidth="1.1"/>
                <path d="M492 80L504 88L498 102L484 95Z" fill="#caa089" stroke="#8f291e" strokeWidth="1"/>
                {/* 檐下渗水暗痕 */}
                <path d="M488 115 Q498 134 494 148 L518 148 Q522 132 514 116 Z" fill="#b85b45" fillOpacity=".35"/>

                {/* 若已执行临时防护：覆盖防雨苫布与绑扎竹木压条 */}
                {s.protected && (
                  <g className="roof-tarpaulin">
                    <rect x="458" y="74" width="96" height="52" rx="2" fill="#d9e7f0" fillOpacity=".84" stroke="#235078" strokeWidth="1.5"/>
                    <rect x="458" y="74" width="96" height="52" rx="2" fill="url(#ty-tarp-hatch)"/>
                    <path d="M458 91H554M458 109H554M488 74V126M524 74V126" stroke="#235078" strokeWidth=".9" strokeDasharray="3 2"/>
                  </g>
                )}
              </g>
            )}
            {s.roof_fixed && (
              <g className="restored-roof">
                {/* 新补配青瓦合拢区（色泽略清亮且垄线严整） */}
                <path d="M474 82 L530 85 L541 115 L468 113 Z" fill="#466163" fillOpacity=".52" stroke="#6bc7ae" strokeWidth="1" strokeDasharray="2 2"/>
              </g>
            )}
          </g>

          {/* 9. 明间檐下华带匾《听雨书院》 */}
          <g className="blueprint-plaque">
            <rect x="352" y="155" width="96" height="27" rx="1.5" fill="#1d2c2d" stroke="#c8a05c" strokeWidth="1.4"/>
            <rect x="355.5" y="158.5" width="89" height="20" fill="none" stroke="#ad3427" strokeWidth=".8"/>
            <text x="400" y="173.5" fontSize="13" textAnchor="middle" fill="#f3e5c3" letterSpacing="3.5" fontFamily="var(--serif)" fontWeight="600">
              听雨书院
            </text>
          </g>

          {/* 10. 右下角古籍营造图签章 */}
          <g className="blueprint-stamp" transform="translate(612 336)" fontFamily="var(--serif)">
            <rect width="168" height="26" fill="var(--bp-stamp-bg, #fbf8f1)" fillOpacity=".94" stroke="var(--bp-frame, #8b7653)" strokeOpacity=".55" strokeWidth=".85"/>
            <line x1="54" y1="0" x2="54" y2="26" stroke="var(--bp-frame, #8b7653)" strokeOpacity=".45" strokeWidth=".75"/>
            <text x="27" y="16.5" textAnchor="middle" fontSize="9.5" fill="var(--bp-stamp-accent, #862116)" fontWeight="600">
              {s.acceptance?.passed ? '修缮竣工' : s.protected && !s.roof_fixed ? '苫护在案' : '会勘底图'}
            </text>
            <text x="111" y="16.5" textAnchor="middle" fontSize="9" fill="var(--bp-stamp-meta, #42504c)" fontFamily="var(--mono)">
              REV.{String(s.revision ?? 0).padStart(2, '0')} · DAY {String(s.day ?? 0).padStart(2, '0')}
            </text>
          </g>

          {/* 11. 三大可交互热区透明响应层 */}
          <g className="elevation-parts">
            <path
              data-selected={region === 'roof'}
              onClick={() => onSelectRegion('roof')}
              d="M212 54 Q400 49 588 54 L630 104 Q670 134 724 132 Q704 150 668 149 H132 Q96 150 76 132 Q130 134 170 104 Z"
            />
            <path
              data-selected={region === 'wall'}
              onClick={() => onSelectRegion('wall')}
              d="M166 194H291V295H166ZM509 194H634V295H509Z"
            />
            <path
              data-selected={region === 'timber'}
              onClick={() => onSelectRegion('timber')}
              d="M138 156H662V194H138ZM164 194H188V295H164ZM286 194H310V295H286ZM490 194H514V295H490ZM612 194H636V295H612Z"
            />
          </g>
        </svg>

        <div className="region-pins" role="group" aria-label="选择立面勘察部位">
          {REGION_IDS.map(id => {
            const done = s[`${id}_fixed`];
            const ask = id === 'timber' && !done && !s.surveyed;
            return <button
              key={id}
              type="button"
              aria-pressed={region === id}
              className={`region-pin pin-${id}${region === id ? ' selected' : ''}${done ? ' done' : ask ? ' ask' : ''}`}
              onClick={() => onSelectRegion(id)}
            >
              <span className="pin-dot" aria-hidden="true">{done ? '✓' : ask ? '?' : '!'}</span>
              {REGION_NAMES[id]}<small>{statusLabel(id)}</small>
            </button>;
          })}
        </div>
      </div>

      <div className="scene-legend">
        <span><i className="legend-dot dot-pending"/>病害待处理</span>
        <span><i className="legend-dot dot-ask"/>范围待调查</span>
        <span><i className="legend-dot dot-done"/>修缮已完成</span>
        {s.protected && !s.roof_fixed && <span className="legend-shield"><Shield size={12} aria-hidden="true"/>屋面防雨苫布已设</span>}
      </div>
    </div>;
}

export function RainEvent({state: s}: {state: VisibleState}) {
  const rainSettled = s.events.length > 0;
  const shielded = !!s.protected || !!s.roof_fixed;
  const daysToRain = Math.max(0, 8 - (s.day || 0));
  return <div className={'weather-bar' + (s.rain_damage ? ' damaged' : shielded ? ' shielded' : '')}>
      {s.rain_damage ? <ShieldAlert size={19} aria-hidden="true"/> : <CloudRain size={19} aria-hidden="true"/>}
      <div className="weather-copy">
        <div className="weather-head">
          <b>{rainSettled ? '降雨事件已结算' : '第 8 天 · 预设降雨'}</b>
          <span className="weather-pill">
            {rainSettled
              ? (s.rain_damage ? '受雨增损' : '安然度汛')
              : (shielded ? '遮护已备' : `距雨期 ${daysToRain} 天`)}
          </span>
        </div>
        <span>{rainSettled
          ? (s.rain_damage ? '无遮护受雨，墙体处理已增加费用与工期。' : '已有遮护或屋面修复，未增加损坏。')
          : '临时防护或提前完成屋面处理，可避免新增墙体损坏。'}</span>
      </div>
    </div>;
}
