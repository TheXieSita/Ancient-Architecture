/// <reference types="vite/client" />
import {useEffect, useId, useRef, useState} from 'react';
import {CelMotion} from './CelMotion';

export const previewArt = '/desktop/front-200.webp';
const originalArt = '/lingling/front.png';
const art = import.meta.glob<string>('./stickers/*.png',{query:'?url',import:'default',eager:true});
// Coordinates in the approved 1159 × 1358 drawing. Separate pivots for head, bell and elbow.
const head = 'M513 140C443 44 631 -29 640 62C588 20 536 92 553 137Q604 118 664 150L655 103Q670 77 730 158Q740 129 779 125Q841 123 854 180Q883 210 847 261L867 269Q878 239 894 263Q897 283 878 290Q871 323 821 329Q857 371 884 347Q876 382 846 390Q866 418 843 445Q891 453 843 478C855 512 920 531 875 596Q887 560 853 538Q893 610 831 636L831 598Q821 641 779 641L783 614Q738 633 771 654Q738 661 718 623L701 597L675 616L634 573L547 573L501 616Q481 609 470 595L446 627Q430 663 390 655Q422 642 382 613L382 646Q333 647 324 598L319 631Q278 610 298 549Q255 571 282 597C244 588 253 540 279 522Q307 501 316 479Q272 448 313 447Q309 425 321 403Q279 428 292 469Q265 436 302 405C275 402 252 363 259 344Q276 361 307 346Q285 330 292 307Q304 325 327 321L337 292Q268 305 277 238Q264 208 288 183Q298 148 333 141Q371 112 402 145Q451 87 463 103L460 164Q485 146 518 143Z';
const rightHand = 'C848 838 889 851 891 862Q894 872 884 876C894 893 869 894 852 885Q836 876 829 875C840 904 817 909 806 890L783 861';
const leftHand = 'C305 840 272 850 267 861Q264 872 274 876C265 891 285 895 303 887Q320 877 330 875C317 904 341 909 353 888L376 861';
// Let the skirt overlap the hips so raised boots never expose a cut edge.
const body = 'M550 550L625 550L657 596Q679 608 696 636L687 703L699 763L687 791L710 818L732 879Q765 924 792 984Q793 996 760 1009Q772 1022 731 1032Q675 1048 632 1046Q630 1060 563 1058Q525 1058 518 1046Q452 1043 427 1031Q389 1020 397 1009Q361 993 366 981Q394 924 427 882L421 871Q447 829 484 788L473 725L482 620L540 586Z';
// Bend at the tops of the boots. The two cuts overlap along the dark cuff seam.
const legLeft = 'M427 1030L560 1030L564 1058L560 1105Q571 1137 537 1166Q497 1190 446 1158Q400 1127 410 1096Z';
const legRight = 'M731 1032Q735 1054 749 1102Q753 1127 710 1159Q665 1190 620 1165Q586 1136 597 1107L593 1058L598 1030Z';
const bootLeft = 'M446 1159Q489 1180 537 1164Q551 1169 547 1185L536 1227Q558 1284 550 1299Q542 1318 462 1307Q436 1303 444 1265L451 1226L439 1173Q437 1162 446 1159Z';
const bootRight = 'M710 1160Q724 1161 716 1188L708 1227Q721 1269 715 1297Q707 1319 618 1307Q601 1303 610 1259L624 1226L612 1174Q611 1167 620 1164Q660 1180 710 1160Z';
const otherSleeve = 'M657 596C696 610 723 684 758 695Q804 708 802 754Q809 753 809 764Q819 762 820 784L836 806Q840 814 832 825'+rightHand+'Q776 866 764 859L728 821L710 818L663 739Z';
const sleeve = 'M497 613Q435 666 414 684C379 700 354 696 352 751Q346 752 346 762Q334 763 335 783L320 805Q316 814 325 824'+leftHand+'Q383 866 396 856L431 816Q460 816 490 746L473 728L496 666Z';

