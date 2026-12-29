import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import {
  SCHEDULE_CODE_CYCLE,
  SCHEDULE_DAY_META,
  ScheduleDayCode,
} from '../types/schedule';

interface DayStatusPickerProps {
  value: ScheduleDayCode;
  onChange: (nextCode: ScheduleDayCode) => void;
  variant?: 'matrix' | 'matrix-sm' | 'matrix-dense' | 'calendar';
  dayLabel?: string;
  isToday?: boolean;
  title?: string;
  ariaLabel?: string;
}

const MENU_WIDTH = 184;
const MENU_ESTIMATED_HEIGHT = 232;

export const DayStatusPicker: React.FC<DayStatusPickerProps> = ({
  value,
  onChange,
  variant = 'matrix',
  dayLabel,
  isToday = false,
  title,
  ariaLabel,
}) => {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const meta = SCHEDULE_DAY_META[value];

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUpward = spaceBelow < MENU_ESTIMATED_HEIGHT + 8 && rect.top > MENU_ESTIMATED_HEIGHT + 8;
    const top = openUpward
      ? Math.max(8, rect.top - MENU_ESTIMATED_HEIGHT - 4)
      : Math.min(window.innerHeight - MENU_ESTIMATED_HEIGHT - 8, rect.bottom + 4);
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - MENU_WIDTH - 8));
    setCoords({ top, left });
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (
        target &&
        (triggerRef.current?.contains(target) || menuRef.current?.contains(target))
      ) {
        return;
      }
      setOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    const handleScrollOrResize = (event: Event) => {
      if (
        event.type === 'scroll' &&
        menuRef.current &&
        event.target instanceof Node &&
        menuRef.current.contains(event.target)
      ) {
        return;
      }
      setOpen(false);
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);

    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [open]);

  const handleSelect = (code: ScheduleDayCode) => {
    setOpen(false);
    if (code !== value) {
      onChange(code);
    }
  };

  const menuNode =
    open && coords
      ? createPortal(
          <div
            ref={menuRef}
            role="listbox"
            aria-label={ariaLabel || 'Selecionar status do dia'}
            style={{ top: `${coords.top}px`, left: `${coords.left}px`, width: `${MENU_WIDTH}px` }}
            className="fixed z-[100] rounded-lg border border-slate-200 bg-white py-1 shadow-lg"
          >
            {SCHEDULE_CODE_CYCLE.map((code) => {
              const optionMeta = SCHEDULE_DAY_META[code];
              const isSelected = code === value;
              return (
                <button
                  key={code}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => handleSelect(code)}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs transition-colors ${
                    isSelected
                      ? 'bg-[#143B63]/8 font-semibold text-[#143B63]'
                      : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span
                      className={`h-2.5 w-2.5 rounded-xs shrink-0 ${optionMeta.legendDotClass}`}
                    />
                    <span className="font-mono text-[11px] font-bold w-5 shrink-0 text-slate-900">
                      {code}
                    </span>
                    <span className="truncate">{optionMeta.label}</span>
                  </span>
                  {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-[#143B63]" />}
                </button>
              );
            })}
          </div>,
          document.body
        )
      : null;

  if (variant === 'calendar') {
    return (
      <>
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label={ariaLabel}
          title={title}
          className={`group min-h-14 sm:min-h-[4.5rem] w-full p-1.5 sm:p-2 flex flex-col justify-between text-left transition-colors hover:brightness-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#143B63] ${
            meta.cellBg
          } ${
            open
              ? 'ring-2 ring-inset ring-[#143B63]'
              : isToday
                ? 'ring-2 ring-inset ring-[#143B63]/70'
                : ''
          }`}
        >
          <div className="flex items-center justify-between gap-0.5 w-full">
            <span
              className={`font-mono text-xs font-semibold tabular-nums ${
                isToday ? 'text-[#143B63]' : 'text-slate-900'
              }`}
            >
              {dayLabel}
            </span>
            <span className="inline-flex items-center gap-0.5">
              {isToday && (
                <span className="hidden sm:inline text-[10px] font-semibold tracking-wide text-[#143B63]">
                  Hoje
                </span>
              )}
              <ChevronDown className="h-3 w-3 text-slate-400 opacity-60 group-hover:opacity-100 transition-opacity" />
            </span>
          </div>

          <div className="mt-1.5">
            <span className={`inline-block text-[10px] sm:text-[11px] leading-tight ${meta.badgeClass}`}>
              <span className="sm:hidden">{meta.shortLabel}</span>
              <span className="hidden sm:inline">{codeLabelForCalendar(value)}</span>
            </span>
          </div>
        </button>
        {menuNode}
      </>
    );
  }

  const sizeClass =
    variant === 'matrix-dense'
      ? 'h-[22px] w-[23px] text-[10px] leading-none rounded-[4px]'
      : variant === 'matrix-sm'
        ? 'h-6 w-6 text-[10px] rounded'
        : 'h-7 w-7 text-[11px] rounded';

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        title={title}
        className={`${sizeClass} border font-mono font-semibold transition-colors ${
          meta.matrixBtnClass
        } ${open ? 'ring-2 ring-[#143B63] ring-offset-1' : ''}`}
      >
        {value}
      </button>
      {menuNode}
    </>
  );
};

function codeLabelForCalendar(code: ScheduleDayCode): string {
  if (code === 'BH') return 'BH';
  return SCHEDULE_DAY_META[code].label;
}
