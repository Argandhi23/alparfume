import type { ProductWithVariants } from "@/lib/supabase";
import { parseProductImages } from "@/lib/imageHelper";

export interface NotesPyramid {
  top: string[];
  middle: string[];
  base: string[];
}

export interface PynestShowcaseData {
  seriesHeading: string;
  name: string;
  subtitle: string | null;
  volumeLabel: string;
  description: string;
  href: string;
  ctaLabel: string;
  isFromCatalog: boolean;
  price: number | null;
  priceSizeMl: number | null;
  isSoldOut: boolean;
  isLowStock: boolean;
  notesPyramid: NotesPyramid;
  fallbackImages: string[];
  product: ProductWithVariants | null;
}

export const PYNEST_PREVIEW_SLUG = "pynest-extrait-de-parfume";

export const PYNEST_SEQUENCE_CONFIG = {
  frameCount: 509,
  width: 576,
  height: 1024,
  basePath: "/sequences/pynest",
  version: "509f-60fps-v3",
} as const;

export function getPynestSequenceFrameUrl(index: number): string {
  const safeIndex = Number.isFinite(index) ? Math.round(index) : 0;
  const clamped = Math.max(
    0,
    Math.min(PYNEST_SEQUENCE_CONFIG.frameCount - 1, safeIndex)
  );
  return `${PYNEST_SEQUENCE_CONFIG.basePath}/frame-${String(clamped).padStart(3, "0")}.webp?v=${PYNEST_SEQUENCE_CONFIG.version}`;
}

export const PYNEST_FALLBACK_CONFIG = {
  seriesHeading: "Extrait De Parfume",
  name: "PYNEST",
  volumeLabel: "50 ML / 1.7 OZ",
  shortVolumeLabel: "50 ml",
  description:
    "Seri Extrait De Parfume dengan konsentrasi aroma lebih pekat, memadukan kesegaran nanas tropis, lavender & saffron yang elegan, serta kehangatan kayu dan amber yang tahan lama.",
  fallbackHref: `/products/${PYNEST_PREVIEW_SLUG}`,
  fallbackCtaLabel: "Lihat Detail",
  catalogCtaLabel: "Lihat Detail",
  fallbackImage: "/images/products/pynest-extrait.webp",
  notesPyramid: {
    top: ["Pineapple", "Green Apple", "Citrus"],
    middle: ["Lavender", "Fruity", "Saffron"],
    base: ["Dry woods", "Amber", "Sandalwood"],
  } satisfies NotesPyramid,
} as const;

// Exact pineapple cap constants synchronized with baked PBR maps:
// public/models/pynest-cap-{albedo,normal,roughness}.webp
export const PINEAPPLE_CAP_COLS = 10.0;
export const PINEAPPLE_CAP_ROWS = 2.55;
export const PINEAPPLE_CAP_BASE_RIM_END = 0.064;

// Measured dome silhouette (t in [0..1] bottom->top, ratio = r / R_glass)
// sampled directly from the user's natural-tone PYNEST bottle photograph.
const CAP_PROFILE_SAMPLES: ReadonlyArray<readonly [number, number]> = [
  [0.0, 0.738],
  [0.024, 0.756],
  [0.06, 0.759],
  [0.133, 0.759],
  [0.241, 0.754],
  [0.349, 0.733],
  [0.458, 0.707],
  [0.566, 0.679],
  [0.675, 0.635],
  [0.783, 0.59],
  [0.855, 0.543],
  [0.928, 0.477],
  [0.964, 0.417],
  [1.0, 0.362],
];

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Interpolates the measured PYNEST pineapple dome cap radius at normalized height t in [0, 1].
 */
