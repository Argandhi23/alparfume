"use client";

import { useMemo } from "react";
import dynamic from "next/dynamic";
import ExtraitImageSequence from "./ExtraitImageSequence";
import HeroSlider from "./HeroSlider";
import CategoryGrid from "./CategoryGrid";
import ProductGrid from "./ProductGrid";
import TestimonialsSection from "./TestimonialsSection";
import { ProductWithVariants, Category, Banner, Testimonial } from "@/lib/supabase";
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
  const { soldOutProducts, edpMap } = useMemo(() => {
    const soldOut: ProductWithVariants[] = [];
    const bySlug = new Map<string, ProductWithVariants>();
    for (const p of products) {
      if (p.slug) bySlug.set(p.slug, p);
      if (p.is_sold_out || (p.stock !== null && p.stock !== undefined && p.stock <= 0)) {
        soldOut.push(p);
      }
    }
    return { soldOutProducts: soldOut, edpMap: bySlug };
  }, [products]);

  const activeBanners = useMemo(
    () => banners.filter((banner) => banner.is_active),
    [banners]
  );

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
        merryKiss={edpMap.get("merry-kiss-eau-de-parfum")}
        guavin={edpMap.get("guavin-eau-de-parfume")}
        elysianVanilla={edpMap.get("elysian-vanilla")}
        pinkRomance={edpMap.get("pink-romance-eau-de-parfum")}
        serenity={edpMap.get("serenity-eau-de-parfum")}
      />

      {/* 3. Belanja per Kategori */}
      <section id="koleksi" aria-labelledby="kategori-heading" className="scroll-mt-20 bg-brandWhite pt-6 pb-4 sm:pt-8 sm:pb-6">
        <h2 id="kategori-heading" className="mb-4 px-4 text-center text-2xl font-bold tracking-tight text-brandBlack sm:text-3xl md:text-4xl">
          Belanja per Kategori
        </h2>
        <CategoryGrid categories={categories} />
      </section>

      {/* 4. Promo Banner Slider (rotates across all active banners) */}
      {activeBanners.length > 0 && (
        <section aria-label="Promo Al Parfume" className="mx-auto max-w-7xl px-4 pb-8 sm:px-6 md:px-8 md:pb-12">
          <HeroSlider banners={activeBanners} className="rounded-2xl shadow-sm" />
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
