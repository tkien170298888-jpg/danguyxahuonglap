import { useEffect, useRef } from 'react';
import {
  appendBoundedWaterDrop,
  computeOpticalRippleFrame,
  shouldSpawnWaterDrop,
  WATER_DROP_MAX_CONCURRENT,
  WaterDropRipple,
} from '../utils/waterDropLogic';

interface OpticalRingDrawParams {
  ctx: CanvasRenderingContext2D;
  x: number;
  y: number;
  radius: number;
  lineWidth: number;
  highlightAlpha: number;
  shadowAlpha: number;
  rimSheenAlpha: number;
  offsetPx: number;
}

/**
 * Draws a whisper-light optical water meniscus ring using paired 135° directional lighting:
 * a soft sunlit highlight crest on top-left and a delicate caustic trough shadow on bottom-right.
 */
function drawOpticalWaterRing({
  ctx,
  x,
  y,
  radius,
  lineWidth,
  highlightAlpha,
  shadowAlpha,
  rimSheenAlpha,
  offsetPx,
}: OpticalRingDrawParams) {
  const diag = radius * 0.72;

  // 1. Delicate bottom-right refraction trough shadow (provides crisp optical depth on bright glass cards)
  ctx.save();
  const shadowGrad = ctx.createLinearGradient(
    x - diag,
    y - diag,
    x + diag,
    y + diag
  );
  shadowGrad.addColorStop(0, `rgba(15, 23, 42, ${(shadowAlpha * 0.06).toFixed(4)})`);
  shadowGrad.addColorStop(0.45, `rgba(30, 58, 138, ${(shadowAlpha * 0.34).toFixed(4)})`);
  shadowGrad.addColorStop(1, `rgba(15, 23, 42, ${shadowAlpha.toFixed(4)})`);
  ctx.beginPath();
  ctx.arc(x + offsetPx, y + offsetPx, radius, 0, Math.PI * 2);
  ctx.strokeStyle = shadowGrad;
  ctx.lineWidth = lineWidth * 1.15;
  ctx.stroke();
  ctx.restore();

  // 2. Subtle transparent aqueous lens band along the wave edge
  if (rimSheenAlpha > 0.003 && radius > 4) {
    ctx.save();
    const innerR = Math.max(0.5, radius - lineWidth * 3.4);
    const outerR = radius + lineWidth * 1.8;
    const sheenGrad = ctx.createRadialGradient(x, y, innerR, x, y, outerR);
    sheenGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
    sheenGrad.addColorStop(0.68, `rgba(224, 242, 254, ${(rimSheenAlpha * 0.65).toFixed(4)})`);
    sheenGrad.addColorStop(0.88, `rgba(255, 255, 255, ${rimSheenAlpha.toFixed(4)})`);
    sheenGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.beginPath();
    ctx.arc(x, y, outerR, 0, Math.PI * 2);
    ctx.fillStyle = sheenGrad;
    ctx.fill();
    ctx.restore();
  }

  // 3. Crisp top-left specular highlight crest (mirror-water light reflection)
  ctx.save();
  const crestGrad = ctx.createLinearGradient(
    x - diag,
    y - diag,
    x + diag,
    y + diag
  );
  crestGrad.addColorStop(0, `rgba(255, 255, 255, ${highlightAlpha.toFixed(4)})`);
  crestGrad.addColorStop(0.38, `rgba(224, 242, 254, ${(highlightAlpha * 0.48).toFixed(4)})`);
  crestGrad.addColorStop(0.75, `rgba(255, 255, 255, ${(highlightAlpha * 0.14).toFixed(4)})`);
  crestGrad.addColorStop(1, `rgba(255, 255, 255, ${(highlightAlpha * 0.28).toFixed(4)})`);
  ctx.beginPath();
  ctx.arc(x - offsetPx * 0.45, y - offsetPx * 0.45, radius, 0, Math.PI * 2);
  ctx.strokeStyle = crestGrad;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
  ctx.restore();
}

/**
 * Draws the pinpoint cursor-tip impact bead right at the exact sub-pixel click coordinate.
 */
function drawPinpointImpactCore(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  alpha: number
) {
  ctx.save();

  // Micro-shadow under droplet impact point for precision contrast on bright glass
  ctx.beginPath();
  ctx.arc(x + 0.55, y + 0.55, radius, 0, Math.PI * 2);
  ctx.strokeStyle = `rgba(15, 23, 42, ${(alpha * 0.14).toFixed(4)})`;
  ctx.lineWidth = 0.85;
  ctx.stroke();

  // Translucent crystal droplet bead with off-center specular catchlight
  const coreGrad = ctx.createRadialGradient(
    x - radius * 0.34,
    y - radius * 0.34,
    0.2,
    x,
    y,
    radius
  );
  coreGrad.addColorStop(0, `rgba(255, 255, 255, ${(alpha * 0.78).toFixed(4)})`);
  coreGrad.addColorStop(0.45, `rgba(224, 242, 254, ${(alpha * 0.26).toFixed(4)})`);
  coreGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');

  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = coreGrad;
  ctx.fill();

  // Razor-crisp top-left catchlight pin right at the cursor tip
  ctx.beginPath();
  ctx.arc(x - radius * 0.24, y - radius * 0.24, Math.max(0.75, radius * 0.22), 0, Math.PI * 2);
  ctx.fillStyle = `rgba(255, 255, 255, ${(alpha * 0.72).toFixed(4)})`;
  ctx.fill();

  ctx.restore();
}