export function samplePineappleCapRadius(t: number, glassRadius: number): number {
  const safeRadius = Number.isFinite(glassRadius) && glassRadius > 0 ? glassRadius : 0;
  const ct = clamp(t, 0, 1);
  const lastIdx = CAP_PROFILE_SAMPLES.length - 1;
  if (ct <= CAP_PROFILE_SAMPLES[0][0]) {
    return CAP_PROFILE_SAMPLES[0][1] * safeRadius;
  }
  if (ct >= CAP_PROFILE_SAMPLES[lastIdx][0]) {
    return CAP_PROFILE_SAMPLES[lastIdx][1] * safeRadius;
  }
  for (let i = 0; i < lastIdx; i++) {
    const [t0, r0] = CAP_PROFILE_SAMPLES[i];
    const [t1, r1] = CAP_PROFILE_SAMPLES[i + 1];
    if (ct >= t0 && ct <= t1) {
      const alpha = (ct - t0) / (t1 - t0);
      // Smoothstep blending between adjacent profile rings prevents sharp lathed creases
      const s = alpha * alpha * (3 - 2 * alpha);
      const ratio = r0 + (r1 - r0) * (alpha * 0.55 + s * 0.45);
      return ratio * safeRadius;
    }
  }
  return CAP_PROFILE_SAMPLES[lastIdx][1] * safeRadius;
}

/**
 * Deterministic 360-degree periodic macro heightfield (u in [0, 1], v in [0, 1])
 * synchronized pixel-for-pixel with the baked normal/albedo/roughness maps so
 * real 3D silhouette bumps align exactly with carved grooves & organic diamond scales.
 */
export function samplePineappleCapHeight(u: number, v: number): number {
  const tau = Math.PI * 2;
  const safeU = Number.isFinite(u) ? u : 0;
  const uwRaw = ((safeU % 1) + 1) % 1;
  const cv = clamp(v, 0, 1);

  // Organic gentle warp (strictly 360-degree periodic in u)
  const du =
    0.0052 * Math.sin(tau * (uwRaw * 3.0 + cv * 1.35) + 0.4) +
    0.0031 * Math.cos(tau * (uwRaw * 5.0 - cv * 2.05) + 1.7) +
    0.0018 * Math.sin(tau * (uwRaw * 8.0 + cv * 2.8) + 2.9);
  const dv =
    0.0074 * Math.cos(tau * (uwRaw * 4.0 - cv * 1.55) + 1.1) +
    0.0044 * Math.sin(tau * (uwRaw * 6.0 + cv * 2.4) + 2.3) +
    0.0022 * Math.cos(tau * (uwRaw * 9.0 - cv * 3.1) + 0.6);

  const uw = uwRaw + du;
  const vw = clamp(cv + dv, 0, 1);

  const vn = clamp(
    (vw - PINEAPPLE_CAP_BASE_RIM_END) / (1.0 - PINEAPPLE_CAP_BASE_RIM_END),
    0,
    1
  );
  const rw = (vn + 0.25 * vn * vn) * PINEAPPLE_CAP_ROWS + 0.09;

  const a = uw * PINEAPPLE_CAP_COLS + rw;
  const b = uw * PINEAPPLE_CAP_COLS - rw;
  const ca = Math.floor(a + 0.5);
  const cb = Math.floor(b + 0.5);
  const lu = a - ca;
  const lv = b - cb;

  // Periodic per-scale variation (shifting u by +1 shifts ca+cb by +2*COLS => +2*PI)
  const colAng = (ca + cb) * (Math.PI / PINEAPPLE_CAP_COLS);
  const rowId = ca - cb;
  const cellVar1 = Math.sin(colAng * 3.0 + rowId * 1.9 + 0.7);
  const cellVar2 = Math.cos(colAng * 5.0 - rowId * 2.7 + 1.4);

  const ea = 0.5 - Math.abs(lu);
  const eb = 0.5 - Math.abs(lv);
  const ks = 0.058;
  const hDiff = Math.max(ks - Math.abs(ea - eb), 0);
  const edgeDist = Math.max(0, Math.min(ea, eb) - (hDiff * hDiff) / (4 * ks));

  const dx = lu + lv;
  const dy = lu - lv;

  // Plump pillowed diamond cushion rising smoothly out of organic valleys
  const trenchRise = Math.pow(smoothstep(0, 0.22, edgeDist), 0.68);
  const domeCushion = Math.pow(clamp(edgeDist / 0.44, 0, 1), 0.52);
  const outerCheek = Math.exp(-Math.pow((edgeDist - 0.14) / 0.095, 2)) * 0.12;
  const cornerDist = Math.hypot(ea, eb);
  const cornerPit = Math.exp(-Math.pow(cornerDist / 0.088, 2)) * 0.2;

  // Organic 4-pointed sculpted pineapple rosette boss (matches real molded/carved bracts)
  const insideMask = smoothstep(0.04, 0.17, edgeDist);
  const cx = dx + cellVar1 * 0.045;
  const cy = dy - 0.03 + cellVar2 * 0.04;
  const starD =
    Math.pow(Math.abs(cx) + 0.035, 0.8) + Math.pow(Math.abs(cy) + 0.035, 0.8);
  const innerBoss =
    smoothstep(0.72, 0.14, starD) * (0.16 + 0.045 * cellVar1) * insideMask;
  const rosetteMoat =
    Math.exp(-Math.pow((starD - 0.54) / 0.125, 2)) *
    (0.065 + 0.025 * cellVar2) *
    insideMask;
  const puffBias =
    (0.045 * smoothstep(-0.45, 0.35, cy) + 0.03 * cellVar2) * insideMask;

  let hScale =
    trenchRise * 0.36 +
    domeCushion * 0.44 +
    outerCheek +
    innerBoss -
    rosetteMoat +
    puffBias -
    cornerPit;
  hScale *= smoothstep(0, 0.045, edgeDist) * 0.88 + 0.12;
  hScale = clamp(hScale, 0, 1);

  // Slim refined horizontal base collar ring & crisp parting groove (~6.4% of cap height)
  const seamGroove = Math.exp(
    -Math.pow((cv - PINEAPPLE_CAP_BASE_RIM_END) / 0.0068, 2)
  );
  const bandMask =
    1 -
    smoothstep(
      PINEAPPLE_CAP_BASE_RIM_END - 0.008,
      PINEAPPLE_CAP_BASE_RIM_END + 0.004,
      cv
    );
  const bandT = clamp(cv / (PINEAPPLE_CAP_BASE_RIM_END - 0.004), 0, 1);
  const upperBead = Math.exp(-Math.pow((bandT - 0.78) / 0.16, 2)) * 0.075;
  const midDip = Math.exp(-Math.pow((bandT - 0.46) / 0.12, 2)) * 0.045;
  const hBand = 0.56 + 0.11 * Math.sin(bandT * Math.PI) + upperBead - midDip;

  let hTotal = hScale * (1 - bandMask) + hBand * bandMask;
  hTotal *= 1 - seamGroove * 0.78;

  const topFade = smoothstep(0.92, 1.0, cv);
  hTotal = hTotal * (1 - 0.36 * topFade) + 0.6 * (0.36 * topFade);

  return clamp(hTotal, 0, 1);
}

