'use client';

import { motion, type MotionValue, useMotionTemplate, useReducedMotion } from 'motion/react';
import { cn } from '@/lib/utils';

interface MicroFeedbackProps {
  x: MotionValue<number>;
  y: MotionValue<number>;
  text: string;
  visible?: boolean;
  className?: string;
}

export function MicroFeedback({ x, y, text, visible = true, className }: MicroFeedbackProps) {
  const shouldReduceMotion = useReducedMotion();
  const left = useMotionTemplate`${x}%`;
  const top = useMotionTemplate`${y}%`;
  const isVisible = visible && text.trim().length > 0;

  return (
    <motion.div
      className={cn(
        'pointer-events-none absolute z-30 -translate-x-1/2 -translate-y-full',
        className,
      )}
      style={{ left, top }}
      initial={false}
      animate={
        isVisible
          ? shouldReduceMotion
            ? { opacity: 1, y: 0 }
            : { opacity: 1, y: [0, -4, 0] }
          : { opacity: 0, y: shouldReduceMotion ? 0 : 6 }
      }
      transition={
        shouldReduceMotion
          ? { duration: 0 }
          : { opacity: { duration: 0.2 }, y: { duration: 2.6, repeat: Infinity, ease: 'easeInOut' } }
      }
      aria-hidden="true"
    >
      <div className="flex flex-col items-center">
        <div className="rounded-sm border border-white/25 bg-black px-4 py-2 text-mono-label text-[11px] text-white">
          {text}
        </div>
        <div className="h-4 w-px bg-white/40" />
      </div>
    </motion.div>
  );
}
