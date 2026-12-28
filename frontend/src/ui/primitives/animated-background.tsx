// Adapted from ibelick/motion-primitives 120f64f (MIT). See public/licenses/motion-primitives.txt.

import {useMotionAllowed} from '../../features/lingling/motion';
import { AnimatePresence, Transition, motion } from 'motion/react';
import {
  Children,
  cloneElement,
  ReactElement,

  useId,
} from 'react';

export type AnimatedBackgroundProps = {
  children:
    | ReactElement<{ 'data-id': string }>[]
    | ReactElement<{ 'data-id': string }>;
  value?: string;
  className?: string;
  transition?: Transition;

};

export function AnimatedBackground({
  children,
  value: activeId,

  className,
  transition,

}: AnimatedBackgroundProps) {
  const uniqueId = useId();
  const enabled = useMotionAllowed(false);
  return Children.map(children, (child: ReactElement<{'data-id': string; 'data-checked'?: string; children?: React.ReactNode}>) => {
    const id = child.props['data-id'];
    // Selection belongs to the URL or native button, including keyboard and history.
    return cloneElement(child, {
        key: id,
        'data-checked': activeId === id ? 'true' : 'false',
      },
      <>
        {enabled ? <AnimatePresence initial={false}>
          {activeId === id && <motion.span aria-hidden="true"
            layoutId={`background-${uniqueId}`}
            className={className}
            transition={transition ?? {type:'tween',duration:0.22,ease:[.22,.75,.2,1]}}
            initial={{opacity:1}} animate={{opacity:1}} exit={{opacity:0,transition:{duration:.09}}}
          />}
        </AnimatePresence> : activeId === id && <span aria-hidden="true" className={className}/>}
        {child.props.children}
      </>
    );
  });
}