// The face is slightly turned. Preserve the original iris artwork, including its
// reflections, and clip it to each eye's own asymmetric opening.
const eyes = [
  {
    opening:'M449 458 C450 428 476 404 505 405 Q544 405 550 448 Q552 473 535 481 Q489 498 461 482 Q450 476 449 458Z',
    iris:'M469 454C466 434 481 408 507 408C534 408 549 429 548 454Q548 475 535 481L496 490C478 488 469 471 469 454Z',
    lid:'M406 437Q431 440 443 405L454 406C473 388 513 381 542 406L554 427Q565 486 509 491L476 495Q439 482 432 454Z',
    smile:'M436 451Q465 412 523 447Q477 426 447 458Z',
  },
  {
    opening:'M628 445 Q631 393 671 394 C699 394 726 414 725 449 Q721 479 681 477 L642 473 Q628 466 628 445Z',
    iris:'M631 440C632 411 648 397 669 397C693 397 708 418 707 444Q706 469 685 476L645 473Q630 464 631 440Z',
    lid:'M626 413Q658 355 717 392L730 389L754 415Q744 424 738 438Q734 481 686 481L639 477Q615 462 626 413Z',
    smile:'M649 437Q694 399 737 432L727 439Q689 414 649 437Z',
  },
];
export function Sticker({id}:{id:string}) {
  const src=art['./stickers/'+id+'.png'];
  return src ? <img className="ll-sticker" src={src} alt=""/> : null;
}

