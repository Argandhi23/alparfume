import { cache } from "react";
import { supabase, type ProductWithVariants } from "@/lib/supabase";
import ProductDetailsClient from "@/components/ProductDetailsClient";
import ProductMediaGallery from "@/components/ProductMediaGallery";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { notFound, redirect } from "next/navigation";
import { parseProductImages } from "@/lib/imageHelper";
import {
  PYNEST_FALLBACK_CONFIG,
  PYNEST_PREVIEW_SLUG,
  findPynestProduct,
  isPynestProduct,
} from "@/lib/extraitShowcase";

export const dynamic = "force-static";
export const revalidate = 60;

interface ProductPageProps {
  params: Promise<{
    slug: string;
  }>;
}

const getProductDetails = cache(async (slug: string): Promise<ProductWithVariants | null> => {
  try {
    const { data, error } = await supabase
      .from("products")
      .select("*, product_variants(*)")
      .eq("slug", slug)
      .eq("is_active", true)
      .single();

    if (error || !data) {
      return null;
    }

    return data as unknown as ProductWithVariants;
  } catch (err) {
    console.error("Error retrieving product details:", err);
    return null;
  }
});

const getExistingPynestProduct = cache(async (): Promise<ProductWithVariants | null> => {
  try {
    const { data, error } = await supabase
      .from("products")
      .select("*, product_variants(*)")
      .eq("is_active", true)
      .or("slug.ilike.%pynest%,name.ilike.%pynest%");

    if (error || !data || data.length === 0) {
      return null;
    }

    const candidates = data as unknown as ProductWithVariants[];
    const flagship = findPynestProduct(candidates);
    return flagship && isPynestProduct(flagship) ? flagship : null;
  } catch (err) {
    console.error("Error checking catalog PYNEST product:", err);
    return null;
  }
});

