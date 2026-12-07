'use client';

import { cn } from '@/lib/utils';
import { useTranslations } from 'next-intl';

interface PracticeSummaryItem {
  attempts: number;
  correct: number;
}

interface GenericPracticeStats {
  totalAttempts: number;
  correctAttempts: number;
  currentStreak: number;
  bestStreak: number;
  byLetter?: Record<string, PracticeSummaryItem>;
  byWord?: Record<string, PracticeSummaryItem>;
}

interface StatsDrawerProps {
  open: boolean;
  stats: GenericPracticeStats;
  weakLetters: string[];
  target: string;
}

export function StatsDrawer({ open, stats, weakLetters, target }: StatsDrawerProps) {
  const t = useTranslations('workspace.practice');
  const breakdown = stats.byLetter ?? stats.byWord ?? {};
  const accuracy = stats.totalAttempts === 0
    ? 0
    : Math.round((stats.correctAttempts / stats.totalAttempts) * 100);

  return (
    <div
      className={cn(
        'shrink-0 overflow-hidden transition-[max-height,opacity] duration-300 ease-out',
        open ? 'max-h-72 opacity-100' : 'max-h-0 opacity-0',
      )}
    >
      <div className="rounded-sm border border-cohere-hairline bg-cohere-canvas p-5">
        <div className="mb-4 flex items-center justify-between">
          <p className="text-mono-label text-[12px] text-cohere-slate">{t('analyticsEngine')}</p>
          <div className="flex h-1 w-32 overflow-hidden bg-cohere-hairline">
             <div 
               className="h-full w-full origin-left bg-cohere-green transition-transform duration-500 dark:bg-emerald-400" 
               style={{ transform: `scaleX(${Math.max(0, Math.min(1, accuracy / 100))})` }}
             />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          {(
            [
              { label: t('precision'), value: `${accuracy}%`, color: 'text-cohere-green dark:text-emerald-300' as const },
              { label: t('samples'), value: stats.totalAttempts, color: undefined },
              { label: t('momentum'), value: stats.currentStreak, color: 'text-[var(--color-accent-text)]' as const },
              { label: t('record'), value: stats.bestStreak, color: undefined },
            ]
          ).map(({ label, value, color }) => (
            <div
              key={label}
              className="rounded-sm border border-cohere-hairline bg-cohere-stone p-4"
            >
              <p className="mb-2 text-[12px] text-cohere-slate">{label}</p>
              <p className={cn('text-2xl tabular-nums', color ?? 'text-cohere-ink')}>{value}</p>
            </div>
          ))}
        </div>

        {weakLetters.length > 0 && (
          <div className="mt-5 border-t border-cohere-hairline pt-5">
            <p className="mb-3 text-mono-label text-[11px] text-cohere-slate">{t('optimizationQueue')}</p>
            <div className="flex flex-wrap gap-2">
              {weakLetters.map((item) => {
                const s = breakdown[item] ?? { attempts: 0, correct: 0 };
                const pct = s.attempts === 0 ? 0 : Math.round((s.correct / s.attempts) * 100);
                return (
                  <div
                    key={item}
                    className={cn(
                      'rounded-[30px] border px-3 py-1 text-[12px] tabular-nums',
                      item.length === 1 && 'uppercase',
                      item === target
                        ? 'border-cohere-green bg-cohere-pale-green text-cohere-green dark:border-emerald-400/40 dark:bg-emerald-950/70 dark:text-emerald-300'
                        : 'border-cohere-hairline bg-cohere-canvas text-cohere-slate',
                    )}
                  >
                   {item} <span className="ml-1 opacity-80">{pct}%</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
