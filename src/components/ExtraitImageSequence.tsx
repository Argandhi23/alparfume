"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import type { ProductWithVariants } from "@/lib/supabase";
import {
  PYNEST_FALLBACK_CONFIG,
  PYNEST_SEQUENCE_CONFIG,
  getPynestSequenceFrameUrl,
  isPynestProduct,
  resolvePynestShowcaseData,
} from "@/lib/extraitShowcase";

export interface ExtraitImageSequenceProps {
  products?: ProductWithVariants[];
}

const FRAME_COUNT = PYNEST_SEQUENCE_CONFIG.frameCount;
const LAST_FRAME_INDEX = FRAME_COUNT - 1;
const FRAME_ASPECT = PYNEST_SEQUENCE_CONFIG.width / PYNEST_SEQUENCE_CONFIG.height;

// Map scroll progress [0..0.84] to all 204 native 24fps unboxing frames [0..203], leaving
// [0.84..1.0] as a calm resting hold on the revealed hero bottle so typography & CTA stay easy to click.
const SEQUENCE_END_PROGRESS = 0.84;
const REVEAL_START_PROGRESS = 0.77;
const REVEAL_END_PROGRESS = 0.86;
const SCROLL_CUE_END_PROGRESS = 0.055;
const REVEAL_INTERACTIVE_THRESHOLD = 0.35;

// Exponential smoothing rate (per second) — turns stepped mouse-wheel clicks into silky playback
// while keeping trackpad & touch momentum responsive.
const PLAYHEAD_SMOOTH_RATE = 11.5;
const PLAYHEAD_SETTLE_EPSILON = 0.0002;

// Crop 3px horizontal margin inside the 720px source (closest subject edge is x=11px) so
// lossy WebP 16x16 DCT macroblock ringing near frame-000..014 borders never shows against #ffffff.
const SOURCE_LR_INSET_PX = 3;

// Measured hero bottle bounds inside frame-139.webp (normalized to the 9:16 frame)
const BOTTLE_HITBOX = {
  left: 0.09,
  top: 0.11,
  width: 0.82,
  height: 0.79,
} as const;

