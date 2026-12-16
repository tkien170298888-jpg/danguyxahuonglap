import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Clock,
  Layers,
  TrendingUp,
} from 'lucide-react';

export type CardAccent = 'crimson' | 'amber' | 'blue' | 'green' | 'slate';

interface RippleItem {
  id: number;
  x: number;
  y: number;
  size: number;
}

const ACCENT_STYLES: Record<
  CardAccent,
  {
    topBar: string;
    iconBox: string;
    icon: typeof Layers;
    labelText: string;
    valueText: string;
    shareBox: string;
    barFill: string;
    leftAccentBar: string;
    hoverBorder: string;
    hoverBg: string;
    activeBorder: string;
    activeRing: string;
    activeBg: string;
    chevronHover: string;
    rippleColor: string;
  }
> = {
  crimson: {
    topBar: 'bg-gradient-to-r from-[#991B1B] via-[#DC2626] to-[#F59E0B]',
    iconBox:
      'bg-[#FFF5F5] border-[#F3C1C1] text-[#991B1B] shadow-[0_1px_2px_rgba(153,27,27,0.06)]',
    icon: AlertTriangle,
    labelText: 'text-[#991B1B]',
    valueText: 'text-[#09090B]',
    shareBox: 'bg-[#FEF2F2] text-[#991B1B] border-[#F5C2C2]',
    barFill: 'bg-gradient-to-r from-[#B91C1C] to-[#DC2626]',
    leftAccentBar: 'bg-[#B91C1C]',
    hoverBorder: 'hover:border-[#B91C1C]/70',
    hoverBg: 'hover:bg-[#FEF2F2]/55',
    activeBorder: 'border-[#991B1B]',
    activeRing: 'ring-2 ring-[#991B1B]/20',
    activeBg: 'bg-[#FEF2F2]/75',
    chevronHover: 'group-hover:text-[#991B1B]',
    rippleColor: 'rgba(185, 28, 28, 0.22)',
  },
  amber: {
    topBar: 'bg-gradient-to-r from-[#B45309] via-[#D97706] to-[#FBBF24]',
    iconBox:
      'bg-[#FFFBEB] border-[#F5D08A] text-[#92400E] shadow-[0_1px_2px_rgba(180,83,9,0.06)]',
    icon: Clock,
    labelText: 'text-[#92400E]',
    valueText: 'text-[#09090B]',
    shareBox: 'bg-[#FFFBEB] text-[#92400E] border-[#F6D28B]',
    barFill: 'bg-gradient-to-r from-[#D97706] to-[#F59E0B]',
    leftAccentBar: 'bg-[#D97706]',
    hoverBorder: 'hover:border-[#D97706]/75',
    hoverBg: 'hover:bg-[#FFFBEB]/70',
    activeBorder: 'border-[#B45309]',
    activeRing: 'ring-2 ring-[#D97706]/25',
    activeBg: 'bg-[#FFFBEB]/85',
    chevronHover: 'group-hover:text-[#92400E]',
    rippleColor: 'rgba(217, 119, 6, 0.22)',
  },
  blue: {
    topBar: 'bg-gradient-to-r from-[#1D4ED8] via-[#2563EB] to-[#38BDF8]',
    iconBox:
      'bg-[#EFF6FF] border-[#BFDBFE] text-[#1E40AF] shadow-[0_1px_2px_rgba(29,78,216,0.06)]',
    icon: TrendingUp,
    labelText: 'text-[#1E40AF]',
    valueText: 'text-[#09090B]',
    shareBox: 'bg-[#EFF6FF] text-[#1E40AF] border-[#BFDBFE]',
    barFill: 'bg-gradient-to-r from-[#1D4ED8] to-[#2563EB]',
    leftAccentBar: 'bg-[#2563EB]',
    hoverBorder: 'hover:border-[#2563EB]/75',
    hoverBg: 'hover:bg-[#EFF6FF]/70',
    activeBorder: 'border-[#1E40AF]',
    activeRing: 'ring-2 ring-[#2563EB]/20',
    activeBg: 'bg-[#EFF6FF]/85',
    chevronHover: 'group-hover:text-[#1E40AF]',
    rippleColor: 'rgba(37, 99, 235, 0.2)',
  },
  green: {
    topBar: 'bg-gradient-to-r from-[#166534] via-[#15803D] to-[#22C55E]',
    iconBox:
      'bg-[#F0FDF4] border-[#A7E9BF] text-[#166534] shadow-[0_1px_2px_rgba(22,101,52,0.06)]',
    icon: CheckCircle2,
    labelText: 'text-[#166534]',
    valueText: 'text-[#09090B]',
    shareBox: 'bg-[#F0FDF4] text-[#166534] border-[#BBF7D0]',
    barFill: 'bg-gradient-to-r from-[#15803D] to-[#16A34A]',
    leftAccentBar: 'bg-[#15803D]',
    hoverBorder: 'hover:border-[#15803D]/75',
    hoverBg: 'hover:bg-[#F0FDF4]/70',
    activeBorder: 'border-[#166534]',
    activeRing: 'ring-2 ring-[#15803D]/20',
    activeBg: 'bg-[#F0FDF4]/85',
    chevronHover: 'group-hover:text-[#166534]',
    rippleColor: 'rgba(21, 128, 61, 0.2)',
  },
  slate: {
    topBar: 'bg-gradient-to-r from-[#1E293B] via-[#334155] to-[#64748B]',
    iconBox:
      'bg-[#F8FAFC] border-[#CBD5E1] text-[#1E293B] shadow-[0_1px_2px_rgba(15,23,42,0.04)]',
    icon: Layers,
    labelText: 'text-[#1E293B]',
    valueText: 'text-[#09090B]',
    shareBox: 'bg-[#F1F5F9] text-[#1E293B] border-[#CBD5E1]',
    barFill: 'bg-[#334155]',
    leftAccentBar: 'bg-[#475569]',
    hoverBorder: 'hover:border-[#475569]',
    hoverBg: 'hover:bg-[#F8FAFC]',
    activeBorder: 'border-[#09090B]',
    activeRing: 'ring-2 ring-[#09090B]/15',
    activeBg: 'bg-[#F8FAFC]',
    chevronHover: 'group-hover:text-[#09090B]',
    rippleColor: 'rgba(51, 65, 85, 0.18)',
  },
};