export async function generateMetadata({ params }: ProductPageProps) {
  const { slug } = await params;
  const product = await getProductDetails(slug);

  if (!product && slug === PYNEST_PREVIEW_SLUG) {
    const catalogPynest = await getExistingPynestProduct();
    const safeCatalogSlug = catalogPynest?.slug?.trim() || "";
    if (catalogPynest && safeCatalogSlug) {
      const encodedSlug = encodeURIComponent(safeCatalogSlug);
      const parsedImages = parseProductImages(catalogPynest.image_url);
      const firstImageUrl =
        parsedImages[0] || PYNEST_FALLBACK_CONFIG.fallbackImage;
      const description =
        catalogPynest.description || PYNEST_FALLBACK_CONFIG.description;
      return {
        title: catalogPynest.name,
        description,
        alternates: {
          canonical: `https://alparfume.store/products/${encodedSlug}`,
        },
        openGraph: {
          title: `${catalogPynest.name} | AL PARFUME`,
          description,
          url: `https://alparfume.store/products/${encodedSlug}`,
          type: "website",
          images: [{ url: firstImageUrl, alt: `${catalogPynest.name} - AL PARFUME` }],
        },
      };
    }

    const previewTitle = `${PYNEST_FALLBACK_CONFIG.name} ${PYNEST_FALLBACK_CONFIG.seriesHeading}`;
    return {
      title: previewTitle,
      description: PYNEST_FALLBACK_CONFIG.description,
      robots: {
        index: false,
        follow: true,
      },
      openGraph: {
        title: `${previewTitle} | AL PARFUME`,
        description: PYNEST_FALLBACK_CONFIG.description,
        type: "website",
        images: [
          {
            url: PYNEST_FALLBACK_CONFIG.fallbackImage,
            alt: `${previewTitle} - AL PARFUME`,
          },
        ],
      },
      twitter: {
        card: "summary_large_image",
        title: `${previewTitle} | AL PARFUME`,
        description: PYNEST_FALLBACK_CONFIG.description,
        images: [PYNEST_FALLBACK_CONFIG.fallbackImage],
      },
    };
  }

  if (!product) {
    return {
      title: "Produk Tidak Ditemukan",
      description: "Halaman produk AL PARFUME tidak ditemukan.",
    };
  }

  const parsedImages = parseProductImages(product.image_url);
  const firstImageUrl = parsedImages.length > 0 ? parsedImages[0] : "/logo.png";

  const title = product.name;
  const description =
    product.description ||
    `Beli ${product.name} dari AL PARFUME. Parfum mewah, minimalis, dan tahan lama dengan notes terbaik.`;

  return {
    title: title,
    description: description,
    alternates: {
      canonical: `https://alparfume.store/products/${product.slug}`,
    },
    openGraph: {
      title: `${title} | AL PARFUME`,
      description: description,
      url: `https://alparfume.store/products/${product.slug}`,
      type: "website",
      images: [
        {
          url: firstImageUrl,
          alt: `${title} - AL PARFUME`,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: `${title} | AL PARFUME`,
      description: description,
      images: [firstImageUrl],
    },
  };
}

function PynestPreviewDetails() {
  const noteRows = [
    { label: "Top", notes: PYNEST_FALLBACK_CONFIG.notesPyramid.top },
    { label: "Middle", notes: PYNEST_FALLBACK_CONFIG.notesPyramid.middle },
    { label: "Base", notes: PYNEST_FALLBACK_CONFIG.notesPyramid.base },
  ];

  return (
    <div className="space-y-8 font-sans">
      <div className="space-y-2">
        <span className="block text-xs font-medium uppercase tracking-wide text-[var(--text-muted)]">
          {PYNEST_FALLBACK_CONFIG.seriesHeading}
        </span>
        <h1 className="font-plus-jakarta text-3xl font-bold leading-tight tracking-tight text-brandBlack">
          {PYNEST_FALLBACK_CONFIG.name}
        </h1>
        <p className="pt-1 text-sm text-[var(--text-muted)]">
          50 ml / 1.7 oz
        </p>
      </div>

      <hr className="border-t border-[var(--border)]" />

      <div className="space-y-2">
        <span className="block text-xs uppercase tracking-widest text-[var(--text-muted)]">
          Deskripsi Produk
        </span>
        <p className="text-sm font-light leading-relaxed text-[var(--foreground)] opacity-85">
          {PYNEST_FALLBACK_CONFIG.description}
        </p>
      </div>

      <div className="space-y-3 border-t border-[var(--border)] pt-6">
        <span className="block text-xs uppercase tracking-widest text-[var(--text-muted)]">
          Aroma Profile
        </span>
        <dl className="divide-y divide-[var(--border)]">
          {noteRows.map((row) => (
            <div
              key={row.label}
              className="grid grid-cols-[72px_minmax(0,1fr)] items-baseline gap-3 py-2.5 first:pt-0 last:pb-0"
            >
              <dt className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                {row.label}
              </dt>
              <dd className="text-sm text-[var(--foreground)]">
                {row.notes.join(", ")}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="space-y-4 border-t border-[var(--border)] pt-6">
        <p className="text-sm font-light text-[var(--text-muted)]">
          Belum tersedia untuk pemesanan online.
        </p>
        <Link
          href="/categories/extrait-de-parfum"
          className="inline-flex min-h-11 items-center justify-center rounded-full border border-brandBorder px-6 text-sm font-medium text-brandBlack transition-colors hover:bg-[var(--background-secondary)]"
        >
          Lihat Kategori Extrait
        </Link>
      </div>
    </div>
  );
}

export default async function ProductPage({ params }: ProductPageProps) {
  const { slug } = await params;
  const product = await getProductDetails(slug);

  if (!product) {
    if (slug === PYNEST_PREVIEW_SLUG) {
      // Automatically hand off to the real Supabase product once added via Admin (even under another slug)
      const catalogPynest = await getExistingPynestProduct();
      const safeCatalogSlug = catalogPynest?.slug?.trim() || "";
      if (catalogPynest && safeCatalogSlug && safeCatalogSlug !== slug) {
        redirect(`/products/${encodeURIComponent(safeCatalogSlug)}`);
      }

      return (
        <div className="flex min-h-screen flex-col bg-brandWhite text-brandBlack">
          <Navbar />
          <main className="flex-grow px-6 py-16 md:py-24">
            <div className="mx-auto max-w-6xl">
              <Link
                href="/"
                className="mb-12 inline-flex items-center gap-2 font-sans text-[10px] font-light uppercase tracking-widest text-neutral-400 transition-colors duration-200 hover:text-brandBlack"
              >
                <ArrowLeft className="h-4 w-4" />
                Kembali ke Koleksi
              </Link>

              <div className="grid grid-cols-1 items-start gap-12 md:grid-cols-2 lg:gap-20">
                <div>
                  <ProductMediaGallery
                    images={[PYNEST_FALLBACK_CONFIG.fallbackImage]}
                    productName={`${PYNEST_FALLBACK_CONFIG.name} ${PYNEST_FALLBACK_CONFIG.seriesHeading}`}
                    enablePynest3D
                    defaultView="3d"
                  />
                </div>

                <div className="bg-brandWhite p-2 md:p-0">
                  <PynestPreviewDetails />
                </div>
              </div>
            </div>
          </main>
          <Footer />
        </div>
      );
    }

    notFound();
  }

  const imageList: string[] = parseProductImages(product.image_url);
  const enablePynest3D = isPynestProduct(product);

  return (
    <div className="flex min-h-screen flex-col bg-brandWhite text-brandBlack">
      <Navbar />
      <main className="flex-grow px-6 py-16 md:py-24">
        <div className="mx-auto max-w-6xl">
          {/* Back Link */}
          <Link
            href="/"
            className="mb-12 inline-flex items-center gap-2 font-sans text-[10px] font-light uppercase tracking-widest text-neutral-400 transition-colors duration-200 hover:text-brandBlack"
          >
            <ArrowLeft className="h-4 w-4" />
            Kembali ke Koleksi
          </Link>

          {/* Product Details Split Layout */}
          <div className="grid grid-cols-1 items-start gap-12 md:grid-cols-2 lg:gap-20">
            {/* Left Column: Photo Gallery (with Foto | 3D toggle for PYNEST) */}
            <div>
              <ProductMediaGallery
                images={imageList}
                productName={product.name}
                enablePynest3D={enablePynest3D}
                defaultView="3d"
              />
            </div>

            {/* Right Column: Details Pane */}
            <div className="bg-brandWhite p-2 md:p-0">
              <ProductDetailsClient product={product} />
            </div>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
