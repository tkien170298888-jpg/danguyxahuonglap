import {
  CSSProperties,
  MouseEvent as ReactMouseEvent,
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

export interface ScrollableSegmentedTrackProps {
  children: ReactNode;
  /** Current active selection key so external changes also auto-center smoothly */
  activeKey?: string | number;
  role?: 'group' | 'tablist';
  'aria-label'?: string;
  className?: string;
}

const ACTIVE_BUTTON_SELECTOR =
  'button[aria-pressed="true"], button[aria-selected="true"], button.segmented-3d-btn-active';

export function ScrollableSegmentedTrack({
  children,
  activeKey,
  role = 'group',
  'aria-label': ariaLabel,
  className = '',
}: ScrollableSegmentedTrackProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startScrollLeft: number;
    dragged: boolean;
  }>({ active: false, startX: 0, startScrollLeft: 0, dragged: false });
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const suppressClickRef = useRef(false);
  const hasMountedRef = useRef(false);

  const [isDragging, setIsDragging] = useState(false);
  const [edges, setEdges] = useState<{ left: boolean; right: boolean }>({
    left: false,
    right: false,
  });

  const updateEdges = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
    const nextLeft = track.scrollLeft > 4;
    const nextRight = maxScroll - track.scrollLeft > 4;
    setEdges((prev) =>
      prev.left === nextLeft && prev.right === nextRight
        ? prev
        : { left: nextLeft, right: nextRight }
    );
  }, []);

  const centerElement = useCallback(
    (targetEl: HTMLElement | null, smooth: boolean) => {
      const track = trackRef.current;
      if (!track || !targetEl) return;
      const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
      if (maxScroll <= 1) return;

      const trackRect = track.getBoundingClientRect();
      const btnRect = targetEl.getBoundingClientRect();
      const btnCenter =
        btnRect.left - trackRect.left + track.scrollLeft + btnRect.width / 2;
      const targetLeft = btnCenter - track.clientWidth / 2;
      const clampedLeft = Math.max(0, Math.min(maxScroll, targetLeft));

      const prefersReducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      track.scrollTo({
        left: clampedLeft,
        behavior: smooth && !prefersReducedMotion ? 'smooth' : 'auto',
      });
    },
    []
  );

  const centerActiveButton = useCallback(
    (smooth: boolean) => {
      const track = trackRef.current;
      if (!track) return;
      const activeEl = track.querySelector<HTMLElement>(ACTIVE_BUTTON_SELECTOR);
      centerElement(activeEl, smooth);
    },
    [centerElement]
  );

  useEffect(() => {
    const smooth = hasMountedRef.current;
    hasMountedRef.current = true;
    const rafId = window.requestAnimationFrame(() => {
      centerActiveButton(smooth);
      updateEdges();
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [activeKey, centerActiveButton, updateEdges]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;

    updateEdges();

    const handleScroll = () => updateEdges();
    const handleWheel = (event: WheelEvent) => {
      const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
      if (maxScroll <= 1) return;
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      const canScrollRight = track.scrollLeft < maxScroll - 1;
      const canScrollLeft = track.scrollLeft > 1;
      if (
        (event.deltaY > 0 && canScrollRight) ||
        (event.deltaY < 0 && canScrollLeft)
      ) {
        event.preventDefault();
        track.scrollLeft += event.deltaY;
        updateEdges();
      }
    };

    track.addEventListener('scroll', handleScroll, { passive: true });
    track.addEventListener('wheel', handleWheel, { passive: false });

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        updateEdges();
        centerActiveButton(false);
      });
      observer.observe(track);
    }

    return () => {
      track.removeEventListener('scroll', handleScroll);
      track.removeEventListener('wheel', handleWheel);
      observer?.disconnect();
    };
  }, [centerActiveButton, updateEdges]);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  const handleMouseDown = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      const track = trackRef.current;
      if (!track || track.scrollWidth <= track.clientWidth + 1) return;

      dragCleanupRef.current?.();

      dragRef.current = {
        active: true,
        startX: event.clientX,
        startScrollLeft: track.scrollLeft,
        dragged: false,
      };

      const handleMouseMove = (moveEvent: MouseEvent) => {
        const drag = dragRef.current;
        if (!drag.active || !trackRef.current) return;
        const dx = moveEvent.clientX - drag.startX;
        if (!drag.dragged && Math.abs(dx) > 5) {
          drag.dragged = true;
          setIsDragging(true);
        }
        if (drag.dragged) {
          moveEvent.preventDefault();
          trackRef.current.scrollLeft = drag.startScrollLeft - dx;
        }
      };

      const cleanup = () => {
        window.removeEventListener('mousemove', handleMouseMove);
        window.removeEventListener('mouseup', handleMouseUp);
        if (dragCleanupRef.current === cleanup) {
          dragCleanupRef.current = null;
        }
      };

      const handleMouseUp = () => {
        const wasDragged = dragRef.current.dragged;
        dragRef.current.active = false;
        dragRef.current.dragged = false;
        setIsDragging(false);
        cleanup();

        if (wasDragged) {
          suppressClickRef.current = true;
          window.setTimeout(() => {
            suppressClickRef.current = false;
          }, 50);
        }
      };

      dragCleanupRef.current = cleanup;
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    },
    []
  );

  const handleClickCapture = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      if (suppressClickRef.current) {
        event.preventDefault();
        event.stopPropagation();
        suppressClickRef.current = false;
      }
    },
    []
  );

  const handleClick = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null;
      const clickedBtn = target?.closest<HTMLElement>('button');
      if (clickedBtn && trackRef.current?.contains(clickedBtn)) {
        centerElement(clickedBtn, true);
      }
    },
    [centerElement]
  );

  const hasOverflow = edges.left || edges.right;

  const maskStyle = useMemo<CSSProperties | undefined>(() => {
    const { left, right } = edges;
    if (!left && !right) return undefined;
    const mask =
      left && right
        ? 'linear-gradient(to right, transparent 0%, black 22px, black calc(100% - 22px), transparent 100%)'
        : left
          ? 'linear-gradient(to right, transparent 0%, black 22px, black 100%)'
          : 'linear-gradient(to right, black 0%, black calc(100% - 22px), transparent 100%)';
    return {
      WebkitMaskImage: mask,
      maskImage: mask,
    };
  }, [edges]);

  return (
    <div
      ref={trackRef}
      role={role}
      aria-label={ariaLabel}
      style={maskStyle}
      onMouseDown={handleMouseDown}
      onClickCapture={handleClickCapture}
      onClick={handleClick}
      className={`flex flex-nowrap items-center gap-1 min-w-0 max-w-full overflow-x-auto no-scrollbar select-none touch-pan-x [&>button]:shrink-0 ${
        hasOverflow
          ? isDragging
            ? 'cursor-grabbing [&>button]:cursor-grabbing'
            : 'cursor-grab'
          : ''
      } ${className}`}
    >
      {children}
    </div>
  );
}
