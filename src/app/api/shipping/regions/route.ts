import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/rateLimit";

const API_KEY = process.env.RAJAONGKIR_API_KEY || "";
const RAJAONGKIR_BASE = "https://api.rajaongkir.com/starter";
const EMSIFA_BASE = "https://www.emsifa.com/api-wilayah-indonesia/api";

interface EmsifaItem {
  id: string;
  name: string;
}

const REGION_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_REGION_CACHE_ENTRIES = 600;
const regionCache = new Map<string, { data: unknown; expiresAt: number }>();

function getCachedRegion(key: string): unknown | null {
  const entry = regionCache.get(key);
  if (entry && entry.expiresAt > Date.now()) {
    return entry.data;
  }
  if (entry) regionCache.delete(key);
  return null;
}

function setCachedRegion(key: string, data: unknown): void {
  if (regionCache.size >= MAX_REGION_CACHE_ENTRIES) {
    const firstKey = regionCache.keys().next().value;
    if (firstKey !== undefined) regionCache.delete(firstKey);
  }
  regionCache.set(key, { data, expiresAt: Date.now() + REGION_CACHE_TTL_MS });
}

function jsonWithRegionCache(data: unknown, cacheable = true) {
  return NextResponse.json(data, {
    headers: cacheable
      ? { "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800" }
      : undefined,
  });
}

// Fallback Indonesian Provinces (All 38 Provinces)
const FALLBACK_PROVINCES = [
  { province_id: "11", province: "Aceh", id: "11", name: "Aceh" },
  { province_id: "12", province: "Sumatera Utara", id: "12", name: "Sumatera Utara" },
  { province_id: "13", province: "Sumatera Barat", id: "13", name: "Sumatera Barat" },
  { province_id: "14", province: "Riau", id: "14", name: "Riau" },
  { province_id: "15", province: "Jambi", id: "15", name: "Jambi" },
  { province_id: "16", province: "Sumatera Selatan", id: "16", name: "Sumatera Selatan" },
  { province_id: "17", province: "Bengkulu", id: "17", name: "Bengkulu" },
  { province_id: "18", province: "Lampung", id: "18", name: "Lampung" },
  { province_id: "19", province: "Kepulauan Bangka Belitung", id: "19", name: "Kepulauan Bangka Belitung" },
  { province_id: "21", province: "Kepulauan Riau", id: "21", name: "Kepulauan Riau" },
  { province_id: "31", province: "DKI Jakarta", id: "31", name: "DKI Jakarta" },
  { province_id: "32", province: "Jawa Barat", id: "32", name: "Jawa Barat" },
  { province_id: "33", province: "Jawa Tengah", id: "33", name: "Jawa Tengah" },
  { province_id: "34", province: "DI Yogyakarta", id: "34", name: "DI Yogyakarta" },
  { province_id: "35", province: "Jawa Timur", id: "35", name: "Jawa Timur" },
  { province_id: "36", province: "Banten", id: "36", name: "Banten" },
  { province_id: "51", province: "Bali", id: "51", name: "Bali" },
  { province_id: "52", province: "Nusa Tenggara Barat", id: "52", name: "Nusa Tenggara Barat" },
  { province_id: "53", province: "Nusa Tenggara Timur", id: "53", name: "Nusa Tenggara Timur" },
  { province_id: "61", province: "Kalimantan Barat", id: "61", name: "Kalimantan Barat" },
  { province_id: "62", province: "Kalimantan Tengah", id: "62", name: "Kalimantan Tengah" },
  { province_id: "63", province: "Kalimantan Selatan", id: "63", name: "Kalimantan Selatan" },
  { province_id: "64", province: "Kalimantan Timur", id: "64", name: "Kalimantan Timur" },
  { province_id: "65", province: "Kalimantan Utara", id: "65", name: "Kalimantan Utara" },
  { province_id: "71", province: "Sulawesi Utara", id: "71", name: "Sulawesi Utara" },
  { province_id: "72", province: "Sulawesi Tengah", id: "72", name: "Sulawesi Tengah" },
  { province_id: "73", province: "Sulawesi Selatan", id: "73", name: "Sulawesi Selatan" },
  { province_id: "74", province: "Sulawesi Tenggara", id: "74", name: "Sulawesi Tenggara" },
  { province_id: "75", province: "Gorontalo", id: "75", name: "Gorontalo" },
  { province_id: "76", province: "Sulawesi Barat", id: "76", name: "Sulawesi Barat" },
  { province_id: "81", province: "Maluku", id: "81", name: "Maluku" },
  { province_id: "82", province: "Maluku Utara", id: "82", name: "Maluku Utara" },
  { province_id: "91", province: "Papua Barat", id: "91", name: "Papua Barat" },
  { province_id: "94", province: "Papua", id: "94", name: "Papua" }
];