function splitNotesList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .flatMap((entry) => (typeof entry === "string" ? entry.split(/[,;•|]+/) : []))
      .map((item) => item.trim())
      .filter(Boolean);
  }
  if (!raw || typeof raw !== "string") return [];
  return raw
    .split(/[,;•|]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseNotesPyramid(product: ProductWithVariants | null): NotesPyramid {
  const fallback: NotesPyramid = {
    top: [...PYNEST_FALLBACK_CONFIG.notesPyramid.top],
    middle: [...PYNEST_FALLBACK_CONFIG.notesPyramid.middle],
    base: [...PYNEST_FALLBACK_CONFIG.notesPyramid.base],
  };

  if (!product) return fallback;

  let top = splitNotesList(product.top_notes);
  let middle = splitNotesList(product.middle_notes);
  let base = splitNotesList(product.bottom_notes);

  if (product.notes && typeof product.notes === "string") {
    let trimmed = product.notes.trim();
    // Unwrap double-JSON-encoded notes payloads from Admin/storage
    if (
      (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'"))
    ) {
      try {
        const unwrapped: unknown = JSON.parse(trimmed);
        if (typeof unwrapped === "string") {
          trimmed = unwrapped.trim();
        }
      } catch {
        // Keep original trimmed string
      }
    }
    if (trimmed.startsWith("{")) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          const record = parsed as {
            top?: unknown;
            middle?: unknown;
            bottom?: unknown;
            base?: unknown;
          };
          if (top.length === 0) top = splitNotesList(record.top);
          if (middle.length === 0) middle = splitNotesList(record.middle);
          if (base.length === 0) {
            base = splitNotesList(record.bottom ?? record.base);
          }
        }
      } catch {
        // Keep column/fallback notes when notes string is malformed JSON
      }
    }
  }

  return {
    top: top.length > 0 ? top : fallback.top,
    middle: middle.length > 0 ? middle : fallback.middle,
    base: base.length > 0 ? base : fallback.base,
  };
}

