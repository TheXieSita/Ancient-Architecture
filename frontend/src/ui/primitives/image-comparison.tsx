// Adapted from ibelick/motion-primitives 120f64f (MIT). See public/licenses/motion-primitives.txt.

import { useState, createContext, useContext } from 'react';
import {
  motion,
  MotionValue,

  useMotionValue,

  useTransform,
} from 'motion/react';

const ImageComparisonContext = createContext<
  | {
      sliderPosition: number;
      setSliderPosition: (pos: number) => void;
      motionSliderPosition: MotionValue<number>;
    }
  | undefined
>(undefined);

export type ImageComparisonProps = {
  children: React.ReactNode;
  className?: string;
};

function ImageComparison({children, className}: ImageComparisonProps) {
  // Keep the mask registered exactly under a captured pointer. No spring on evidence.
  const motionSliderPosition = useMotionValue(50);
  const [sliderPosition, setPosition] = useState(50);
  const setSliderPosition=(value:number)=>{
    const position=Math.min(100,Math.max(0,value));
    motionSliderPosition.set(position);
    setPosition(position);
  };
  function handleDrag(e:React.PointerEvent<HTMLDivElement>){
    const rect=e.currentTarget.getBoundingClientRect();
    setSliderPosition(100*(e.clientX-rect.left)/rect.width);
  }
  return <ImageComparisonContext.Provider value={{ sliderPosition, setSliderPosition, motionSliderPosition }}>
    <div className={className} style={{touchAction:'pan-y'}}
      onPointerDown={e=>{if(!e.isPrimary||e.button!==0)return; e.currentTarget.setPointerCapture(e.pointerId);handleDrag(e);}}
      onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))handleDrag(e);}}
      onPointerCancel={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);}}>
      {children}
    </div>
  </ImageComparisonContext.Provider>;
}

const ImageComparisonImage = ({
  className,
  alt,
  src,
  position,
}: {
  className?: string;
  alt: string;
  src: string;
  position: 'left' | 'right';
}) => {
  const { motionSliderPosition } = useContext(ImageComparisonContext)!;
  const leftClipPath = useTransform(
    motionSliderPosition,
    (value) => `inset(0 0 0 ${value}%)`
  );
  const rightClipPath = useTransform(
    motionSliderPosition,
    (value) => `inset(0 ${100 - value}% 0 0)`
  );

  return (
    <motion.img
      src={src}
      alt={alt}
      className={className} draggable={false}
      style={{
        clipPath: position === 'left' ? rightClipPath : leftClipPath,
      }}
    />
  );
};

const ImageComparisonSlider = ({
  className,
  children,
}: {
  className: string;
  children?: React.ReactNode;
}) => {
  const { motionSliderPosition } = useContext(ImageComparisonContext)!;

  const {sliderPosition, setSliderPosition}=useContext(ImageComparisonContext)!;
  const left = useTransform(motionSliderPosition, (value) => `${value}%`);

  return (
    <motion.div
      className={className} role="slider" tabIndex={0} aria-label="清晰补图显示比例"
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(sliderPosition)}
      aria-valuetext={'左侧清晰补图 '+Math.round(sliderPosition)+'%'}
      onKeyDown={e=>{
        const next:Record<string, number>={Home:0,End:100,ArrowLeft:sliderPosition-5,ArrowRight:sliderPosition+5,ArrowDown:sliderPosition-5,ArrowUp:sliderPosition+5};
        if(Object.hasOwn(next,e.key)){e.preventDefault();setSliderPosition(next[e.key]);}
      }}
      style={{
        left,
      }}
    >
      {children}
    </motion.div>
  );
};

export { ImageComparison, ImageComparisonImage, ImageComparisonSlider };
