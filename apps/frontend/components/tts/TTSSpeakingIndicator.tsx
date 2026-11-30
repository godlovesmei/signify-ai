'use client';

import { cn } from '@/lib/utils';
import { motion, useReducedMotion } from 'motion/react';

export interface TTSSpeakingIndicatorProps {
  active: boolean;
  className?: string;
}

export default function TTSSpeakingIndicator({ active, className }: TTSSpeakingIndicatorProps) {
  const bars = [0, 1, 2, 3];
  const shouldReduceMotion = useReducedMotion();

  return (
    <span
      aria-hidden="true"
      className={cn('flex items-center gap-[3px] h-4', className)}
    >
      {bars.map((i) => (
        <motion.span
          key={i}
          animate={
            active && !shouldReduceMotion
              ? { scaleY: [0.25, 1, 0.5, 0.875, 0.25] }
              : { scaleY: active ? 0.6 : 0.25 }
          }
          transition={
            active && !shouldReduceMotion
              ? {
                  duration: 1.2,
                  repeat: Infinity,
                  delay: i * 0.15,
                  ease: 'easeInOut',
                }
              : { duration: 0 }
          }
          className="h-4 w-[3px] origin-center rounded-full bg-current"
        />
      ))}
    </span>
  );
}