function useCardRipple() {
  const [ripples, setRipples] = useState<RippleItem[]>([]);
  const [popping, setPopping] = useState(false);
  const idRef = useRef(0);
  const timersRef = useRef<number[]>([]);

  useEffect(() => {
    return () => {
      for (const timer of timersRef.current) {
        window.clearTimeout(timer);
      }
      timersRef.current = [];
    };
  }, []);

  const triggerRipple = useCallback(
    (el: HTMLElement, clientX?: number, clientY?: number) => {
      const rect = el.getBoundingClientRect();
      const size = Math.max(rect.width, rect.height) * 2.15;
      const x = typeof clientX === 'number' && clientX > 0 ? clientX - rect.left : rect.width / 2;
      const y = typeof clientY === 'number' && clientY > 0 ? clientY - rect.top : rect.height / 2;
      const id = ++idRef.current;

      setRipples((prev) => [...prev.slice(-3), { id, x, y, size }]);
      setPopping(false);
      window.requestAnimationFrame(() => setPopping(true));

      const rippleTimer = window.setTimeout(() => {
        setRipples((prev) => prev.filter((item) => item.id !== id));
      }, 460);
      const popTimer = window.setTimeout(() => {
        setPopping(false);
      }, 270);

      timersRef.current.push(rippleTimer, popTimer);
    },
    []
  );

  return { ripples, popping, triggerRipple };
}

interface MetricCardProps {
  label: string;
  value: React.ReactNode;
  accent?: CardAccent;
  valueTone?: 'default' | 'accent';
  shareText?: string;
  sharePercent?: number;
  sublabel?: React.ReactNode;
  active?: boolean;
  onClick?: () => void;
  ariaLabel?: string;
  className?: string;
}

