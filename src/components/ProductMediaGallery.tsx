"use client";

import { useId, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Image from "next/image";
import ProductImageCarousel from "./ProductImageCarousel";
import { PYNEST_FALLBACK_CONFIG } from "@/lib/extraitShowcase";

type GalleryMode = "photo" | "3d";

const Pynest3DViewer = dynamic(
  () => import("./Extrait3DShowcase").then((mod) => mod.Pynest3DViewer),
  {
    ssr: false,
    loading: () => (
      <div
        className="relative aspect-square w-full overflow-hidden rounded-2xl border border-[var(--border)]"
        style={{ backgroundColor: "var(--pynest-stage-bg)" }}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{ background: "var(--pynest-stage-halo)" }}
        />
        <div className="relative h-full w-full p-6 sm:p-10">
          <Image
            src={PYNEST_FALLBACK_CONFIG.fallbackImage}
            alt="PYNEST Extrait De Parfume"
            fill
            priority
            unoptimized
            sizes="(max-width: 768px) 100vw, 50vw"
            className="object-contain opacity-90"
          />
        </div>
      </div>
    ),
  }
);

export interface ProductMediaGalleryProps {
  images: string[];
  productName: string;
  enablePynest3D?: boolean;
  defaultView?: GalleryMode;
}

export default function ProductMediaGallery({
  images,
  productName,
  enablePynest3D = false,
  defaultView = "3d",
}: ProductMediaGalleryProps) {
  const [mode, setMode] = useState<GalleryMode>(defaultView);
  const [hasActivated3D, setHasActivated3D] = useState(defaultView === "3d");
  const idPrefix = useId();
  const photoTabRef = useRef<HTMLButtonElement>(null);
  const threeDTabRef = useRef<HTMLButtonElement>(null);

  if (!enablePynest3D) {
    return <ProductImageCarousel images={images} productName={productName} />;
  }

  const photoTabId = `${idPrefix}-tab-photo`;
  const threeDTabId = `${idPrefix}-tab-3d`;
  const photoPanelId = `${idPrefix}-panel-photo`;
  const threeDPanelId = `${idPrefix}-panel-3d`;

  const resolvedImages =
    images.length > 0 ? images : [PYNEST_FALLBACK_CONFIG.fallbackImage];

  // Only pad with object-contain when displaying the transparent vertical cutout fallback;
  // full lifestyle photos uploaded later in Supabase Admin render crisp edge-to-edge cover.
  const usesCutoutOnly = resolvedImages.every((url) =>
    url.toLowerCase().includes("pynest-extrait.webp")
  );

  const selectMode = (next: GalleryMode, focusTab = false) => {
    setMode(next);
    if (next === "3d") {
      setHasActivated3D(true);
    }
    if (focusTab) {
      if (next === "photo") {
        photoTabRef.current?.focus();
      } else {
        threeDTabRef.current?.focus();
      }
    }
  };

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      selectMode(mode === "photo" ? "3d" : "photo", true);
    } else if (event.key === "Home") {
      event.preventDefault();
      selectMode("photo", true);
    } else if (event.key === "End") {
      event.preventDefault();
      selectMode("3d", true);
    }
  };

  return (
    <div className="space-y-4 md:sticky md:top-24">
      <div className="flex items-center justify-start">
        <div
          role="tablist"
          aria-label="Mode tampilan produk"
          onKeyDown={handleTabKeyDown}
          className="inline-flex items-center rounded-full border border-[var(--border)] bg-[var(--background-secondary)] p-1"
        >
          <button
            ref={photoTabRef}
            type="button"
            role="tab"
            id={photoTabId}
            tabIndex={mode === "photo" ? 0 : -1}
            aria-selected={mode === "photo"}
            aria-controls={photoPanelId}
            onClick={() => selectMode("photo")}
            className={`relative min-h-9 rounded-full px-4 text-xs font-medium tracking-wide transition-colors after:absolute after:-inset-y-1 after:inset-x-0 after:content-[''] focus:outline-none focus-visible:ring-2 focus-visible:ring-brandBlack ${
              mode === "photo"
                ? "bg-brandBlack text-brandWhite"
                : "text-[var(--text-muted)] hover:text-brandBlack"
            }`}
          >
            Foto
          </button>
          <button
            ref={threeDTabRef}
            type="button"
            role="tab"
            id={threeDTabId}
            tabIndex={mode === "3d" ? 0 : -1}
            aria-selected={mode === "3d"}
            aria-controls={threeDPanelId}
            onClick={() => selectMode("3d")}
            className={`relative min-h-9 rounded-full px-4 text-xs font-medium tracking-wide transition-colors after:absolute after:-inset-y-1 after:inset-x-0 after:content-[''] focus:outline-none focus-visible:ring-2 focus-visible:ring-brandBlack ${
              mode === "3d"
                ? "bg-brandBlack text-brandWhite"
                : "text-[var(--text-muted)] hover:text-brandBlack"
            }`}
          >
            3D
          </button>
        </div>
      </div>

      {/* Keep both tabpanels in the DOM so aria-controls is always valid and toggling
          Foto <-> 3D preserves rotation without destroying/recreating WebGL contexts. */}
      <div
        id={threeDPanelId}
        role="tabpanel"
        aria-labelledby={threeDTabId}
        hidden={mode !== "3d"}
      >
        {hasActivated3D && (
          <Pynest3DViewer
            fallbackImages={resolvedImages}
            productName={productName}
            isActive={mode === "3d"}
          />
        )}
      </div>

      <div
        id={photoPanelId}
        role="tabpanel"
        aria-labelledby={photoTabId}
        hidden={mode !== "photo"}
      >
        <ProductImageCarousel
          images={resolvedImages}
          productName={productName}
          imageFit={usesCutoutOnly ? "contain" : "cover"}
          sticky={false}
        />
      </div>
    </div>
  );
}