function isProductSoldOut(product: ProductWithVariants): boolean {
  return Boolean(
    product.is_sold_out ||
      (product.stock !== null && product.stock !== undefined && product.stock <= 0)
  );
}

function isProductLowStock(product: ProductWithVariants): boolean {
  if (isProductSoldOut(product)) return false;
  return Boolean(
    product.is_low_stock ||
      (product.stock !== null && product.stock !== undefined && product.stock < 5)
  );
}

function isSampleOrDecant(product: ProductWithVariants): boolean {
  const slug = (product.slug || "").toLowerCase();
  const name = (product.name || "").toLowerCase();
  if (/\b(sample|decant|tester|vial|mini|discovery)\b/i.test(`${name} ${slug.replace(/[-_]/g, " ")}`)) {
    return true;
  }
  const sizes = (product.product_variants || [])
    .map((v) => v.size_ml)
    .filter((s) => typeof s === "number" && Number.isFinite(s) && s > 0);
  return sizes.length > 0 && sizes.every((s) => s <= 15);
}

function isRedundantSubtitle(name: string): boolean {
  const normalized = name.trim().toLowerCase().replace(/\s+/g, " ");
  return (
    !normalized ||
    normalized === "pynest" ||
    normalized === "pynest extrait" ||
    normalized === "pynest extrait de parfum" ||
    normalized === "pynest extrait de parfume"
  );
}

const PYNEST_NAME_SLUG_PATTERN = /(?:^|[^a-z])pynest(?:$|[^a-z])/i;

/**
 * Returns true when a catalog product represents the full-bottle PYNEST Extrait De Parfume
 * (auto-activates the interactive Foto | 3D toggle on product detail pages).
 * Excludes small sample/decant/vial listings so they do not display a 50ml bottle model.
 */
export function isPynestProduct(
  product:
    | Pick<ProductWithVariants, "slug" | "name" | "is_active" | "product_variants">
    | null
    | undefined
): boolean {
  if (!product || product.is_active === false) return false;
  const slug = (product.slug || "").toLowerCase();
  const name = (product.name || "").toLowerCase();
  if (
    !PYNEST_NAME_SLUG_PATTERN.test(slug) &&
    !PYNEST_NAME_SLUG_PATTERN.test(name)
  ) {
    return false;
  }
  return !isSampleOrDecant(product as ProductWithVariants);
}

/**
 * Auto-detects the flagship PYNEST Extrait De Parfume product from Supabase `products`
 * when added via Admin (slug or name containing "pynest").
 */