// Capitalize words nicely (e.g. "KABUPATEN BANDUNG" -> "Kabupaten Bandung")
function capitalizeWords(str: string) {
  return str
    .toLowerCase()
    .split(" ")
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function normalizeProvinceName(str: string): string {
  const cleaned = str
    .toLowerCase()
    .replace(/\([^)]*\)/g, "")
    .replace(/\./g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned === "nanggroe aceh darussalam" || cleaned === "nad") return "aceh";
  if (cleaned === "bangka belitung") return "kepulauan bangka belitung";
  return cleaned;
}

function matchEmsifaProvince(
  provs: EmsifaItem[],
  provinceName: string | null,
  provinceId: string | null
): EmsifaItem | undefined {
  if (provinceName) {
    const targetNorm = normalizeProvinceName(provinceName);
    const byExact = provs.find((p) => normalizeProvinceName(p.name) === targetNorm);
    if (byExact) return byExact;
    const byPartial = provs.find((p) => {
      const pNorm = normalizeProvinceName(p.name);
      return pNorm.includes(targetNorm) || targetNorm.includes(pNorm);
    });
    if (byPartial) return byPartial;
  }
  if (provinceId) {
    return provs.find((p) => p.id === provinceId);
  }
  return undefined;
}

async function fetchEmsifaProvinces(): Promise<EmsifaItem[] | null> {
  const cached = getCachedRegion("emsifa:provinces") as EmsifaItem[] | null;
  if (cached) return cached;
  try {
    const res = await fetch(`${EMSIFA_BASE}/provinces.json`, {
      signal: AbortSignal.timeout(3000),
      next: { revalidate: 86400 },
    });
    if (!res.ok) return null;
    const data: EmsifaItem[] = await res.json();
    if (Array.isArray(data) && data.length > 0) {
      setCachedRegion("emsifa:provinces", data);
      return data;
    }
  } catch {
    // Fallback handled by caller
  }
  return null;
}