export function MetricCard({
  label,
  value,
  accent = 'slate',
  valueTone = 'default',
  shareText,
  sharePercent,
  sublabel,
  active = false,
  onClick,
  ariaLabel,
  className = '',
}: MetricCardProps) {
  const style = ACCENT_STYLES[accent];
  const AccentIcon = style.icon;
  const { ripples, popping, triggerRipple } = useCardRipple();
  const isInteractive = Boolean(onClick);
  const clampedPct =
    typeof sharePercent === 'number' ? Math.max(0, Math.min(100, sharePercent)) : null;

  const valueColorClass =
    valueTone === 'accent' ? style.labelText : style.valueText;

  const content = (
    <>
      {/* Top crisp semantic accent bar */}
      <span
        aria-hidden="true"
        className={`absolute inset-x-0 top-0 h-[3.5px] ${style.topBar}`}
      />

      {/* Pointer-originating click ripple waves */}
      {ripples.map((r) => (
        <span
          key={r.id}
          aria-hidden="true"
          className="card-ripple-dot"
          style={{
            left: r.x,
            top: r.y,
            width: r.size,
            height: r.size,
            backgroundColor: style.rippleColor,
          }}
        />
      ))}

      <div className="relative z-10 flex flex-col h-full justify-between">
        <div>
          <div className="flex items-start justify-between gap-1.5 sm:gap-2.5">
            <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
              <span
                aria-hidden="true"
                className={`w-7 h-7 sm:w-8 sm:h-8 rounded-lg border flex items-center justify-center shrink-0 ${style.iconBox}`}
              >
                <AccentIcon className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </span>
              <span className={`text-[12.5px] sm:text-[14px] font-bold leading-snug line-clamp-2 ${style.labelText}`}>
                {label}
              </span>
            </div>
            {isInteractive && (
              <ChevronRight
                className={`w-4 h-4 text-[#475569] shrink-0 mt-0.5 sm:mt-1 transition-transform duration-150 group-hover:translate-x-[3px] ${style.chevronHover}`}
                aria-hidden="true"
              />
            )}
          </div>

          <div className="mt-2.5 sm:mt-3.5 flex items-baseline justify-between gap-1.5 sm:gap-2 flex-wrap">
            <span
              className={`font-mono text-[24px] sm:text-[30px] leading-none font-extrabold tracking-tight tabular-nums ${valueColorClass}`}
            >
              {value}
            </span>
            {shareText && (
              <span
                className={`inline-flex items-center px-1.5 sm:px-2 py-0.5 rounded-md border text-[11px] sm:text-xs font-mono font-bold tabular-nums ${style.shareBox}`}
              >
                {shareText}
              </span>
            )}
          </div>
        </div>

        <div className="mt-2.5 sm:mt-3.5 space-y-1.5 sm:space-y-2">
          {clampedPct !== null && (
            <div className="progress-track-modern">
              <div
                style={{ width: `${clampedPct}%` }}
                className={`h-full rounded-[4px] ${style.barFill} transition-all duration-300`}
              />
            </div>
          )}

          {sublabel && (
            <div className="text-[11.5px] sm:text-[12.5px] font-medium text-[#334155] leading-snug flex items-end justify-between gap-1.5 sm:gap-2 pt-0.5">
              <span className="line-clamp-2 break-words">{sublabel}</span>
              {active && (
                <span
                  className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10.5px] sm:text-[11px] font-bold shrink-0 ${style.shareBox}`}
                >
                  Đang lọc
                </span>
              )}
            </div>
          )}

          {!sublabel && active && (
            <div className={`text-[11.5px] sm:text-xs font-bold ${style.labelText}`}>
              Đang áp dụng bộ lọc
            </div>
          )}
        </div>
      </div>
    </>
  );

  if (!isInteractive) {
    return (
      <div
        className={`relative overflow-hidden rounded-2xl px-3.5 pt-3.5 pb-3 sm:px-5 sm:pt-5 sm:pb-4 card-panel ${className}`}
      >
        {content}
      </div>
    );
  }

  return (
    <button
      type="button"
      aria-pressed={active ? true : undefined}
      aria-label={ariaLabel}
      onClick={(e) => {
        triggerRipple(e.currentTarget, e.clientX, e.clientY);
        onClick?.();
      }}
      className={`group w-full text-left rounded-2xl border px-3.5 pt-3.5 pb-3 sm:px-5 sm:pt-5 sm:pb-4 cursor-pointer interactive-card-shell ${
        active
          ? `${style.activeBorder} ${style.activeRing} ${style.activeBg}`
          : `border-white/80 ${style.hoverBorder} ${style.hoverBg}`
      } ${popping ? 'interactive-card-pop' : ''} ${className}`}
    >
      {content}
    </button>
  );
}

interface InteractiveSurfaceProps {
  accent?: CardAccent;
  onClick: () => void;
  ariaLabel?: string;
  className?: string;
  children: React.ReactNode;
}

export function InteractiveSurface({
  accent = 'crimson',
  onClick,
  ariaLabel,
  className = '',
  children,
}: InteractiveSurfaceProps) {
  const style = ACCENT_STYLES[accent];
  const { ripples, popping, triggerRipple } = useCardRipple();

  return (
    <button
      type="button"
      aria-label={ariaLabel}
      onClick={(e) => {
        triggerRipple(e.currentTarget, e.clientX, e.clientY);
        onClick();
      }}
      className={`group w-full text-left rounded-xl border border-white/80 pl-4.5 pr-4 py-3.5 cursor-pointer interactive-item-shell ${style.hoverBorder} ${style.hoverBg} ${
        popping ? 'interactive-card-pop' : ''
      } ${className}`}
    >
      <span
        aria-hidden="true"
        className={`absolute left-0 inset-y-0 w-[3.5px] ${style.leftAccentBar}`}
      />
      {ripples.map((r) => (
        <span
          key={r.id}
          aria-hidden="true"
          className="card-ripple-dot"
          style={{
            left: r.x,
            top: r.y,
            width: r.size,
            height: r.size,
            backgroundColor: style.rippleColor,
          }}
        />
      ))}
      <div className="relative z-10">{children}</div>
    </button>
  );
}

interface SectionCardProps {
  accent?: CardAccent;
  className?: string;
  ariaLabel?: string;
  as?: 'section' | 'div';
  children: React.ReactNode;
}

export function SectionCard({
  accent,
  className = '',
  ariaLabel,
  as = 'section',
  children,
}: SectionCardProps) {
  const Tag = as;
  return (
    <Tag
      aria-label={ariaLabel}
      className={`relative overflow-hidden card-panel ${className}`}
    >
      {accent && (
        <span
          aria-hidden="true"
          className={`absolute inset-x-0 top-0 h-[3.5px] ${ACCENT_STYLES[accent].topBar}`}
        />
      )}
      {children}
    </Tag>
  );
}