export function findPynestProduct(
  products: ReadonlyArray<ProductWithVariants> | null | undefined
): ProductWithVariants | null {
  if (!products || products.length === 0) return null;

  const matches = products.filter((p) => {
    if (!p || p.is_active === false) return false;
    const slug = (p.slug || "").toLowerCase();
    const name = (p.name || "").toLowerCase();
    return (
      PYNEST_NAME_SLUG_PATTERN.test(slug) || PYNEST_NAME_SLUG_PATTERN.test(name)
    );
  });

  if (matches.length === 0) return null;

  const preferredSlugs = new Set([
    "pynest",
    "pynest-extrait-de-parfum",
    "pynest-extrait-de-parfume",
  ]);

  const ranked = [...matches].sort((a, b) => {
    // 1. Always prefer linkable products with a non-blank slug
    const aHasSlug = (a.slug || "").trim().length > 0 ? 0 : 1;
    const bHasSlug = (b.slug || "").trim().length > 0 ? 0 : 1;
    if (aHasSlug !== bHasSlug) return aHasSlug - bHasSlug;

    // 2. Keep flagship full-bottle Extrait above sample/decant/vial listings
    const aSample = isSampleOrDecant(a) ? 1 : 0;
    const bSample = isSampleOrDecant(b) ? 1 : 0;
    if (aSample !== bSample) return aSample - bSample;

    // 3. Prefer in-stock over sold-out among full-bottle matches
    const aAvail = isProductSoldOut(a) ? 1 : 0;
    const bAvail = isProductSoldOut(b) ? 1 : 0;
    if (aAvail !== bAvail) return aAvail - bAvail;

    // 4. Prefer exact flagship slug
    const aExact = preferredSlugs.has((a.slug || "").trim().toLowerCase()) ? 0 : 1;
    const bExact = preferredSlugs.has((b.slug || "").trim().toLowerCase()) ? 0 : 1;
    if (aExact !== bExact) return aExact - bExact;

    // 5. Prefer explicit "extrait" listing
    const aExtrait =
      (a.slug || "").toLowerCase().includes("extrait") ||
      (a.name || "").toLowerCase().includes("extrait")
        ? 0
        : 1;
    const bExtrait =
      (b.slug || "").toLowerCase().includes("extrait") ||
      (b.name || "").toLowerCase().includes("extrait")
        ? 0
        : 1;
    return aExtrait - bExtrait;
  });

  return ranked[0] ?? null;
}

export function resolvePynestShowcaseData(
  products: ReadonlyArray<ProductWithVariants> | null | undefined
): PynestShowcaseData {
  const matched = findPynestProduct(products);
  const safeSlug = matched?.slug?.trim() || "";
  const isFromCatalog = Boolean(
    matched && safeSlug.length > 0 && isPynestProduct(matched)
  );
  // Only expose catalog price/stock/status when a full-bottle PYNEST has a valid navigable slug
  const product = isFromCatalog ? matched : null;

  const variants = (product?.product_variants || []).filter(
    (v) => typeof v.price === "number" && Number.isFinite(v.price) && v.price > 0
  );
  const variant50 = variants.find((v) => v.size_ml === 50);
  const lowestVariant =
    variants.length > 0
      ? [...variants].sort((a, b) => a.price - b.price)[0]
      : undefined;
  const chosenVariant = variant50 ?? lowestVariant;

  const catalogImages = product ? parseProductImages(product.image_url) : [];
  const fallbackImages = Array.from(
    new Set([...catalogImages, PYNEST_FALLBACK_CONFIG.fallbackImage])
  );

  const normalizedProductName = product?.name?.trim() || "";
  const subtitle =
    normalizedProductName && !isRedundantSubtitle(normalizedProductName)
      ? normalizedProductName
      : null;

  const rawDesc = product?.description?.trim();

  return {
    seriesHeading: PYNEST_FALLBACK_CONFIG.seriesHeading,
    name: PYNEST_FALLBACK_CONFIG.name,
    subtitle,
    volumeLabel: PYNEST_FALLBACK_CONFIG.volumeLabel,
    description:
      rawDesc && rawDesc.length >= 20
        ? rawDesc
        : PYNEST_FALLBACK_CONFIG.description,
    href: isFromCatalog
      ? `/products/${encodeURIComponent(safeSlug)}`
      : PYNEST_FALLBACK_CONFIG.fallbackHref,
    ctaLabel: isFromCatalog
      ? PYNEST_FALLBACK_CONFIG.catalogCtaLabel
      : PYNEST_FALLBACK_CONFIG.fallbackCtaLabel,
    isFromCatalog,
    price: chosenVariant ? chosenVariant.price : null,
    priceSizeMl: chosenVariant ? chosenVariant.size_ml : null,
    isSoldOut: product ? isProductSoldOut(product) : false,
    isLowStock: product ? isProductLowStock(product) : false,
    notesPyramid: parseNotesPyramid(product),
    fallbackImages,
    product,
  };
}