export function Portrait({mood,quiet,full=false,walking=false,large=false}:{mood:string;quiet:boolean;full?:boolean;walking?:boolean;large?:boolean}) {
  const id=useId().replace(/[^a-z0-9]/gi,'');
  const face=useRef<SVGSVGElement>(null);
  const [src,setSrc]=useState(previewArt);
  const [ready,setReady]=useState(false);
  // 小窗与漫步只需缩略图。大窗先沿用完整小图，原图解码后再整体替换。
  useEffect(()=>{
    if(!large)return;
    let active=true;
    const image=new Image();
    image.src=originalArt;
    void image.decode().then(()=>{if(active)setSrc(originalArt);}).catch(()=>{});
    return ()=>{active=false;};
  },[large]);
  const [blink,close]=useState(false);
  useEffect(()=>{
    const motion=matchMedia('(prefers-reduced-motion: reduce)');
    const el=face.current!;
    if(quiet||motion.matches)return;
    let timer=0, frame=0;
    function blinkNow(){
      close(true);
      timer=window.setTimeout(()=>{close(false);timer=window.setTimeout(blinkNow,2600+Math.random()*3600);},130);
    }
    function follow(e:PointerEvent){
      if(el.previousElementSibling?.hasAttribute('data-pose'))return;
      cancelAnimationFrame(frame);
      frame=requestAnimationFrame(()=>{
        const rect=el.getBoundingClientRect();
        const x=e.clientX-rect.left-rect.width/2, y=e.clientY-rect.top-rect.height*(full?.32:.54);
        const d=Math.max(130,Math.hypot(x,y));
        el.style.setProperty('--look','translate('+9*x/d+'px,'+6*y/d+'px)');
      });
    }
    window.addEventListener('pointermove',follow,{passive:true});
    timer=window.setTimeout(blinkNow,2400);
    return ()=>{clearTimeout(timer);close(false);cancelAnimationFrame(frame);el.style.removeProperty('--look');window.removeEventListener('pointermove',follow);};
  },[quiet,full]);
  const pose=quiet?'idle':mood;
  return <span aria-hidden="true" className={'ll-portrait'+(full?' ll-full':'')} data-mood={pose} data-quiet={quiet}>
    {walking && <CelMotion/>}
    <svg ref={face} viewBox={full?'66 0 1026 1358':'196 0 766 766'} width="100%" height="100%" opacity={ready?1:0}>
      <defs>
        <image id={id+'art'} href={src} width="1159" height="1358"
          onLoad={()=>setReady(true)} onError={()=>setSrc(originalArt)}/>
        <clipPath id={id+'head'}><path d={head}/></clipPath>
        <clipPath id={id+'body'}><path d={body}/></clipPath>
        <clipPath id={id+'sleeve'}><path d={sleeve}/></clipPath>
        <clipPath id={id+'other'}><path d={otherSleeve}/></clipPath>
        <clipPath id={id+'legL'}><path d={legLeft}/></clipPath>
        <clipPath id={id+'legR'}><path d={legRight}/></clipPath>
        <clipPath id={id+'bootL'}><path d={bootLeft}/></clipPath>
        <clipPath id={id+'bootR'}><path d={bootRight}/></clipPath>
        {eyes.map((eye,i)=><g key={i}>
          <clipPath id={id+'socket'+i}><path d={eye.opening}/></clipPath>
          <clipPath id={id+'iris'+i}><path d={eye.iris}/></clipPath>
        </g>)}
        <clipPath id={id+'bell'}><path d="M790 323H811L815 349Q833 353 838 390Q838 402 816 406Q807 428 793 406Q759 399 775 378Q776 355 790 350Z"/></clipPath>
      </defs>
      {full && <>
        <g className="ll-leg-l">
          <path fill="#182934" d="M436 1000H557V1070H425Z"/>
          <ellipse cx="494" cy="1159" rx="44" ry="26" fill="#182934"/>
          <use href={'#'+id+'art'} clipPath={'url(#'+id+'legL)'}/>
          <use href={'#'+id+'art'} className="ll-boot" clipPath={'url(#'+id+'bootL)'}/>
        </g>
        <g className="ll-leg-r">
          <path fill="#182934" d="M600 1000H725L735 1070H600Z"/>
          <ellipse cx="666" cy="1159" rx="44" ry="26" fill="#182934"/>
          <use href={'#'+id+'art'} clipPath={'url(#'+id+'legR)'}/>
          <use href={'#'+id+'art'} className="ll-boot" clipPath={'url(#'+id+'bootR)'}/>
        </g>
      </>}
      <g className="ll-torso">
        <path d="M472 673Q480 607 548 597L540 769L484 768Q462 723 472 673Z M691 673Q686 607 620 597L627 769L678 768Q700 723 691 673Z" fill="#fbefdf" stroke="#242041" strokeWidth="5"/>
        <use href={'#'+id+'art'} className="ll-sleeve" clipPath={'url(#'+id+'sleeve)'}/>
        <use href={'#'+id+'art'} className="ll-sleeve-r" clipPath={'url(#'+id+'other)'}/>
        <use href={'#'+id+'art'} clipPath={'url(#'+id+'body)'}/>
        <g className="ll-head">
          <use href={'#'+id+'art'} clipPath={'url(#'+id+'head)'}/>
          <path fill="#e4dffb" d="M786 333L817 331L842 383L811 419L789 419L765 397L766 377Z"/>
          <use href={'#'+id+'art'} className="ll-bell" clipPath={'url(#'+id+'bell)'}/>
          {eyes.map((eye,i)=><g key={i}>
            {blink || pose==='joy' ? <>
              <path d={eye.lid} fill="#fff0eb"/>
              <path d={i===0?'M426 434Q429 452 446 474':'M742 414Q743 432 729 456'}
                stroke="#645078" strokeWidth="4" fill="none" strokeLinecap="round"/>
              <path d={eye.smile} fill="#372442" stroke="#372442" strokeWidth="3" strokeLinejoin="round"/>
            </> : <g clipPath={'url(#'+id+'socket'+i+')'}>
              <path d={eye.opening} fill="#fffdfc" stroke="#fffdfc" strokeWidth="4"/>
              <use href={'#'+id+'art'} className="ll-gaze" clipPath={'url(#'+id+'iris'+i+')'}/>
            </g>}
          </g>)}
          {['think','listen','oops','talk'].includes(pose) && <g transform="translate(598 517)">
            <ellipse rx="40" ry="32" fill="#fff0eb"/>
            {pose==='listen'?<path d="M-23 -2 Q0 18 23 -2" stroke="#bc6260" strokeWidth="5" fill="none"/>:
              <ellipse className={pose==='talk'?'ll-mouth':''} rx="14" ry="13" fill="#fbaca2" stroke="#ac494d" strokeWidth="4"/>}
          </g>}
        </g>
      </g>
    </svg>
    {pose==='think' && <i>···</i>}{pose==='joy' && <i>✦</i>}{pose==='oops' && <i>!</i>}
  </span>;
}
