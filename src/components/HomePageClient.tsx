"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import ExtraitImageSequence from "./ExtraitImageSequence";
import CategoryGrid from "./CategoryGrid";
import ProductGrid from "./ProductGrid";
import TestimonialsSection from "./TestimonialsSection";
import { ProductWithVariants, Category, Banner, Testimonial } from "@/lib/supabase";
import { sanitizeImageUrl } from "@/lib/imageHelper";
import { DEFAULT_TESTIMONIALS } from "@/data/testimonials";

const Perfume3DShowcase = dynamic(() => import("./Perfume3DShowcase"), {
  ssr: false,
  loading: () => (
    <section
      id="parfum-3d-showcase"
      aria-labelledby="edp-series-heading"
      className="w-full bg-brandWhite pt-10 pb-10 sm:pt-14 sm:pb-14 md:pt-16 md:pb-16"
    >
      <header className="mb-6 px-4 text-center sm:mb-8">
        <h2
          id="edp-series-heading"
          className="text-2xl font-bold tracking-tight text-brandBlack sm:text-3xl md:text-4xl"
        >
          Eau de Parfume
        </h2>
      </header>
      <div className="flex h-[440px] w-full items-center justify-center bg-brandWhite sm:h-[520px] md:h-[600px]">
        <div className="h-64 w-44 rounded-3xl bg-[var(--background-secondary)] animate-pulse" />
      </div>
    </section>
  ),
});

interface HomePageClientProps {
  products: ProductWithVariants[];
  categories: Category[];
  banners: Banner[];
  testimonials?: Testimonial[];
}

export default function HomePageClient({ products, categories, banners, testimonials }: HomePageClientProps) {
  const soldOutProducts = products.filter(
    (p) => p.is_sold_out || (p.stock !== null && p.stock !== undefined && p.stock <= 0)
  );

  const promotion = banners.find((banner) => banner.is_active);
  const promotionImage = sanitizeImageUrl(promotion?.image_url);
  const campaignLink = promotion?.link_url?.trim();
  const promotionHref = campaignLink && /^(?:\/(?![\/\\])|https?:\/\/[^/])/i.test(campaignLink)
    ? campaignLink
    : null;

  return (
    <>
      {/* 1. Paling Atas: Sticky Scroll Image Sequence Extrait De Parfume (PYNEST) — selalu latar putih studio */}
      <ExtraitImageSequence products={products} />

      {/* Clean Full-Width Architectural Divider into Theme-Aware Sections */}
      <div className="h-px w-full bg-brandBorder" />

      {/* 2. 3D Eau de Parfume Carousel */}
      <Perfume3DShowcase
        products={products}
        sectionHeading="Eau de Parfume"
        merryKiss={products.find((product) => product.slug === "merry-kiss-eau-de-parfum")}
        guavin={products.find((product) => product.slug === "guavin-eau-de-parfume")}
        elysianVanilla={products.find((product) => product.slug === "elysian-vanilla")}
        pinkRomance={products.find((product) => product.slug === "pink-romance-eau-de-parfum")}
        serenity={products.find((product) => product.slug === "serenity-eau-de-parfum")}
      />

      {/* 3. Belanja per Kategori */}
      <section id="koleksi" aria-labelledby="kategori-heading" className="scroll-mt-20 bg-brandWhite pt-6 pb-4 sm:pt-8 sm:pb-6">
        <h2 id="kategori-heading" className="mb-4 px-4 text-center text-2xl font-bold tracking-tight text-brandBlack sm:text-3xl md:text-4xl">
          Belanja per Kategori
        </h2>
        <CategoryGrid categories={categories} />
      </section>

      {/* 4. Promo Banner */}
      {promotionImage && (
        <section aria-label="Promo Al Parfume" className="mx-auto max-w-7xl px-4 pb-8 sm:px-6 md:px-8 md:pb-12">
          <Image
            src={promotionImage}
            alt={promotion?.title || "Promo Al Parfume"}
            width={1280}
            height={720}
            sizes="(min-width: 1280px) 1216px, 100vw"
            className="h-auto w-full rounded-2xl"
          />
          {promotionHref && (
            <a href={promotionHref} className="mt-3 inline-flex min-h-11 items-center rounded-full border border-brandBorder px-5 text-sm font-semibold hover:bg-[var(--background-secondary)]">
              Lihat Penawaran
            </a>
          )}
        </section>
      )}

      {/* 5. Stok Habis Section */}
      {soldOutProducts.length > 0 && (
        <div className="max-w-7xl mx-auto px-4 sm:px-6 md:px-8 my-12 md:my-20 font-sans">
          <div className="relative flex items-center justify-center">
            <div className="w-full border-t border-brandBorder" />
            <span className="absolute bg-brandWhite px-6 text-sm font-bold tracking-[0.2em] text-[var(--text-muted)] uppercase font-sans">
              Stok Habis
            </span>
          </div>
        </div>
      )}

      {soldOutProducts.length > 0 && (
        <section className="max-w-7xl mx-auto px-4 sm:px-6 md:px-8 pb-16 md:pb-24 bg-brandWhite font-sans">
          <ProductGrid products={soldOutProducts} />
        </section>
      )}

      {/* 6. Testimoni */}
      <TestimonialsSection testimonials={testimonials || DEFAULT_TESTIMONIALS} />
    </>
  );
}
