'use client';

import { cn } from '@/lib/utils';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { useTranslations } from 'next-intl';

interface SuccessOverlayProps {
  show: boolean;
  letter: string;
}

export function SuccessOverlay({ show, letter }: SuccessOverlayProps) {
  const t = useTranslations('workspace.practice');
  const shouldReduceMotion = useReducedMotion();
  const isWord = letter.length > 1;

  return (
    <AnimatePresence>
      {show && (
        <motion.div
          role="status"
          aria-live="polite"
          className={cn(
            'pointer-events-none absolute inset-0 z-50 flex items-center justify-center overflow-hidden',
            isWord && 'bg-cohere-primary/65 backdrop-blur-[2px] px-6',
          )}
          initial={shouldReduceMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: shouldReduceMotion ? 0 : 0.3 }}
        >
          {!shouldReduceMotion && (
            <motion.div
              aria-hidden="true"
              initial={{ scale: 0.8, opacity: 0 }}
              animate={{ scale: 2, opacity: [0, 1, 0] }}
              transition={{ duration: 0.8 }}
              className="absolute inset-x-0 h-1 z-0 bg-white"
            />
          )}

          <div className="relative">
            <motion.p
              initial={shouldReduceMotion ? false : { scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: shouldReduceMotion ? 1 : 1.1, opacity: 0 }}
              transition={shouldReduceMotion ? { duration: 0 } : { duration: 0.4, type: 'spring', bounce: 0.2 }}
              className={cn(
                'relative z-10 select-none text-center font-display font-normal text-white',
                isWord
                  ? 'max-w-[90%] text-4xl leading-tight sm:text-5xl md:text-6xl'
                  : 'text-[12rem] md:text-[20rem]',
              )}
            >
              {letter}
            </motion.p>
            
            <motion.div
              aria-hidden="true"
              initial={shouldReduceMotion ? false : { scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={{ duration: shouldReduceMotion ? 0 : 0.3 }}
              className="absolute -bottom-6 left-0 h-1 w-full origin-left bg-white"
            />
            <motion.p 
              initial={shouldReduceMotion ? false : { opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: shouldReduceMotion ? 0 : 0.25 }}
              className="absolute -bottom-16 left-0 right-0 text-center text-mono-label text-[12px] text-white"
            >
              {t('mastered')}
            </motion.p>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
