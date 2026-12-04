"use client";

import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import Image from "next/image";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Banner } from "@/lib/supabase";
import { sanitizeImageUrl } from "@/lib/imageHelper";

export type SlideType = {
  id: string;
  title?: string | null;
  subtitle?: string;
  bgColor?: string;
  image_url?: string | null;
  link_url?: string | null;
};

function getSafeHref(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  return /^(?:\/(?![/\\])|https?:\/\/[^/])/i.test(trimmed) ? trimmed : null;
}

function HeroSlideItem({
  slide,
  shouldEagerLoad,
  onNavigateCheck,
}: {
  slide: SlideType;
  shouldEagerLoad: boolean;
  onNavigateCheck: (e: React.MouseEvent) => void;
}) {
  const rawUrl = "image_url" in slide ? slide.image_url : null;
  const sanitizedUrl = sanitizeImageUrl(rawUrl);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [sanitizedUrl]);

  const hasImage = Boolean(sanitizedUrl) && !imgError;
  const href = getSafeHref("link_url" in slide ? slide.link_url : null);
  const isExternal = Boolean(href && /^https?:\/\//i.test(href));

  const content = hasImage ? (
    <Image
      src={sanitizedUrl as string}
      alt={("title" in slide && slide.title) || "Banner Promo"}
      fill
      unoptimized
      loading={shouldEagerLoad ? "eager" : "lazy"}
      decoding="async"
      sizes="(min-width: 1280px) 1216px, 100vw"
      onError={() => setImgError(true)}
      className="object-cover w-full h-full pointer-events-none"
    />
  ) : (
    <>
      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent pointer-events-none" />
      <div className="relative z-10 text-center px-6 max-w-xl space-y-2 pointer-events-none font-sans">
        <span className="text-xs sm:text-sm md:text-base tracking-[0.3em] uppercase font-semibold text-neutral-400 block">
          Al Parfume Official
        </span>
        <h2 className="text-lg sm:text-2xl md:text-4xl font-extrabold text-white font-sans tracking-tight">
          {"title" in slide && slide.title ? slide.title : "Banner Promo"}
        </h2>
        {"subtitle" in slide && slide.subtitle && (
          <p className="text-xs sm:text-sm text-neutral-300 font-sans opacity-90 hidden sm:block">
            {slide.subtitle}
          </p>
        )}
      </div>
    </>
  );

  const baseClassName = `w-full h-full flex-shrink-0 ${
    "bgColor" in slide && slide.bgColor ? slide.bgColor : "bg-neutral-900 text-white"
  } flex items-center justify-center relative select-none overflow-hidden`;

  if (href) {
    if (isExternal) {
      return (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          draggable={false}
          onClick={onNavigateCheck}
          className={baseClassName}
          aria-label={("title" in slide && slide.title) || "Lihat Penawaran"}
        >
          {content}
        </a>
      );
    }

    return (
      <Link
        href={href}
        draggable={false}
        onClick={onNavigateCheck}
        className={baseClassName}
        aria-label={("title" in slide && slide.title) || "Lihat Penawaran"}
      >
        {content}
      </Link>
    );
  }

  return <div className={baseClassName}>{content}</div>;
}

interface HeroSliderProps {
  banners?: Banner[];
  className?: string;
}

const defaultSlides: SlideType[] = [
  {
    id: "default-1",
    title: "AL PARFUME EXCLUSIVE COLLECTION",
    subtitle: "Koleksi Aromatik Premium 2026",
    bgColor: "bg-neutral-900 text-white",
    image_url: null,
  },
  {
    id: "default-2",
    title: "SERENITY & PINK ROMANCE",
    subtitle: "Aroma Bunga & Musk Penuh Pesona",
    bgColor: "bg-stone-900 text-white",
    image_url: null,
  },
  {
    id: "default-3",
    title: "ELYSIAN VANILLA EDP",
    subtitle: "Sensasi Manis Vanilla Orchid & Amber",
    bgColor: "bg-zinc-900 text-white",
    image_url: null,
  },
  {
    id: "default-4",
    title: "MERRY KISS & GUAVIN",
    subtitle: "Kesegaran Buah Tropis Yang Ceria",
    bgColor: "bg-neutral-900 text-white",
    image_url: null,
  },
  {
    id: "default-5",
    title: "POCKET EDITION 20ML",
    subtitle: "Parfum Kompak Praktis Untuk Aktivitas Seharian",
    bgColor: "bg-stone-950 text-white",
    image_url: null,
  },
  {
    id: "default-6",
    title: "BEBAS ONGKIR & BISA COD",
    subtitle: "Pengiriman Ke Seluruh Indonesia & Ambil Di Toko",
    bgColor: "bg-neutral-950 text-white",
    image_url: null,
  },
];

