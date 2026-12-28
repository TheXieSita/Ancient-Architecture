import {memo, useId} from 'react';
import './scroll.css';

export function Seal() {
  return <span className="seal" aria-hidden="true"><svg viewBox="0 0 40 40" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
    <path d="M20 5v4Q14 15 6 14q14 6 28 0Q26 15 20 9M14 17v3Q9 23 5 22q15 6 30 0-5 0-9-2v-3M11 25v7m6-6v6m6-6v6m6-7v7M6 33h28"/>
  </svg></span>;
}

const repeat = (n:number, render:(i:number)=>React.ReactNode) => Array.from({length:n},(_,i)=>render(i));

/** 三重圆檐的示意立面。瓦垄从宝顶向檐口放射，柱距沿圆周投影。 */
export const Hall = memo(function Hall() {
  const id = 'hall' + useId().replaceAll(':','');
  const paint = (key:string) => 'url(#'+id+key+')';
  return <svg className="hall" viewBox="-290 0 580 405" aria-hidden="true" fill="none" stroke="currentColor" strokeLinejoin="round">
    <defs>
      <linearGradient id={id+'roof'} x2=".15" y2="1">
        <stop stopColor="#102d34"/><stop offset=".73" stopColor="#356362"/><stop offset="1" stopColor="#183838"/>
      </linearGradient>
      <linearGradient id={id+'wood'}>
        <stop stopColor="#692d26"/><stop offset=".55" stopColor="#b34d32"/><stop offset="1" stopColor="#54251d"/>
      </linearGradient>
      <pattern id={id+'carve'} width="18" height="10" patternUnits="userSpaceOnUse">
        <path fill="#1d514e" d="M0 0h18v10H0z"/><path d="M0 2h18M0 6l4-3 5 4 5-4 4 3M0 9h18" stroke="#dbb877" strokeWidth=".9"/>
      </pattern>
      <pattern id={id+'door'} width="6" height="7" patternUnits="userSpaceOnUse">
        <path d="M0 0h6v7H0z" fill="var(--door,#50352b)"/><path d="M0 0l6 7M6 0 0 7" stroke="#c58e52" strokeWidth=".7"/>
      </pattern>
    </defs>
    <g strokeWidth=".75" opacity=".58" strokeDasharray="4 5" className="axis">
      <path d="M0 4V399M-221 322H221M-252 241H252M-210 180H210M-169 117H169M-201 117V345M201 117V345"/>
      <circle cy="208" r="185" strokeDasharray="1 4"/><path d="M-212 180h22m11-10v20M190 180h22m-11-10v20M-211 241h20M191 241h20" strokeDasharray="none"/>
    </g>
    <g className="structure">
      <g className="plinth" fill="var(--stone,#e1decc)">
        {repeat(3,i=><g key={i} transform={'translate(0 '+(358-i*21)+') scale('+(1-i*.1)+' 1)'}>
          <path d="M-242 4H242l13 18H-255zM-248 8H248M-252 18H252M-262 23H262"/>
          {repeat(25,j=><path key={j} d="M-9 3v-8H9v8M-10-6v-6l2-2 2 2v6M-11-6h6v10h-6z" transform={'translate('+(j-12)*19.4+' 0)'}/>)}
        </g>)}
        <path d="M-42 318H42L84 381H-84ZM-32 318L-65 381M32 318L65 381M-9 318l-7 63m25-63 7 63"/>
        {repeat(15,i=><path key={i} d={'M'+(-33-i*2.1)+' '+(322+i*4)+'h'+(66+i*4.2)} strokeWidth=".65"/>)}
      </g>
      <g fill={paint('wood')}>
        <path d="M-151 235H151V316H-151z"/>
        {repeat(16,i=>{
          const left = -149*Math.cos(i*Math.PI/16), right=-149*Math.cos((i+1)*Math.PI/16);
          return <g key={i} transform={'translate('+left+' 0)'}>
            <rect y="262" width={right-left} height="49" fill={paint('door')}/>
            <path d="M0 255V315" stroke="#802f21" strokeWidth="7"/><path d="M-2 259V312" stroke="#e6a969"/>
            <path d="M-5 311H5v5H-5z" fill="#d3c2a2"/>
          </g>;
        })}
        <rect x="-151" y="248" width="302" height="15" fill={paint('carve')}/>
      </g>
      {[[197,176,232],[168,117,171],[139,35,108]].map(([w,y,b],i)=>{
        const r=[139,110,9][i], curve=b-(b-y)*.2;
        return <g key={w} className={'tier tier-'+i}>
          <path d={`M${-w*.78} ${b}h${w*1.56}v26h${-w*1.56}z`} fill={paint('carve')}/>
          <path d={`M${-w} ${b} Q0 ${b+14} ${w} ${b} l-26 12 Q0 ${b+28} ${-w+26} ${b+12}Z`} fill="#102e30"/>
          {repeat(31,j=><path key={j} transform={`translate(${(j-15)*w*.056} ${b+8-(j-15)**2*.022})`} d="M-5 0H5M-4 3H4M0 0v8" strokeWidth="1.8" stroke="#c49a56"/>)}
          <path className="roof" d={`M${-w} ${b}Q${-w*.69} ${curve} ${-r} ${y}H${r}Q${w*.69} ${curve} ${w} ${b}Q0 ${b+14} ${-w} ${b}Z`} fill={paint('roof')}/>
          <path stroke="#a2c0a8" strokeWidth=".8" opacity=".65" d={Array.from({length:67},(_,k)=>{
            const t=(k-33)/34;
            return `M${(t*r).toFixed(1)} ${y} Q${(t*w*.69).toFixed(1)} ${curve} ${(t*w).toFixed(1)} ${(b+7*(1-t*t)).toFixed(1)}`;
          }).join('')}/>
          <path d={`M${-w} ${b}Q0 ${b+14} ${w} ${b}`} stroke="#e5bd70" strokeWidth="3" strokeDasharray="2 1"/>
        </g>;
      })}
      <path d="M0 9v6q-7 4 0 9-11 7-15 11h30Q9 31 0 24q7-5 0-9M-10 31H10M-16 37H16" fill="#d2a04d" stroke="#966129" strokeWidth="2"/>
      <rect x="-10" y="186" width="20" height="38" fill="#193c45" stroke="#deb574" strokeWidth="2"/>
      <text x="0" y="198" fontSize="10" textAnchor="middle" fill="#ffe1a2" stroke="none" fontFamily="serif">祈<tspan x="0" dy="11">年</tspan><tspan x="0" dy="11">殿</tspan></text>
    </g>
  </svg>;
});