export function WaterDropClickOverlay() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ripplesRef = useRef<WaterDropRipple[]>([]);
  const rafIdRef = useRef<number | null>(null);
  const nextIdRef = useRef(0);
  const reducedMotionRef = useRef(false);
  const viewportRef = useRef({ width: 0, height: 0, dpr: 1 });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const syncCanvasSize = () => {
      const width = window.innerWidth;
      const height = window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      viewportRef.current = { width, height, dpr };
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const clearCanvas = () => {
      const { width, height } = viewportRef.current;
      ctx.clearRect(0, 0, width, height);
    };

    const stopLoop = () => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };

    const renderFrame = (now: number) => {
      clearCanvas();

      if (reducedMotionRef.current || ripplesRef.current.length === 0) {
        ripplesRef.current = [];
        rafIdRef.current = null;
        return;
      }

      const active: WaterDropRipple[] = [];
      for (const ripple of ripplesRef.current) {
        const elapsed = now - ripple.startedAt;
        const frame = computeOpticalRippleFrame(elapsed);
        if (frame.finished) {
          continue;
        }
        active.push(ripple);

        if (frame.echo.visible) {
          drawOpticalWaterRing({
            ctx,
            x: ripple.x,
            y: ripple.y,
            radius: frame.echo.radius,
            lineWidth: frame.echo.lineWidth,
            highlightAlpha: frame.echo.alpha * 0.36,
            shadowAlpha: frame.echo.alpha * 0.09,
            rimSheenAlpha: frame.echo.alpha * 0.06,
            offsetPx: 0.75,
          });
        }

        if (frame.primary.visible) {
          drawOpticalWaterRing({
            ctx,
            x: ripple.x,
            y: ripple.y,
            radius: frame.primary.radius,
            lineWidth: frame.primary.lineWidth,
            highlightAlpha: frame.primary.alpha * 0.54,
            shadowAlpha: frame.primary.alpha * 0.135,
            rimSheenAlpha: frame.primary.alpha * 0.10,
            offsetPx: 0.95,
          });
        }

        if (frame.core.visible) {
          drawPinpointImpactCore(
            ctx,
            ripple.x,
            ripple.y,
            frame.core.radius,
            frame.core.alpha
          );
        }
      }

      ripplesRef.current = active;
      if (active.length > 0) {
        rafIdRef.current = window.requestAnimationFrame(renderFrame);
      } else {
        clearCanvas();
        rafIdRef.current = null;
      }
    };

    const ensureLoopRunning = () => {
      if (rafIdRef.current === null) {
        rafIdRef.current = window.requestAnimationFrame(renderFrame);
      }
    };

    syncCanvasSize();

    const mediaQuery = window.matchMedia
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;

    const syncReducedMotion = () => {
      const prefersReduce = Boolean(mediaQuery?.matches);
      reducedMotionRef.current = prefersReduce;
      if (prefersReduce) {
        ripplesRef.current = [];
        stopLoop();
        clearCanvas();
      }
    };

    syncReducedMotion();

    const handlePointerDown = (event: PointerEvent) => {
      if (!shouldSpawnWaterDrop(event, reducedMotionRef.current)) {
        return;
      }

      const nextRipple: WaterDropRipple = {
        id: ++nextIdRef.current,
        x: event.clientX,
        y: event.clientY,
        startedAt: performance.now(),
      };

      ripplesRef.current = appendBoundedWaterDrop(
        ripplesRef.current,
        nextRipple,
        WATER_DROP_MAX_CONCURRENT
      );
      ensureLoopRunning();
    };

    window.addEventListener('resize', syncCanvasSize, { passive: true });
    window.addEventListener('pointerdown', handlePointerDown, {
      capture: true,
      passive: true,
    });

    if (mediaQuery) {
      if (typeof mediaQuery.addEventListener === 'function') {
        mediaQuery.addEventListener('change', syncReducedMotion);
      } else {
        mediaQuery.addListener(syncReducedMotion);
      }
    }

    return () => {
      stopLoop();
      clearCanvas();
      ripplesRef.current = [];
      window.removeEventListener('resize', syncCanvasSize);
      window.removeEventListener('pointerdown', handlePointerDown, {
        capture: true,
      });
      if (mediaQuery) {
        if (typeof mediaQuery.removeEventListener === 'function') {
          mediaQuery.removeEventListener('change', syncReducedMotion);
        } else {
          mediaQuery.removeListener(syncReducedMotion);
        }
      }
    };
  }, []);

  return <canvas ref={canvasRef} className="water-drop-canvas" aria-hidden="true" />;
}