const AUTO_SLIDE_MS = 4500;
const SWIPE_THRESHOLD_PX = 40;

export default function HeroSlider({ banners = [], className = "" }: HeroSliderProps) {
  const slides = useMemo<SlideType[]>(() => {
    const activeBanners = banners.filter((b) => b.is_active);
    return activeBanners.length > 0 ? activeBanners : defaultSlides;
  }, [banners]);

  const [currentSlide, setCurrentSlide] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [dragOffset, setDragOffset] = useState(0);
  const [isHovered, setIsHovered] = useState(false);
  const [isFocusPaused, setIsFocusPaused] = useState(false);
  const [isInView, setIsInView] = useState(false);
  const [hasEnteredNearView, setHasEnteredNearView] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const dragStartXRef = useRef<number | null>(null);
  const dragStartYRef = useRef<number | null>(null);
  const axisLockRef = useRef<"x" | "y" | null>(null);
  const dragOffsetRef = useRef(0);
  const didDragRef = useRef(false);
  const clearDragFlagTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const slideCount = slides.length;
  const safeSlideIndex = slideCount > 0 ? currentSlide % slideCount : 0;
  const isPaused = isHovered || isFocusPaused;

  useEffect(() => {
    return () => {
      if (clearDragFlagTimerRef.current) clearTimeout(clearDragFlagTimerRef.current);
    };
  }, []);

  // Clamp index if banners array shrinks
  useEffect(() => {
    if (slideCount > 0 && currentSlide >= slideCount) {
      setCurrentSlide(0);
    }
  }, [slideCount, currentSlide]);

  // Respect prefers-reduced-motion
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setPrefersReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // Preload banner slides when approaching viewport and pause auto-slide when off-screen
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setHasEnteredNearView(true);
      setIsInView(true);
      return;
    }

    const nearObserver = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setHasEnteredNearView(true);
          nearObserver.disconnect();
        }
      },
      { rootMargin: "450px 0px" }
    );
    nearObserver.observe(el);

    const viewObserver = new IntersectionObserver(
      ([entry]) => {
        setIsInView(entry.isIntersecting);
      },
      { threshold: 0.1 }
    );
    viewObserver.observe(el);

    return () => {
      nearObserver.disconnect();
      viewObserver.disconnect();
    };
  }, []);

  const goNext = useCallback(() => {
    if (slideCount <= 1) return;
    setCurrentSlide((prev) => (prev + 1) % slideCount);
  }, [slideCount]);

  const goPrev = useCallback(() => {
    if (slideCount <= 1) return;
    setCurrentSlide((prev) => (prev - 1 + slideCount) % slideCount);
  }, [slideCount]);

  // Auto-slide timer (resets cleanly after every slide change, pauses on drag/hover/offscreen/hidden tab)
  useEffect(() => {
    if (slideCount <= 1 || isDragging || isPaused || !isInView || prefersReducedMotion) {
      return;
    }

    let timer: ReturnType<typeof setTimeout> | null = null;

    const schedule = () => {
      if (timer) clearTimeout(timer);
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        return;
      }
      timer = setTimeout(() => {
        setCurrentSlide((prev) => (prev + 1) % slideCount);
      }, AUTO_SLIDE_MS);
    };

    const handleVisibility = () => {
      if (document.visibilityState === "hidden") {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
      } else {
        schedule();
      }
    };

    schedule();
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [slideCount, safeSlideIndex, isDragging, isPaused, isInView, prefersReducedMotion]);

  const handleTouchStart = (e: React.TouchEvent) => {
    if (slideCount <= 1 || e.targetTouches.length === 0) return;
    const touch = e.targetTouches[0];
    dragStartXRef.current = touch.clientX;
    dragStartYRef.current = touch.clientY;
    axisLockRef.current = null;
    dragOffsetRef.current = 0;
    didDragRef.current = false;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (dragStartXRef.current === null || dragStartYRef.current === null || e.targetTouches.length === 0) {
      return;
    }
    const touch = e.targetTouches[0];
    const dx = touch.clientX - dragStartXRef.current;
    const dy = touch.clientY - dragStartYRef.current;

    if (axisLockRef.current === null) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dx) > Math.abs(dy)) {
        axisLockRef.current = "x";
        setIsDragging(true);
      } else {
        axisLockRef.current = "y";
        return;
      }
    }

    if (axisLockRef.current === "x") {
      if (Math.abs(dx) > 8) didDragRef.current = true;
      dragOffsetRef.current = dx;
      setDragOffset(dx);
    }
  };

  const scheduleClearDidDrag = () => {
    if (clearDragFlagTimerRef.current) clearTimeout(clearDragFlagTimerRef.current);
    clearDragFlagTimerRef.current = setTimeout(() => {
      didDragRef.current = false;
      clearDragFlagTimerRef.current = null;
    }, 0);
  };

  const handleTouchEnd = () => {
    if (axisLockRef.current === "x") {
      const offset = dragOffsetRef.current;
      if (offset < -SWIPE_THRESHOLD_PX) {
        goNext();
      } else if (offset > SWIPE_THRESHOLD_PX) {
        goPrev();
      }
    }

    dragStartXRef.current = null;
    dragStartYRef.current = null;
    axisLockRef.current = null;
    dragOffsetRef.current = 0;
    setIsDragging(false);
    setDragOffset(0);
    if (didDragRef.current) {
      scheduleClearDidDrag();
    }
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    if (slideCount <= 1 || e.button !== 0) return;
    // Ignore mouse drag starting from navigation buttons
    if ((e.target as HTMLElement).closest("button")) return;
    e.preventDefault();
    setIsDragging(true);
    dragStartXRef.current = e.clientX;
    dragOffsetRef.current = 0;
    didDragRef.current = false;
    setDragOffset(0);
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging || dragStartXRef.current === null) return;
    const offset = e.clientX - dragStartXRef.current;
    if (Math.abs(offset) > 8) didDragRef.current = true;
    dragOffsetRef.current = offset;
    setDragOffset(offset);
  };

  const handleMouseUp = () => {
    if (!isDragging) return;
    const offset = dragOffsetRef.current;
    setIsDragging(false);
    dragStartXRef.current = null;
    dragOffsetRef.current = 0;
    setDragOffset(0);

    if (offset < -50) {
      goNext();
    } else if (offset > 50) {
      goPrev();
    }
    if (didDragRef.current) {
      scheduleClearDidDrag();
    }
  };

  const handleNavigateCheck = useCallback((e: React.MouseEvent) => {
    if (didDragRef.current) {
      e.preventDefault();
      didDragRef.current = false;
    }
  }, []);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (slideCount <= 1) return;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      goPrev();
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      goNext();
    }
  };

  return (
    <div className="w-full">
      {/* 16:9 responsive banner slider */}
      <div
        ref={containerRef}
        role="region"
        aria-roledescription="carousel"
        aria-label="Banner Promo Al Parfume"
        tabIndex={slideCount > 1 ? 0 : undefined}
        onKeyDown={handleKeyDown}
        onPointerEnter={(e) => {
          if (e.pointerType === "mouse") setIsHovered(true);
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse") {
            setIsHovered(false);
            handleMouseUp();
          }
        }}
        onFocusCapture={(e) => {
          // Only pause auto-slide for keyboard focus (:focus-visible), never sticky-pause on touch tap / mouse click
          const target = e.target as HTMLElement | null;
          if (target && typeof target.matches === "function" && target.matches(":focus-visible")) {
            setIsFocusPaused(true);
          }
        }}
        onBlurCapture={(e) => {
          const nextFocused = e.relatedTarget as Node | null;
          if (!nextFocused || !containerRef.current?.contains(nextFocused)) {
            setIsFocusPaused(false);
          }
        }}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        className={`group relative w-full aspect-[16/9] overflow-hidden bg-neutral-900 touch-pan-y select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-brandBlack ${
          slideCount > 1 ? "cursor-grab active:cursor-grabbing" : ""
        } ${className}`}
      >
        {/* Slides Track */}
        <div
          className={`flex w-full h-full will-change-transform ${
            isDragging ? "transition-none" : "transition-transform duration-700 ease-out"
          }`}
          style={{
            transform: `translate3d(calc(-${safeSlideIndex * 100}% + ${dragOffset}px), 0, 0)`,
          }}
        >
          {slides.map((slide, index) => (
            <HeroSlideItem
              key={slide.id}
              slide={slide}
              shouldEagerLoad={index === 0 || hasEnteredNearView}
              onNavigateCheck={handleNavigateCheck}
            />
          ))}
        </div>

        {/* Subtle Previous / Next Controls when multiple banners are active */}
        {slideCount > 1 && (
          <>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                goPrev();
              }}
              aria-label="Banner sebelumnya"
              className="absolute left-3 sm:left-4 top-1/2 -translate-y-1/2 z-20 flex h-9 w-9 sm:h-11 sm:w-11 items-center justify-center rounded-full bg-black/35 text-white backdrop-blur-sm transition-all duration-200 hover:bg-black/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-white md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100 cursor-pointer"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                goNext();
              }}
              aria-label="Banner berikutnya"
              className="absolute right-3 sm:right-4 top-1/2 -translate-y-1/2 z-20 flex h-9 w-9 sm:h-11 sm:w-11 items-center justify-center rounded-full bg-black/35 text-white backdrop-blur-sm transition-all duration-200 hover:bg-black/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-white md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100 cursor-pointer"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