interface NavigatorWithConnection extends Navigator {
  connection?: {
    saveData?: boolean;
  };
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function smoothstep01(value: number): number {
  const t = clamp01(value);
  return t * t * (3 - 2 * t);
}

/**
 * Progressive interleaved loading order:
 * 1. First and last hero frames immediately (instant initial paint + instant end state)
 * 2. Coarse keyframes (stride 16 -> 8 -> 4 -> 2) so fast scrubbing never stalls
 * 3. Remaining odd in-between frames for buttery full-density playback
 */
function buildProgressiveFrameOrder(total: number): number[] {
  const seen = new Set<number>();
  const order: number[] = [];

  const push = (idx: number) => {
    if (idx < 0 || idx >= total || seen.has(idx)) return;
    seen.add(idx);
    order.push(idx);
  };

  // Load evenly spaced keyframes strictly in chronological order first
  // (0, 16, 32, ..., 192, 203) instead of fetching frame 203 second, so
  // scrolling down can never jump ahead to the revealed bottle and rewind.
  for (const stride of [16, 8, 4, 2, 1]) {
    for (let i = 0; i < total; i += stride) {
      push(i);
    }
    if (stride === 16) {
      push(total - 1);
    }
  }

  return order;
}

function findMonotonicDecodedFrame(
  frames: ReadonlyArray<HTMLImageElement | null>,
  targetIndex: number,
  currentDrawn: number,
  allowUnboundedFallback = false
): { index: number; image: HTMLImageElement } | null {
  const direct = frames[targetIndex];
  if (direct) return { index: targetIndex, image: direct };

  // When already playing, strictly stay within [currentDrawn, targetIndex] (scrolling down)
  // or [targetIndex, currentDrawn] (scrolling up) so late-arriving frames never cause a
  // forward-jump-then-rewind double unboxing.
  if (!allowUnboundedFallback && currentDrawn >= 0) {
    if (targetIndex > currentDrawn) {
      for (let idx = targetIndex - 1; idx >= currentDrawn; idx--) {
        const img = frames[idx];
        if (img) return { index: idx, image: img };
      }
      return null;
    }
    if (targetIndex < currentDrawn) {
      for (let idx = targetIndex + 1; idx <= currentDrawn; idx++) {
        const img = frames[idx];
        if (img) return { index: idx, image: img };
      }
      return null;
    }
    const existing = frames[currentDrawn];
    return existing ? { index: currentDrawn, image: existing } : null;
  }

  // Initial paint or resize/snap: prefer the nearest decoded frame at or before targetIndex
  // so we never leap ahead to a later reveal frame before intermediate frames load.
  for (let idx = targetIndex - 1; idx >= 0; idx--) {
    const img = frames[idx];
    if (img) return { index: idx, image: img };
  }
  const maxLookahead = Math.min(frames.length - 1, targetIndex + 8);
  for (let idx = targetIndex + 1; idx <= maxLookahead; idx++) {
    const img = frames[idx];
    if (img) return { index: idx, image: img };
  }

  return null;
}

function computeContainRect(
  containerW: number,
  containerH: number,
  mediaAspect: number
): { x: number; y: number; w: number; h: number } {
  if (containerW <= 0 || containerH <= 0) {
    return { x: 0, y: 0, w: 0, h: 0 };
  }
  const containerAspect = containerW / containerH;
  if (containerAspect > mediaAspect) {
    const h = containerH;
    const w = h * mediaAspect;
    return { x: (containerW - w) * 0.5, y: 0, w, h };
  }
  const w = containerW;
  const h = w / mediaAspect;
  return { x: 0, y: (containerH - h) * 0.5, w, h };
}

export default function ExtraitImageSequence({
  products = [],
}: ExtraitImageSequenceProps) {
  const showcase = useMemo(
    () => resolvePynestShowcaseData(products),
    [products]
  );
  const hasFullBottleCatalog = Boolean(
    showcase.product && isPynestProduct(showcase.product)
  );
  const detailHref = hasFullBottleCatalog
    ? showcase.href
    : PYNEST_FALLBACK_CONFIG.fallbackHref;
  const volumeText =
    hasFullBottleCatalog && showcase.priceSizeMl
      ? `${showcase.priceSizeMl} ml`
      : PYNEST_FALLBACK_CONFIG.shortVolumeLabel;

  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [hasCanvasPainted, setHasCanvasPainted] = useState(false);
  const [isRevealed, setIsRevealed] = useState(false);

  const sectionRef = useRef<HTMLElement>(null);
  const stickyRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bottleLinkRef = useRef<HTMLAnchorElement>(null);
  const scrollCueRef = useRef<HTMLParagraphElement>(null);
  const revealRef = useRef<HTMLDivElement>(null);

  const framesRef = useRef<Array<HTMLImageElement | null>>(
    Array.from({ length: FRAME_COUNT }, () => null)
  );
  const targetProgressRef = useRef(0);
  const currentProgressRef = useRef(0);
  const lastDrawnFrameRef = useRef(-1);
  const desiredFrameRef = useRef(0);
  const rafIdRef = useRef<number | null>(null);
  const lastTickRef = useRef<number | null>(null);
  const isRevealedRef = useRef(false);
  const canvasSizeRef = useRef({ cssW: 0, cssH: 0, dpr: 1 });
  const paintedOnceRef = useRef(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return undefined;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setPrefersReducedMotion(mq.matches);
    const onChange = (event: MediaQueryListEvent) => {
      setPrefersReducedMotion(event.matches);
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (prefersReducedMotion) {
      isRevealedRef.current = true;
      setIsRevealed(true);
      return undefined;
    }

    const sectionEl = sectionRef.current;
    const stickyEl = stickyRef.current;
    const stageEl = stageRef.current;
    const canvasEl = canvasRef.current;
    if (!sectionEl || !stickyEl || !stageEl || !canvasEl) return undefined;

    const ctx = canvasEl.getContext("2d", { alpha: false });
    if (!ctx) return undefined;

    let cancelled = false;
    const frames = framesRef.current;

    const updateBottleHitbox = (cssW: number, cssH: number) => {
      const linkEl = bottleLinkRef.current;
      if (!linkEl) return;
      const rect = computeContainRect(cssW, cssH, FRAME_ASPECT);
      linkEl.style.left = `${rect.x + rect.w * BOTTLE_HITBOX.left}px`;
      linkEl.style.top = `${rect.y + rect.h * BOTTLE_HITBOX.top}px`;
      linkEl.style.width = `${rect.w * BOTTLE_HITBOX.width}px`;
      linkEl.style.height = `${rect.h * BOTTLE_HITBOX.height}px`;
    };

    const drawFrame = (
      targetIdx: number,
      force = false,
      allowUnboundedFallback = false
    ) => {
      const { cssW, cssH, dpr } = canvasSizeRef.current;
      if (cssW <= 0 || cssH <= 0) return;

      const resolved = findMonotonicDecodedFrame(
        frames,
        targetIdx,
        lastDrawnFrameRef.current,
        allowUnboundedFallback
      );
      if (!resolved) return;

      if (!force && resolved.index === lastDrawnFrameRef.current) return;

      const backingW = canvasEl.width;
      const backingH = canvasEl.height;
      const drawRect = computeContainRect(cssW, cssH, FRAME_ASPECT);

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, backingW, backingH);

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      const srcW = resolved.image.naturalWidth || PYNEST_SEQUENCE_CONFIG.width;
      const srcH = resolved.image.naturalHeight || PYNEST_SEQUENCE_CONFIG.height;
      const insetSrc = Math.min(SOURCE_LR_INSET_PX, Math.floor(srcW * 0.01));
      const insetFrac = insetSrc / srcW;
      const dx = Math.round((drawRect.x + drawRect.w * insetFrac) * dpr);
      const dy = Math.round(drawRect.y * dpr);
      const dw = Math.round(drawRect.w * (1 - insetFrac * 2) * dpr);
      const dh = Math.round(drawRect.h * dpr);
      ctx.drawImage(
        resolved.image,
        insetSrc,
        0,
        srcW - insetSrc * 2,
        srcH,
        dx,
        dy,
        dw,
        dh
      );

      lastDrawnFrameRef.current = resolved.index;
      if (!paintedOnceRef.current) {
        paintedOnceRef.current = true;
        setHasCanvasPainted(true);
      }
    };

    const applyVisualState = (progress: number, forceCanvasDraw = false) => {
      const seqT = clamp01(progress / SEQUENCE_END_PROGRESS);
      const frameIdx = Math.round(seqT * LAST_FRAME_INDEX);
      desiredFrameRef.current = frameIdx;
      drawFrame(frameIdx, forceCanvasDraw, forceCanvasDraw);

      // Subtle plain scroll cue fades away immediately once scrolling starts
      const cueEl = scrollCueRef.current;
      if (cueEl) {
        const cueOpacity = 1 - smoothstep01(progress / SCROLL_CUE_END_PROGRESS);
        cueEl.style.opacity = cueOpacity.toFixed(4);
      }

      // Minimal end-reveal: PYNEST · 50 ml + Lihat Detail
      const revealRaw =
        (progress - REVEAL_START_PROGRESS) /
        (REVEAL_END_PROGRESS - REVEAL_START_PROGRESS);
      const revealT = smoothstep01(revealRaw);
      const revEl = revealRef.current;
      if (revEl) {
        revEl.style.opacity = revealT.toFixed(4);
        revEl.style.transform = `translate3d(0, ${((1 - revealT) * 10).toFixed(2)}px, 0)`;
      }

      const nowRevealed = revealT >= REVEAL_INTERACTIVE_THRESHOLD;
      if (nowRevealed !== isRevealedRef.current) {
        isRevealedRef.current = nowRevealed;
        setIsRevealed(nowRevealed);
      }
    };

    const readScrollProgress = (): number => {
      const rect = sectionEl.getBoundingClientRect();
      const pinTop = parseFloat(window.getComputedStyle(stickyEl).top) || 0;
      const maxScroll = Math.max(1, sectionEl.offsetHeight - stickyEl.offsetHeight);
      return clamp01((pinTop - rect.top) / maxScroll);
    };

    const resizeCanvas = () => {
      const rect = stageEl.getBoundingClientRect();
      const cssW = Math.max(0, Math.round(rect.width));
      const cssH = Math.max(0, Math.round(rect.height));
      if (cssW === 0 || cssH === 0) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const backingW = Math.max(1, Math.round(cssW * dpr));
      const backingH = Math.max(1, Math.round(cssH * dpr));

      if (canvasEl.width !== backingW || canvasEl.height !== backingH) {
        canvasEl.width = backingW;
        canvasEl.height = backingH;
      }

      canvasSizeRef.current = { cssW, cssH, dpr };
      updateBottleHitbox(cssW, cssH);
      const frameToRepaint =
        lastDrawnFrameRef.current >= 0
          ? lastDrawnFrameRef.current
          : desiredFrameRef.current;
      drawFrame(frameToRepaint, true, true);
    };

    const tick = (now: number) => {
      if (cancelled) {
        rafIdRef.current = null;
        return;
      }

      const prev = lastTickRef.current;
      const dt = prev === null ? 1 / 60 : Math.min(0.05, Math.max(0.001, (now - prev) / 1000));
      lastTickRef.current = now;

      const target = targetProgressRef.current;
      const current = currentProgressRef.current;
      const diff = target - current;

      if (Math.abs(diff) <= PLAYHEAD_SETTLE_EPSILON) {
        currentProgressRef.current = target;
        applyVisualState(target);
        lastTickRef.current = null;
        rafIdRef.current = null;
        return;
      }

      const factor = 1 - Math.exp(-PLAYHEAD_SMOOTH_RATE * dt);
      const next = current + diff * factor;
      currentProgressRef.current = next;
      applyVisualState(next);

      rafIdRef.current = window.requestAnimationFrame(tick);
    };

    const scheduleTick = () => {
      if (cancelled || rafIdRef.current !== null) return;
      rafIdRef.current = window.requestAnimationFrame(tick);
    };

    const handleScroll = () => {
      targetProgressRef.current = readScrollProgress();
      scheduleTick();
    };

    const snapToCurrentScroll = () => {
      const p = readScrollProgress();
      targetProgressRef.current = p;
      currentProgressRef.current = p;
      applyVisualState(p, true);
    };

    // Initial measurement & exact snap (handles mid-page refresh & Back navigation seamlessly)
    resizeCanvas();
    snapToCurrentScroll();

    const ro = new ResizeObserver(() => {
      resizeCanvas();
      targetProgressRef.current = readScrollProgress();
      scheduleTick();
    });
    ro.observe(stageEl);
    ro.observe(sectionEl);

    window.addEventListener("scroll", handleScroll, { passive: true });
    window.addEventListener("pageshow", snapToCurrentScroll);

    // Progressive interleaved frame preloader with bounded concurrency & scrub-cursor priority
    const loadOrder = buildProgressiveFrameOrder(FRAME_COUNT);
    const saveData = Boolean(
      (navigator as NavigatorWithConnection).connection?.saveData
    );
    const concurrency = saveData ? 3 : 6;
    const inFlight = new Set<number>();
    const attempts = new Uint8Array(FRAME_COUNT);
    const MAX_ATTEMPTS = 2;
    let cursor = 0;

    const canRequest = (idx: number): boolean =>
      idx >= 0 &&
      idx < FRAME_COUNT &&
      !frames[idx] &&
      !inFlight.has(idx) &&
      attempts[idx] < MAX_ATTEMPTS;

    const pickNextFrameIndex = (): number | null => {
      // 1. Guarantee frame 0 first for seamless poster -> canvas handoff
      if (canRequest(0)) return 0;

      // 2. If user scrubbed ahead while loading, prioritize exact playhead + immediate neighbors
      const desired = desiredFrameRef.current;
      if (desired > 0) {
        for (const delta of [0, -1, 1, -2, 2, -4, 4]) {
          const candidate = desired + delta;
          if (canRequest(candidate)) return candidate;
        }
      }

      // 3. Follow chronological coarse-to-fine interleaved order (stride 16 -> 8 -> 4 -> 2 -> 1)
      while (cursor < loadOrder.length) {
        const idx = loadOrder[cursor++];
        if (canRequest(idx)) return idx;
      }

      // 4. One final retry sweep for any frame that failed transiently on attempt 1
      for (let i = 0; i < loadOrder.length; i++) {
        const idx = loadOrder[i];
        if (canRequest(idx)) return idx;
      }

      return null;
    };

    const onFrameDecoded = (idx: number, img: HTMLImageElement) => {
      if (cancelled) return;
      frames[idx] = img;
      const desired = desiredFrameRef.current;
      const currentDrawn = lastDrawnFrameRef.current;

      if (currentDrawn === -1) {
        if (idx <= desired || idx === 0) {
          drawFrame(desired, true, true);
        }
        return;
      }

      // Only advance monotonically toward `desired` — never rewind or overshoot past `desired`
      const advancesForward =
        desired >= currentDrawn && idx > currentDrawn && idx <= desired;
      const advancesBackward =
        desired <= currentDrawn && idx < currentDrawn && idx >= desired;

      if (advancesForward || advancesBackward) {
        drawFrame(desired, true, false);
      }
    };

    const loadNext = () => {
      if (cancelled) return;
      const idx = pickNextFrameIndex();
      if (idx === null) return;

      inFlight.add(idx);
      attempts[idx] += 1;

      const img = new window.Image();
      img.decoding = "async";
      img.src = getPynestSequenceFrameUrl(idx);

      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        inFlight.delete(idx);
        if (cancelled) return;
        if (ok && img.naturalWidth > 0) {
          onFrameDecoded(idx, img);
        }
        loadNext();
      };

      if (typeof img.decode === "function") {
        img
          .decode()
          .then(() => finish(true))
          .catch(() => {
            // Fallback when decode() rejects on older Safari even after load
            if (img.complete) {
              finish(img.naturalWidth > 0);
            } else {
              img.onload = () => finish(true);
              img.onerror = () => finish(false);
            }
          });
      } else {
        img.onload = () => finish(true);
        img.onerror = () => finish(false);
      }
    };

    for (let w = 0; w < concurrency; w++) {
      loadNext();
    }

    return () => {
      cancelled = true;
      ro.disconnect();
      window.removeEventListener("scroll", handleScroll);
      window.removeEventListener("pageshow", snapToCurrentScroll);
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      lastTickRef.current = null;
      lastDrawnFrameRef.current = -1;
    };
  }, [prefersReducedMotion]);

  const handleRevealFocus = () => {
    if (prefersReducedMotion || isRevealedRef.current) return;
    const sectionEl = sectionRef.current;
    const stickyEl = stickyRef.current;
    if (!sectionEl || !stickyEl) return;

    const pinTop = parseFloat(window.getComputedStyle(stickyEl).top) || 0;
    const maxScroll = Math.max(0, sectionEl.offsetHeight - stickyEl.offsetHeight);
    const sectionTopDoc = window.scrollY + sectionEl.getBoundingClientRect().top;
    const revealScrollTop = sectionTopDoc - pinTop + maxScroll * 0.9;
    window.scrollTo({ top: Math.max(0, revealScrollTop), behavior: "smooth" });
  };

  // Reduced-motion users get a calm single-screen view of the revealed PYNEST bottle immediately
  if (prefersReducedMotion) {
    return (
      <section
        id="extrait-sequence"
        aria-labelledby="extrait-series-heading"
        className="relative w-full bg-white text-[#0a0a0a] font-sans"
        style={{ backgroundColor: "#ffffff", color: "#0a0a0a" }}
      >
        <div className="mx-auto flex min-h-[calc(100svh-81px)] max-w-[1440px] flex-col items-center justify-between px-4 pt-5 pb-8 sm:px-6 sm:pt-7 sm:pb-10 md:min-h-[calc(100svh-73px)]">
          <header className="w-full text-center">
            <h1
              id="extrait-series-heading"
              className="text-2xl font-bold tracking-tight text-[#0a0a0a] sm:text-3xl md:text-4xl"
            >
              {showcase.seriesHeading}
            </h1>
          </header>

          <Link
            href={detailHref}
            aria-label={`Lihat detail ${showcase.name} ${showcase.seriesHeading} ${volumeText}`}
            className="relative my-2 block h-[58svh] max-h-[640px] w-full max-w-[420px] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0a0a0a] rounded-xl"
          >
            <Image
              src={getPynestSequenceFrameUrl(LAST_FRAME_INDEX)}
              alt={`${showcase.name} ${showcase.seriesHeading} ${volumeText}`}
              fill
              priority
              unoptimized
              sizes="(min-width: 768px) 420px, 88vw"
              className="object-contain"
            />
          </Link>

          <div className="flex flex-col items-center gap-3 text-center">
            <p className="text-xs tracking-[0.14em] text-[#525252] sm:text-sm">
              <span className="font-semibold text-[#0a0a0a]">{showcase.name}</span>
              <span className="mx-2 text-[#a3a3a3]" aria-hidden="true">
                ·
              </span>
              <span>{volumeText}</span>
            </p>
            <Link
              href={detailHref}
              className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#0a0a0a] px-7 text-sm font-medium text-white transition-opacity duration-200 hover:opacity-85 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0a0a0a] focus-visible:ring-offset-2 focus-visible:ring-offset-white"
            >
              Lihat Detail
            </Link>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section
      ref={sectionRef}
      id="extrait-sequence"
      aria-labelledby="extrait-series-heading"
      className="relative h-[280vh] w-full bg-white text-[#0a0a0a] font-sans supports-[height:100svh]:h-[280svh] sm:h-[290vh] sm:supports-[height:100svh]:h-[290svh]"
      style={{ backgroundColor: "#ffffff", color: "#0a0a0a" }}
    >
      {/* Pin at the un-scrolled Navbar height (81px mobile / 73px desktop) so y=0 fits exactly
          in 100svh with zero overlap under the Navbar during y=1..50; when the Navbar shrinks at
          scrollY > 50, the revealed 13px strip is this section's own seamless pure #ffffff white. */}
      <div
        ref={stickyRef}
        className="sticky top-[81px] flex h-[calc(100vh-81px)] w-full flex-col items-center justify-between overflow-hidden bg-white px-4 pt-4 pb-5 supports-[height:100svh]:h-[calc(100svh-81px)] sm:px-6 sm:pt-5 sm:pb-7 md:top-[73px] md:h-[calc(100vh-73px)] md:supports-[height:100svh]:h-[calc(100svh-73px)]"
        style={{ backgroundColor: "#ffffff" }}
      >
        {/* Clean Minimal Heading */}
        <header className="relative z-20 mb-2 shrink-0 text-center sm:mb-3">
          <h1
            id="extrait-series-heading"
            className="text-2xl font-bold tracking-tight text-[#0a0a0a] sm:text-3xl md:text-4xl"
          >
            {showcase.seriesHeading}
          </h1>
        </header>

        {/* Full-Bleed Pure White Unboxing Canvas Stage */}
        <div
          ref={stageRef}
          className="relative my-1 min-h-0 w-full flex-1 bg-white"
          style={{ backgroundColor: "#ffffff" }}
        >
          {/* Instant SSR poster (frame 0) disappears seamlessly once canvas paints */}
          {!hasCanvasPainted && (
            <Image
              src={getPynestSequenceFrameUrl(0)}
              alt={`${showcase.name} ${showcase.seriesHeading}`}
              fill
              priority
              unoptimized
              sizes="(min-width: 1024px) 480px, 92vw"
              className="pointer-events-none object-contain select-none"
            />
          )}

          <canvas
            ref={canvasRef}
            aria-label={`Animasi unboxing ${showcase.name} ${showcase.seriesHeading} mengikuti scroll`}
            role="img"
            className={`block h-full w-full select-none ${
              hasCanvasPainted ? "opacity-100" : "opacity-0"
            }`}
          />

          {/* Soft pure-white edge dissolve so rising sleeve & dropping tray exit cleanly into white */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 z-10 h-10 sm:h-14"
            style={{
              background:
                "linear-gradient(to bottom, #ffffff 0%, rgba(255,255,255,0) 100%)",
            }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-10 sm:h-14"
            style={{
              background:
                "linear-gradient(to top, #ffffff 0%, rgba(255,255,255,0) 100%)",
            }}
          />

          {/* Clickable revealed bottle overlay positioned over the exact 9:16 bottle footprint */}
          <Link
            ref={bottleLinkRef}
            href={detailHref}
            tabIndex={isRevealed ? 0 : -1}
            aria-hidden={!isRevealed}
            aria-label={`Lihat detail ${showcase.name} ${showcase.seriesHeading} ${volumeText}`}
            className={`absolute z-20 rounded-3xl focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0a0a0a]/60 ${
              isRevealed ? "pointer-events-auto cursor-pointer" : "pointer-events-none"
            }`}
          />
        </div>

        {/* Fixed-Height Bottom Band (zero layout shift between initial scroll cue and final reveal) */}
        <div className="relative z-20 flex h-[84px] w-full shrink-0 items-center justify-center sm:h-[92px]">
          <p
            ref={scrollCueRef}
            aria-hidden="true"
            className="pointer-events-none absolute text-[11px] font-medium uppercase tracking-[0.22em] text-[#737373] select-none"
            style={{ opacity: 1, willChange: "opacity" }}
          >
            Scroll
          </p>

          <div
            ref={revealRef}
            className={`flex flex-col items-center gap-2.5 text-center ${
              isRevealed ? "pointer-events-auto" : "pointer-events-none"
            }`}
            style={{
              opacity: 0,
              transform: "translate3d(0, 10px, 0)",
              willChange: "opacity, transform",
            }}
          >
            <p className="text-xs tracking-[0.14em] text-[#525252] sm:text-sm">
              <span className="font-semibold text-[#0a0a0a]">{showcase.name}</span>
              <span className="mx-2 text-[#a3a3a3]" aria-hidden="true">
                ·
              </span>
              <span>{volumeText}</span>
            </p>
            <Link
              href={detailHref}
              onFocus={handleRevealFocus}
              className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#0a0a0a] px-7 text-sm font-medium text-white transition-opacity duration-200 hover:opacity-85 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0a0a0a] focus-visible:ring-offset-2 focus-visible:ring-offset-white"
            >
              Lihat Detail
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