export async function GET(request: NextRequest) {
  const rateLimit = checkRateLimit(request, 60, 60 * 1000);
  if (!rateLimit.success) {
    return rateLimit.response!;
  }
  const { searchParams } = new URL(request.url);
  const type = searchParams.get("type");
  const provinceId = searchParams.get("province_id");
  const provinceName = searchParams.get("province_name");
  const cityId = searchParams.get("city_id");
  const cityName = searchParams.get("city_name");

  try {
    // -------------------------------------------------------------
    // 1. PROVINCES
    // -------------------------------------------------------------
    if (type === "provinces") {
      const cacheKey = "resp:provinces";
      const cached = getCachedRegion(cacheKey);
      if (cached) return jsonWithRegionCache(cached);

      // Level 1: Fast EMSIFA Kemendagri API (50-250ms, matches subdistricts IDs natively)
      const emsifaProvs = await fetchEmsifaProvinces();
      if (emsifaProvs) {
        const formatted = emsifaProvs.map(p => {
          const formattedName = capitalizeWords(p.name);
          return {
            province_id: p.id,
            province: formattedName,
            id: p.id,
            name: formattedName
          };
        });
        setCachedRegion(cacheKey, formatted);
        return jsonWithRegionCache(formatted);
      }

      // Level 2: Fallback to RajaOngkir Starter only if API_KEY is configured
      if (API_KEY) {
        try {
          const res = await fetch(`${RAJAONGKIR_BASE}/province`, {
            headers: { key: API_KEY },
            signal: AbortSignal.timeout(2500),
            next: { revalidate: 86400 }
          });
          if (res.ok) {
            const data = await res.json();
            const results = data?.rajaongkir?.results;
            if (Array.isArray(results) && results.length > 0) {
              const formatted = results.map((p: { province_id: string; province: string }) => ({
                province_id: String(p.province_id),
                province: p.province,
                id: String(p.province_id),
                name: p.province
              }));
              setCachedRegion(cacheKey, formatted);
              return jsonWithRegionCache(formatted);
            }
          }
        } catch {
          // RajaOngkir failed or timed out
        }
      }

      // Level 3: Offline Static Fallback
      return jsonWithRegionCache(FALLBACK_PROVINCES, false);
    }

    // -------------------------------------------------------------
    // 2. CITIES / KABUPATEN
    // -------------------------------------------------------------
    else if (type === "cities" && (provinceId || provinceName)) {
      const cacheKey = `resp:cities:${provinceId || ""}:${(provinceName || "").toLowerCase()}`;
      const cached = getCachedRegion(cacheKey);
      if (cached) return jsonWithRegionCache(cached);

      // Level 1: Fast EMSIFA regencies (resolve by provinceName first to avoid RajaOngkir vs Kemendagri ID collisions such as "11" = Jawa Timur vs Aceh)
      try {
        let targetProvId: string | null = null;

        if (provinceName) {
          const provs = await fetchEmsifaProvinces();
          if (provs) {
            const matched = matchEmsifaProvince(provs, provinceName, provinceId);
            if (matched) targetProvId = matched.id;
          }
        }

        if (!targetProvId && provinceId && /^\d{2}$/.test(provinceId)) {
          targetProvId = provinceId;
        }

        if (targetProvId) {
          const regRes = await fetch(`${EMSIFA_BASE}/regencies/${encodeURIComponent(targetProvId)}.json`, {
            signal: AbortSignal.timeout(3000),
            next: { revalidate: 86400 }
          });

          if (regRes.ok) {
            const regData: EmsifaItem[] = await regRes.json();
            if (Array.isArray(regData) && regData.length > 0) {
              const formatted = regData.map(c => {
                const isKota = c.name.toUpperCase().startsWith("KOTA ");
                const typeName = isKota ? "Kota" : "Kabupaten";
                const cleanCityName = c.name.replace(/^(KOTA|KABUPATEN)\s+/i, "").trim();
                const formattedCityName = capitalizeWords(cleanCityName);

                return {
                  city_id: c.id,
                  province_id: targetProvId,
                  type: typeName,
                  city_name: formattedCityName,
                  id: c.id,
                  name: `${typeName} ${formattedCityName}`,
                };
              });
              setCachedRegion(cacheKey, formatted);
              return jsonWithRegionCache(formatted);
            }
          }
        }
      } catch {
        // EMSIFA regencies failed
      }

      // Level 2: Fallback to RajaOngkir Starter only if API_KEY is configured
      if (API_KEY && provinceId) {
        try {
          const res = await fetch(`${RAJAONGKIR_BASE}/city?province=${encodeURIComponent(provinceId)}`, {
            headers: { key: API_KEY },
            signal: AbortSignal.timeout(2500),
            next: { revalidate: 86400 }
          });
          if (res.ok) {
            const data = await res.json();
            const results = data?.rajaongkir?.results;
            if (Array.isArray(results) && results.length > 0) {
              const formatted = results.map((c: { city_id: string; province_id: string; type: string; city_name: string; postal_code?: string }) => ({
                city_id: String(c.city_id),
                province_id: String(c.province_id),
                type: c.type,
                city_name: c.city_name,
                id: String(c.city_id),
                name: `${c.type} ${c.city_name}`,
                postal_code: c.postal_code || ""
              }));
              setCachedRegion(cacheKey, formatted);
              return jsonWithRegionCache(formatted);
            }
          }
        } catch {
          // RajaOngkir failed or timed out
        }
      }

      // Level 3: Basic Fallback Regencies for major provinces
      const sampleCities = [
        { city_id: "1", province_id: provinceId || "35", type: "Kota", city_name: "Surabaya", id: "1", name: "Kota Surabaya" },
        { city_id: "2", province_id: provinceId || "35", type: "Kabupaten", city_name: "Sidoarjo", id: "2", name: "Kabupaten Sidoarjo" },
        { city_id: "3", province_id: provinceId || "35", type: "Kabupaten", city_name: "Gresik", id: "3", name: "Kabupaten Gresik" },
        { city_id: "4", province_id: provinceId || "35", type: "Kota", city_name: "Malang", id: "4", name: "Kota Malang" },
        { city_id: "5", province_id: provinceId || "31", type: "Kota", city_name: "Jakarta Selatan", id: "5", name: "Kota Jakarta Selatan" },
        { city_id: "6", province_id: provinceId || "31", type: "Kota", city_name: "Jakarta Pusat", id: "6", name: "Kota Jakarta Pusat" },
        { city_id: "7", province_id: provinceId || "32", type: "Kota", city_name: "Bandung", id: "7", name: "Kota Bandung" },
        { city_id: "8", province_id: provinceId || "33", type: "Kota", city_name: "Semarang", id: "8", name: "Kota Semarang" }
      ];
      return jsonWithRegionCache(sampleCities, false);
    }

    // -------------------------------------------------------------
    // 3. SUBDISTRICTS / KECAMATAN
    // -------------------------------------------------------------
    else if (type === "subdistricts") {
      const cacheKey = `resp:subdistricts:${cityId || ""}:${(provinceName || "").toLowerCase()}:${(cityName || "").toLowerCase()}`;
      const cached = getCachedRegion(cacheKey);
      if (cached) return jsonWithRegionCache(cached);

      // Level 1: Direct EMSIFA District lookup when cityId is an EMSIFA 4-digit ID consistent with provinceName (if supplied)
      let canUseDirectEmsifaCityId = Boolean(cityId && /^\d{4}$/.test(cityId));
      if (canUseDirectEmsifaCityId && provinceName && cityId) {
        const provData = await fetchEmsifaProvinces();
        const matchedProv = provData ? matchEmsifaProvince(provData, provinceName, null) : undefined;
        if (matchedProv && !cityId.startsWith(matchedProv.id)) {
          canUseDirectEmsifaCityId = false;
        }
      }

      if (canUseDirectEmsifaCityId && cityId) {
        try {
          const distRes = await fetch(`${EMSIFA_BASE}/districts/${encodeURIComponent(cityId)}.json`, {
            signal: AbortSignal.timeout(3000),
            next: { revalidate: 86400 }
          });
          if (distRes.ok) {
            const distData: EmsifaItem[] = await distRes.json();
            if (Array.isArray(distData) && distData.length > 0) {
              const formatted = distData.map(d => ({
                id: d.id,
                name: capitalizeWords(d.name)
              }));
              setCachedRegion(cacheKey, formatted);
              return jsonWithRegionCache(formatted);
            }
          }
        } catch {
          // Direct district lookup failed
        }
      }

      // Level 2: EMSIFA matching via provinceName & cityName
      if (provinceName && cityName) {
        try {
          const provData = await fetchEmsifaProvinces();
          if (provData) {
            const emsifaProv = matchEmsifaProvince(provData, provinceName, null);

            if (emsifaProv) {
              const cityRes = await fetch(`${EMSIFA_BASE}/regencies/${emsifaProv.id}.json`, {
                signal: AbortSignal.timeout(2500),
                next: { revalidate: 86400 }
              });
              if (cityRes.ok) {
                const cityData: EmsifaItem[] = await cityRes.json();
                const normalizedQueryCity = cityName.toLowerCase().replace(/^(kota|kabupaten)\s+/i, "").trim();
                const emsifaCity = cityData.find(c => {
                  const normalizedTarget = c.name.toLowerCase().replace(/^(kota|kabupaten)\s+/i, "").trim();
                  return normalizedTarget === normalizedQueryCity;
                });

                if (emsifaCity) {
                  const distRes = await fetch(`${EMSIFA_BASE}/districts/${emsifaCity.id}.json`, {
                    signal: AbortSignal.timeout(2500),
                    next: { revalidate: 86400 }
                  });
                  if (distRes.ok) {
                    const distData: EmsifaItem[] = await distRes.json();
                    const formatted = distData.map(d => ({
                      id: d.id,
                      name: capitalizeWords(d.name)
                    }));
                    setCachedRegion(cacheKey, formatted);
                    return jsonWithRegionCache(formatted);
                  }
                }
              }
            }
          }
        } catch {
          // Name matching failed
        }
      }

      // Level 3: Fallback District Options
      const fallbackKecamatan = [
        { id: "k1", name: "Kecamatan Pusat" },
        { id: "k2", name: "Kecamatan Utara" },
        { id: "k3", name: "Kecamatan Selatan" },
        { id: "k4", name: "Kecamatan Barat" },
        { id: "k5", name: "Kecamatan Timur" }
      ];
      return jsonWithRegionCache(fallbackKecamatan, false);
    }

    return NextResponse.json({ error: "Invalid parameters" }, { status: 400 });
  } catch (error) {
    console.error("Regions API Graceful Error:", error);
    if (type === "provinces") {
      return jsonWithRegionCache(FALLBACK_PROVINCES, false);
    }
    return NextResponse.json([]);
  }
}
