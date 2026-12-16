"use client";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowRight, Calendar, ChevronLeft, ChevronRight, X } from "lucide-react";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (y < 1970 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const check = new Date(y, m - 1, d);
  return check.getFullYear() === y && check.getMonth() === m - 1 && check.getDate() === d;
}

function toIsoDate(year: number, monthIndex: number, day: number): string {
  const dt = new Date(year, monthIndex, day);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const d = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseLocalDate(iso: string): Date | null {
  if (!isValidIsoDate(iso)) return null;
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function todayIsoDate(): string {
  const now = new Date();
  return toIsoDate(now.getFullYear(), now.getMonth(), now.getDate());
}

function shiftIsoDays(iso: string, deltaDays: number): string {
  const dt = parseLocalDate(iso) ?? new Date();
  return toIsoDate(dt.getFullYear(), dt.getMonth(), dt.getDate() + deltaDays);
}

interface CalendarCell {
  iso: string;
  day: number;
  inMonth: boolean;
}

function buildCalendarCells(year: number, monthIndex: number): CalendarCell[] {
  const firstOfMonth = new Date(year, monthIndex, 1);
  // Monday-first grid: Mon=0 .. Sun=6
  const startOffset = (firstOfMonth.getDay() + 6) % 7;
  const cells: CalendarCell[] = [];
  for (let idx = 0; idx < 42; idx += 1) {
    const dt = new Date(year, monthIndex, 1 - startOffset + idx);
    cells.push({
      iso: toIsoDate(dt.getFullYear(), dt.getMonth(), dt.getDate()),
      day: dt.getDate(),
      inMonth: dt.getMonth() === monthIndex && dt.getFullYear() === year,
    });
  }
  return cells;
}

function formatShortDate(iso: string, fmt: Intl.DateTimeFormat): string {
  const dt = parseLocalDate(iso);
  return dt ? fmt.format(dt) : iso;
}

export interface DateRangePickerProps {
  dateFrom: string;
  dateTo: string;
  onChange: (range: { dateFrom: string; dateTo: string }) => void;
  disabled?: boolean;
  align?: "start" | "end";
  id?: string;
  ariaLabel?: string;
  className?: string;
}

export default function DateRangePicker({
  dateFrom,
  dateTo,
  onChange,
  disabled = false,
  align = "start",
  id,
  ariaLabel,
  className = "",
}: DateRangePickerProps) {
  const locale = useLocale();
  const t = useTranslations("workspace.contributions");
  const generatedId = useId();
  const triggerId = id || generatedId;
  const dialogId = triggerId + "-calendar";

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const [open, setOpen] = useState(false);
  const [draftFrom, setDraftFrom] = useState(dateFrom);
  const [draftTo, setDraftTo] = useState(dateTo);
  const [hoveredIso, setHoveredIso] = useState<string | null>(null);
  const [viewMonth, setViewMonth] = useState<{ year: number; month: number }>(() => {
    const initial = parseLocalDate(dateFrom) || parseLocalDate(dateTo) || new Date();
    return { year: initial.getFullYear(), month: initial.getMonth() };
  });

  const shortFmt = useMemo(
    () => new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" }),
    [locale],
  );
  const fullFmt = useMemo(
    () => new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric" }),
    [locale],
  );
  const monthFmt = useMemo(
    () => new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }),
    [locale],
  );
  const weekdayLabels = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(locale, { weekday: "short" });
    // 2024-01-01 was a Monday
    return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(2024, 0, 1 + i)));
  }, [locale]);

  const cells = useMemo(
    () => buildCalendarCells(viewMonth.year, viewMonth.month),
    [viewMonth.year, viewMonth.month],
  );

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
        setHoveredIso(null);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        setHoveredIso(null);
        triggerRef.current?.focus();
      }
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function openPopover() {
    if (disabled) return;
    if (open) {
      setOpen(false);
      setHoveredIso(null);
      return;
    }
    setDraftFrom(dateFrom);
    setDraftTo(dateTo);
    setHoveredIso(null);
    const anchor = parseLocalDate(dateFrom) || parseLocalDate(dateTo) || new Date();
    setViewMonth({ year: anchor.getFullYear(), month: anchor.getMonth() });
    setOpen(true);
  }

  function shiftMonth(delta: number) {
    setViewMonth(current => {
      const next = new Date(current.year, current.month + delta, 1);
      return { year: next.getFullYear(), month: next.getMonth() };
    });
  }

  function commitRange(nextFrom: string, nextTo: string) {
    setDraftFrom(nextFrom);
    setDraftTo(nextTo);
    setHoveredIso(null);
    setOpen(false);
    onChange({ dateFrom: nextFrom, dateTo: nextTo });
  }

  function handleDayClick(iso: string) {
    // Starting a new range or restarting after a completed range
    if (!draftFrom || (draftFrom && draftTo)) {
      setDraftFrom(iso);
      setDraftTo("");
      const parsed = parseLocalDate(iso);
      if (parsed) setViewMonth({ year: parsed.getFullYear(), month: parsed.getMonth() });
      return;
    }
    // Second click completes the range (auto-swap if clicked earlier than draftFrom)
    if (iso < draftFrom) {
      commitRange(iso, draftFrom);
    } else {
      commitRange(draftFrom, iso);
    }
  }

  function applyPreset(daysBack: number) {
    const end = todayIsoDate();
    const start = daysBack === 0 ? end : shiftIsoDays(end, -daysBack);
    commitRange(start, end);
  }

  const hasValue = Boolean(dateFrom || dateTo);
  const triggerSummary = useMemo(() => {
    if (dateFrom && dateTo) {
      return dateFrom === dateTo
        ? formatShortDate(dateFrom, shortFmt)
        : `${formatShortDate(dateFrom, shortFmt)} – ${formatShortDate(dateTo, shortFmt)}`;
    }
    if (dateFrom) return t("dateRangeFromOnly", { from: formatShortDate(dateFrom, shortFmt) });
    if (dateTo) return t("dateRangeToOnly", { to: formatShortDate(dateTo, shortFmt) });
    return t("dateRangePlaceholder");
  }, [dateFrom, dateTo, shortFmt, t]);

  // Compute live highlight endpoints (supports hover preview during 2nd click)
  const previewStart = draftFrom && !draftTo && hoveredIso && hoveredIso < draftFrom ? hoveredIso : draftFrom;
  const previewEnd = draftTo || (draftFrom && hoveredIso ? (hoveredIso < draftFrom ? draftFrom : hoveredIso) : "");
  const todayIso = open ? todayIsoDate() : "";
  const awaitingEnd = Boolean(draftFrom && !draftTo);
  const monthHeading = monthFmt.format(new Date(viewMonth.year, viewMonth.month, 1));

  return (
    <div ref={containerRef} className={"relative inline-flex max-w-full items-stretch " + className}>
      <div
        className={
          "inline-flex min-h-[44px] w-full items-stretch rounded-sm border bg-cohere-canvas transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--color-focus-ring)] " +
          (hasValue ? "border-cohere-ink/45" : "border-cohere-hairline")
        }
      >
        <button
          ref={triggerRef}
          id={triggerId}
          type="button"
          disabled={disabled}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-controls={open ? dialogId : undefined}
          aria-label={ariaLabel || t("dateRangeFilter")}
          onClick={openPopover}
          className="inline-flex min-w-0 flex-1 items-center gap-2 px-3 py-2 text-left text-sm transition-colors hover:bg-cohere-stone/40 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Calendar className="size-4 shrink-0 text-cohere-body-muted" aria-hidden="true" />
          <span
            className={
              "truncate tabular-nums " +
              (hasValue ? "font-medium text-cohere-ink" : "text-cohere-body-muted")
            }
          >
            {triggerSummary}
          </span>
        </button>
        {hasValue && (
          <button
            type="button"
            disabled={disabled}
            aria-label={t("dateClearAction")}
            onClick={() => commitRange("", "")}
            className="dataset-calendar-clear inline-flex shrink-0 items-center justify-center border-l border-cohere-hairline px-2 text-cohere-body-muted transition-colors hover:bg-cohere-stone/50 hover:text-cohere-ink disabled:cursor-not-allowed disabled:opacity-50"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      {open && (
        <div
          id={dialogId}
          role="dialog"
          aria-label={ariaLabel || t("dateRangeFilter")}
          className={
            "absolute top-full z-40 mt-1.5 w-[min(20.5rem,calc(100vw-2rem))] overscroll-contain rounded-sm border border-cohere-hairline bg-cohere-canvas p-3.5 shadow-lg " +
            (align === "end" ? "left-0 sm:left-auto sm:right-0" : "left-0")
          }
        >
          {/* Quick presets */}
          <div className="mb-3 flex flex-wrap gap-1.5">
            {[
              { label: t("datePresetToday"), days: 0 },
              { label: t("datePreset7d"), days: 6 },
              { label: t("datePreset30d"), days: 29 },
            ].map(preset => (
              <button
                key={preset.days}
                type="button"
                onClick={() => applyPreset(preset.days)}
                className="dataset-calendar-chip rounded-sm border border-cohere-hairline bg-cohere-stone/45 px-2.5 py-1 text-xs text-cohere-ink transition-colors hover:border-cohere-ink/40 hover:bg-cohere-stone"
              >
                {preset.label}
              </button>
            ))}
          </div>

          {/* From -> To summary bar */}
          <div className="mb-3 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 rounded-sm border border-cohere-hairline bg-cohere-stone/35 px-2.5 py-2 text-xs">
            <div className="min-w-0">
              <div className="text-[11px] text-cohere-body-muted">{t("dateFromLabel")}</div>
              <div className={"truncate tabular-nums " + (draftFrom ? "font-medium text-cohere-ink" : "text-cohere-body-muted")}>
                {draftFrom ? formatShortDate(draftFrom, shortFmt) : "—"}
              </div>
            </div>
            <ArrowRight className="size-3.5 shrink-0 text-cohere-body-muted" aria-hidden="true" />
            <div className="min-w-0 text-right">
              <div className="text-[11px] text-cohere-body-muted">{t("dateToLabel")}</div>
              <div className={"truncate tabular-nums " + (draftTo ? "font-medium text-cohere-ink" : "text-cohere-body-muted")}>
                {draftTo ? formatShortDate(draftTo, shortFmt) : "—"}
              </div>
            </div>
          </div>

          {/* Month navigation */}
          <div className="mb-2 flex items-center justify-between gap-2">
            <button
              type="button"
              aria-label={t("datePrevMonth")}
              onClick={() => shiftMonth(-1)}
              className="dataset-calendar-nav inline-flex items-center justify-center rounded-sm border border-cohere-hairline bg-cohere-canvas text-cohere-ink transition-colors hover:bg-cohere-stone/60"
            >
              <ChevronLeft className="size-4" aria-hidden="true" />
            </button>
            <div className="text-sm font-medium capitalize text-cohere-ink">{monthHeading}</div>
            <button
              type="button"
              aria-label={t("dateNextMonth")}
              onClick={() => shiftMonth(1)}
              className="dataset-calendar-nav inline-flex items-center justify-center rounded-sm border border-cohere-hairline bg-cohere-canvas text-cohere-ink transition-colors hover:bg-cohere-stone/60"
            >
              <ChevronRight className="size-4" aria-hidden="true" />
            </button>
          </div>

          {/* Weekday headers */}
          <div className="mb-1 grid grid-cols-7 text-center text-[11px] font-medium text-cohere-body-muted">
            {weekdayLabels.map((label, idx) => (
              <div key={idx} className="py-1">{label}</div>
            ))}
          </div>

          {/* Mini calendar 7x6 grid */}
          <div
            className="dataset-calendar-grid grid grid-cols-7 gap-y-0.5"
            onMouseLeave={() => setHoveredIso(null)}
          >
            {cells.map(cell => {
              const isStart = Boolean(previewStart && cell.iso === previewStart);
              const isEnd = Boolean(previewEnd && cell.iso === previewEnd);
              const isSelected = isStart || isEnd;
              const isInRange = Boolean(
                previewStart && previewEnd && cell.iso > previewStart && cell.iso < previewEnd,
              );
              const isToday = cell.iso === todayIso;
              const dt = parseLocalDate(cell.iso);
              const ariaDay = dt ? fullFmt.format(dt) : cell.iso;

              let cellClasses =
                "relative flex items-center justify-center text-xs tabular-nums transition-colors ";
              if (isSelected) {
                cellClasses += "rounded-sm bg-cohere-ink font-medium text-cohere-canvas ";
              } else if (isInRange) {
                cellClasses += "bg-cohere-stone text-cohere-ink ";
              } else if (cell.inMonth) {
                cellClasses += "rounded-sm text-cohere-ink hover:bg-cohere-stone/70 ";
              } else {
                cellClasses += "rounded-sm text-cohere-body-muted/45 hover:bg-cohere-stone/40 ";
              }
              if (isToday && !isSelected) {
                cellClasses += "ring-1 ring-inset ring-cohere-ink/40 font-medium ";
              }

              return (
                <button
                  key={cell.iso}
                  type="button"
                  data-date={cell.iso}
                  aria-label={ariaDay}
                  aria-pressed={isSelected}
                  onMouseEnter={() => { if (awaitingEnd) setHoveredIso(cell.iso); }}
                  onClick={() => handleDayClick(cell.iso)}
                  className={cellClasses}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>

          {awaitingEnd && (
            <p className="mt-2.5 text-[11px] leading-4 text-cohere-body-muted">
              {t("datePickEndHint")}
            </p>
          )}

          {/* Footer actions */}
          <div className="mt-3 flex items-center justify-between gap-2 border-t border-cohere-hairline pt-2.5">
            <button
              type="button"
              disabled={!hasValue && !draftFrom && !draftTo}
              onClick={() => commitRange("", "")}
              className="dataset-calendar-chip rounded-sm px-2 py-1 text-xs text-cohere-body-muted transition-colors hover:bg-cohere-stone/60 hover:text-cohere-ink disabled:cursor-not-allowed disabled:opacity-40"
            >
              {t("dateClearAction")}
            </button>
            {awaitingEnd && (
              <button
                type="button"
                onClick={() => commitRange(draftFrom, "")}
                className="dataset-calendar-chip rounded-sm bg-cohere-ink px-3 py-1 text-xs font-medium text-cohere-canvas transition-opacity hover:opacity-90"
              >
                {t("dateApplyAction")}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
