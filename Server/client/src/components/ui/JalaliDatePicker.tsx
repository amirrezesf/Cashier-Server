import { useEffect, useRef, useState } from 'react';
import { Button, Input } from 'glisse';
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  JALALI_MONTH_NAMES,
  JALALI_WEEKDAYS_SHORT,
  isoToJalali,
  jalaliMonthLength,
  jalaliMonthStartWeekday,
  jalaliToIsoDate,
  parseJalaliInput,
  todayIsoDate,
} from '../../../../shared/jalali.ts';
import { toPersianDigits } from '../../../../shared/normalize.ts';

interface JalaliDatePickerProps {
  value: string; // ISO YYYY-MM-DD
  onChange: (isoDate: string) => void;
  label?: string;
  placeholder?: string;
  disabled?: boolean;
}

export function JalaliDatePicker({
  value,
  onChange,
  label,
  placeholder = '۱۴۰۵/۰۱/۰۱',
  disabled = false,
}: JalaliDatePickerProps) {
  const initialJ = isoToJalali(value || todayIsoDate());
  const [open, setOpen] = useState(false);
  const [viewYear, setViewYear] = useState(initialJ.jy);
  const [viewMonth, setViewMonth] = useState(initialJ.jm);
  const [textVal, setTextVal] = useState(
    value ? `${initialJ.jy}/${String(initialJ.jm).padStart(2, '0')}/${String(initialJ.jd).padStart(2, '0')}` : ''
  );
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!value) {
      setTextVal('');
      return;
    }
    const j = isoToJalali(value);
    setTextVal(`${j.jy}/${String(j.jm).padStart(2, '0')}/${String(j.jd).padStart(2, '0')}`);
    setViewYear(j.jy);
    setViewMonth(j.jm);
  }, [value]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [open]);

  const selectedJ = value ? isoToJalali(value) : null;
  const daysInMonth = jalaliMonthLength(viewYear, viewMonth);
  const startOffset = jalaliMonthStartWeekday(viewYear, viewMonth);

  const prevMonth = () => {
    if (viewMonth === 1) {
      setViewMonth(12);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (viewMonth === 12) {
      setViewMonth(1);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const selectDay = (day: number) => {
    const iso = jalaliToIsoDate(viewYear, viewMonth, day);
    onChange(iso);
    setOpen(false);
  };

  const handleTextChange = (v: string) => {
    setTextVal(v);
    const parsed = parseJalaliInput(v);
    if (parsed) {
      onChange(parsed);
    }
  };

  const cells: Array<number | null> = [];
  for (let i = 0; i < startOffset; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);

  return (
    <div ref={containerRef} className="relative">
      {label && <div className="mb-1.5 text-xs font-medium text-[var(--lg-muted)]">{label}</div>}
      <div className="flex items-center gap-1.5">
        <div className="flex-1">
          <Input
            value={textVal}
            onValueChange={handleTextChange}
            placeholder={placeholder}
            disabled={disabled}
            dir="ltr"
            className="text-right tabular-nums"
            icon={<Calendar className="h-4 w-4" />}
            onFocus={() => !disabled && setOpen(true)}
          />
        </div>
      </div>

      {open && (
        <div className="absolute right-0 top-full z-50 mt-2 w-[276px] max-w-[calc(100vw-24px)] rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-3 shadow-[0_14px_38px_rgba(0,0,0,0.18)]">
          <div className="mb-3 flex items-center justify-between">
            <Button variant="glass" size="sm" onClick={prevMonth} aria-label="ماه قبل" icon={<ChevronRight className="h-4 w-4" />} />
            <div className="text-sm font-semibold tabular-nums">
              {JALALI_MONTH_NAMES[viewMonth - 1]} {toPersianDigits(viewYear)}
            </div>
            <Button variant="glass" size="sm" onClick={nextMonth} aria-label="ماه بعد" icon={<ChevronLeft className="h-4 w-4" />} />
          </div>

          <div className="mb-1 grid grid-cols-7 gap-1 text-center text-[12px] font-medium text-[var(--lg-muted)]">
            {JALALI_WEEKDAYS_SHORT.map((w) => (
              <div key={w} className="py-1">
                {w}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1 text-center">
            {cells.map((day, idx) => {
              if (day === null) return <div key={`e-${idx}`} />;
              const isSelected =
                selectedJ &&
                selectedJ.jy === viewYear &&
                selectedJ.jm === viewMonth &&
                selectedJ.jd === day;
              return (
                <button
                  key={day}
                  type="button"
                  onClick={() => selectDay(day)}
                  className={`h-8 w-8 mx-auto rounded-lg text-xs font-medium tabular-nums transition-colors cursor-pointer ${
 isSelected
 ? 'bg-[var(--lg-fill)] text-white'
 : 'text-[var(--lg-foreground)] hover:bg-[var(--app-surface-subtle)]'
 }`}
                >
                  {toPersianDigits(day)}
                </button>
              );
            })}
          </div>

          <div className="mt-3 flex items-center justify-between border-t border-[var(--lg-separator)] pt-2">
            <Button
              variant="glass"
              size="sm"
              onClick={() => {
                onChange(todayIsoDate());
                setOpen(false);
              }}
            >
              امروز
            </Button>
            <Button variant="glass" size="sm" onClick={() => setOpen(false)}>
              بستن
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
