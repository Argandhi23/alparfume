import { createClient } from "@supabase/supabase-js";
import { after, NextRequest, NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/rateLimit";
import { validateServerCourierCost } from "@/lib/shippingTariff";
import { buildOrderConfirmationMessage, sendFonnteMessage } from "@/lib/whatsappGateway";

interface ProductVariant {
  id: string; // UUID
  product_id: string;
  size_ml: number;
  price: number;
  stock: number;
}

interface ProductWithVariants {
  id: string;
  name: string;
  slug: string;
  is_active?: boolean;
  is_sold_out?: boolean;
  stock?: number;
  product_variants?: ProductVariant[];
}

export async function POST(request: NextRequest) {
  try {
    const rateLimit = checkRateLimit(request, 15, 60 * 1000);
    if (!rateLimit.success) {
      return rateLimit.response!;
    }

    const body = await request.json();
    const { cleanPayload } = body;

    if (!cleanPayload || typeof cleanPayload !== "object") {
      return NextResponse.json({ error: "Payload pesanan tidak valid" }, { status: 400 });
    }

    const { product_name, customer_name, customer_wa, customer_address } = cleanPayload;

    if (!product_name || typeof product_name !== "string" || !product_name.trim()) {
      return NextResponse.json({ error: "Nama produk wajib diisi" }, { status: 400 });
    }

    if (!customer_name || typeof customer_name !== "string" || !customer_name.trim()) {
      return NextResponse.json({ error: "Nama pelanggan wajib diisi" }, { status: 400 });
    }

    if (!customer_wa || typeof customer_wa !== "string" || !customer_wa.trim()) {
      return NextResponse.json({ error: "Nomor WhatsApp wajib diisi" }, { status: 400 });
    }

    // Sanitize & format WhatsApp number
    const sanitizedWa = customer_wa.replace(/[^\d+]/g, "").trim();
    if (sanitizedWa.length < 8 || sanitizedWa.length > 20) {
      return NextResponse.json({ error: "Nomor WhatsApp tidak valid" }, { status: 400 });
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";

    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json({ error: "Server configuration missing" }, { status: 500 });
    }

    // Use service role client for db operations
    const serviceClient = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // 1. Parse items metadata to extract product identifiers
    let parsedMeta: Record<string, unknown> = {};
    if (cleanPayload.items_json) {
      try {
        let meta = typeof cleanPayload.items_json === "string" 
          ? JSON.parse(cleanPayload.items_json) 
          : cleanPayload.items_json;
        if (typeof meta === "string") meta = JSON.parse(meta);
        if (typeof meta === "object" && meta !== null && !Array.isArray(meta)) {
          parsedMeta = meta as Record<string, unknown>;
        }
      } catch (err) {
        console.warn("Failed to parse items_json in create order:", err);
      }
    }

    // Extract items list
    let rawItems: Record<string, unknown>[] = [];
    if (Array.isArray(parsedMeta.items) && parsedMeta.items.length > 0) {
      rawItems = parsedMeta.items as Record<string, unknown>[];
    } else if (Array.isArray(cleanPayload.items) && cleanPayload.items.length > 0) {
      rawItems = cleanPayload.items as Record<string, unknown>[];
    } else {
      // Single product fallback
      rawItems = [
        {
          productName: cleanPayload.product_name,
          productSlug: cleanPayload.product_slug || "",
          sizeMl: cleanPayload.size_ml || (String(cleanPayload.product_name || "").toLowerCase().includes("sample") ? 10 : 30),
          quantity: 1,
        },
      ];
    }

    // Collect targeted product IDs (strict UUIDs only so CartItem composite IDs like "slug-50" never break Postgres UUID queries),
    // Slugs, and Names for optimized DB query
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const targetSlugs = Array.from(new Set(
      rawItems
        .map((i) => String(i.productSlug || i.slug || i.product_slug || "").trim().toLowerCase())
        .filter(Boolean)
    ));
    const targetIds = Array.from(new Set(
      rawItems
        .map((i) => String(i.productId || i.product_id || i.id || "").trim())
        .filter((val) => uuidPattern.test(val))
    ));
    const targetNames = Array.from(new Set(
      rawItems
        .map((i) => String(i.productName || i.name || i.product_name || "").trim())
        .filter(Boolean)
    ));

    // Fetch matching products & variants for strict server-side price verification
    const fetchedById = new Map<string, ProductWithVariants>();
    const addFetchedRows = (rows: unknown[] | null) => {
      if (!Array.isArray(rows)) return;
      for (const row of rows) {
        const prod = row as ProductWithVariants;
        if (prod && prod.id) {
          fetchedById.set(prod.id, prod);
        }
      }
    };

    const [slugRes, idRes] = await Promise.all([
      targetSlugs.length > 0
        ? serviceClient
            .from("products")
            .select("*, product_variants(*)")
            .in("slug", targetSlugs)
        : Promise.resolve({ data: null, error: null }),
      targetIds.length > 0
        ? serviceClient
            .from("products")
            .select("*, product_variants(*)")
            .in("id", targetIds)
        : Promise.resolve({ data: null, error: null }),
    ]);

    if (slugRes.error) {
      console.error("Error fetching products by slug in /api/orders/create:", slugRes.error);
      return NextResponse.json({ error: "Gagal memverifikasi harga produk di server" }, { status: 500 });
    }
    if (idRes.error) {
      console.error("Error fetching products by id in /api/orders/create:", idRes.error);
      return NextResponse.json({ error: "Gagal memverifikasi harga produk di server" }, { status: 500 });
    }
    addFetchedRows(slugRes.data);
    addFetchedRows(idRes.data);

    const hasUnmatchedByIdOrSlug = rawItems.some((item) => {
      const rawItemId = String(item.productId || item.product_id || item.id || "").trim();
      const itemId = uuidPattern.test(rawItemId) ? rawItemId : "";
      const itemSlug = String(item.productSlug || item.slug || item.product_slug || "").trim().toLowerCase();
      return !Array.from(fetchedById.values()).some(
        (p) =>
          (itemId && p.id === itemId) ||
          (itemSlug && p.slug?.toLowerCase() === itemSlug)
      );
    });

    if (targetNames.length > 0 && hasUnmatchedByIdOrSlug) {
      const { data, error } = await serviceClient
        .from("products")
        .select("*, product_variants(*)")
        .eq("is_active", true);
      if (error) {
        console.error("Error fetching active products for name lookup in /api/orders/create:", error);
        return NextResponse.json({ error: "Gagal memverifikasi harga produk di server" }, { status: 500 });
      }
      addFetchedRows(data);
    }

    const productsList: ProductWithVariants[] = Array.from(fetchedById.values());

    // 2. Server-Side Price & Stock Verification per Item
    let serverSubtotal = 0;
    let totalItemQuantity = 0;
    const requestedQtyByProduct = new Map<string, number>();
    const requestedQtyByVariant = new Map<string, number>();
    const validatedItems: {
      productName: string;
      productSlug: string;
      sizeMl: number;
      quantity: number;
      price: number;
      totalItemPrice: number;
      variantId: string | null;
    }[] = [];

    for (const item of rawItems) {
      const rawItemId = String(item.productId || item.product_id || item.id || "").trim();
      const itemId = uuidPattern.test(rawItemId) ? rawItemId : "";
      const itemSlug = String(item.productSlug || item.slug || item.product_slug || "").trim().toLowerCase();
      const itemName = String(item.productName || item.name || item.product_name || cleanPayload.product_name || "").trim();
      const isSampleProduct = itemName.toLowerCase().includes("sample") || itemSlug.includes("sample");
      const defaultSize = isSampleProduct ? 10 : 30;
      const rawSize = Number(item.sizeMl || item.size_ml);
      const itemSize = (isSampleProduct || (rawSize > 0 && rawSize <= 15)) ? 10 : (rawSize || defaultSize);
      const itemQty = Math.max(1, Math.min(100, Math.floor(Number(item.quantity || item.qty) || 1)));

      let matchedUnitPrice = 0;
      let matchedVariantId: string | null = null;
      let resolvedSizeMl = itemSize;

      // Find matching product in database
      const matchedProduct = productsList.find(
        (p) =>
          (itemId && p.id === itemId) ||
          (itemSlug && p.slug?.toLowerCase() === itemSlug) ||
          (itemName && p.name && p.name.toLowerCase() === itemName.toLowerCase())
      );

      if (!matchedProduct) {
        return NextResponse.json(
          { error: `Produk "${itemName || itemSlug || "tidak dikenal"}" tidak ditemukan di katalog.` },
          { status: 400 }
        );
      }

      // Guard 1: Reject inactive or sold-out products before order creation
      if (matchedProduct.is_active === false || matchedProduct.is_sold_out === true) {
        return NextResponse.json(
          { error: `Maaf, produk "${matchedProduct.name}" sedang habis (Sold Out).` },
          { status: 400 }
        );
      }

      const cumulativeProductQty = (requestedQtyByProduct.get(matchedProduct.id) || 0) + itemQty;
      requestedQtyByProduct.set(matchedProduct.id, cumulativeProductQty);

      const productStock =
        matchedProduct.stock !== null && matchedProduct.stock !== undefined
          ? Number(matchedProduct.stock)
          : null;
      if (productStock !== null && Number.isFinite(productStock) && productStock < cumulativeProductQty) {
        return NextResponse.json(
          {
            error:
              productStock <= 0
                ? `Maaf, stok untuk produk "${matchedProduct.name}" sudah habis.`
                : `Maaf, stok untuk produk "${matchedProduct.name}" hanya tersisa ${productStock} pcs.`,
          },
          { status: 400 }
        );
      }

      if (matchedProduct.product_variants && matchedProduct.product_variants.length > 0) {
        // Prefer exact size match; otherwise pick closest size (preferring higher price on tie to prevent underpricing)
        const exactVariant = matchedProduct.product_variants.find(
          (v) => Number(v.size_ml) === itemSize
        );
        const closestVariant = [...matchedProduct.product_variants].sort((a, b) => {
          const diffA = Math.abs(Number(a.size_ml) - itemSize);
          const diffB = Math.abs(Number(b.size_ml) - itemSize);
          if (diffA !== diffB) return diffA - diffB;
          return (Number(b.price) || 0) - (Number(a.price) || 0);
        })[0];

        const matchedVariant = exactVariant || closestVariant;

        if (matchedVariant) {
          const cumulativeVariantQty = (requestedQtyByVariant.get(matchedVariant.id) || 0) + itemQty;
          requestedQtyByVariant.set(matchedVariant.id, cumulativeVariantQty);

          const variantStock =
            matchedVariant.stock !== null && matchedVariant.stock !== undefined
              ? Number(matchedVariant.stock)
              : null;
          if (variantStock !== null && Number.isFinite(variantStock) && variantStock < cumulativeVariantQty) {
            return NextResponse.json(
              {
                error:
                  variantStock <= 0
                    ? `Maaf, varian "${matchedProduct.name}" (${matchedVariant.size_ml}ml) sedang habis.`
                    : `Maaf, stok "${matchedProduct.name}" (${matchedVariant.size_ml}ml) hanya tersisa ${variantStock} pcs.`,
              },
              { status: 400 }
            );
          }

          const variantPrice = Number(matchedVariant.price);
          if (Number.isFinite(variantPrice) && variantPrice > 0) {
            matchedUnitPrice = variantPrice;
          }
          matchedVariantId = matchedVariant.id;
          resolvedSizeMl = Number(matchedVariant.size_ml) || itemSize;
        }
      }

      // Zero-Trust: never fall back to hardcoded legacy prices (e.g. Rp75.000 for 50ml)
      if (!Number.isFinite(matchedUnitPrice) || matchedUnitPrice <= 0) {
        return NextResponse.json(
          { error: `Harga varian untuk produk "${matchedProduct.name}" belum tersedia.` },
          { status: 400 }
        );
      }

      const itemTotal = matchedUnitPrice * itemQty;
      serverSubtotal += itemTotal;
      totalItemQuantity += itemQty;

      validatedItems.push({
        productName: matchedProduct.name,
        productSlug: matchedProduct.slug,
        sizeMl: resolvedSizeMl,
        quantity: itemQty,
        price: matchedUnitPrice,
        totalItemPrice: itemTotal,
        variantId: matchedVariantId,
      });
    }

    const sanitizedCustomerName = String(customer_name).slice(0, 150).trim();
    const sanitizedAddress = customer_address ? String(customer_address).slice(0, 1000).trim() : null;
    const sanitizedOrderNotes = cleanPayload.order_notes ? String(cleanPayload.order_notes).slice(0, 500).trim() : null;

    // 3. Server-Side Shipping Cost Calculation (Zero-Trust Regional Floor Protection)
    const deliveryMethod = String(parsedMeta.delivery_method || cleanPayload.delivery_method || "courier");
    let validatedShippingCost = 0;

    if (deliveryMethod === "courier") {
      const requestedShippingCost = Number(parsedMeta.shipping_cost ?? cleanPayload.shipping_cost);
      validatedShippingCost = validateServerCourierCost(
        requestedShippingCost,
        sanitizedAddress || "",
        totalItemQuantity
      );
    } else {
      validatedShippingCost = 0;
    }

    // 4. Server Grand Total Price
    const serverGrandTotal = serverSubtotal + validatedShippingCost;

    // 5. Find or Create Customer in 'customers' table
    let customerId: string | null = null;
    const { data: existingCustomer } = await serviceClient
      .from("customers")
      .select("id")
      .eq("wa_number", sanitizedWa)
      .eq("name", sanitizedCustomerName)
      .maybeSingle();

    if (existingCustomer) {
      customerId = existingCustomer.id;
    } else {
      const { data: newCust, error: custErr } = await serviceClient
        .from("customers")
        .insert([{
          name: sanitizedCustomerName,
          wa_number: sanitizedWa,
          address: sanitizedAddress
        }])
        .select("id")
        .single();

      if (custErr) {
        console.error("Error creating customer in /api/orders/create:", custErr);
        return NextResponse.json({ error: "Gagal menyimpan data pelanggan" }, { status: 500 });
      }
      customerId = newCust.id;
    }

    // 6. Generate Unique Order Code
    const generatedOrderCode = `ORD-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const paymentMethod = String(cleanPayload.payment_method || parsedMeta.payment_method || (deliveryMethod === "pickup" ? "cod_pickup" : "qris"));
    const initialPaymentStatus = paymentMethod === "cod_pickup" ? "cod_pickup" : "pending_verification";

    // 7. Insert Order into 'orders' table
    const { data: createdOrder, error: orderErr } = await serviceClient
      .from("orders")
      .insert([{
        order_code: generatedOrderCode,
        customer_id: customerId,
        subtotal: serverSubtotal,
        shipping_cost: validatedShippingCost,
        delivery_method: deliveryMethod,
        grand_total: serverGrandTotal,
        payment_method: paymentMethod,
        payment_status: initialPaymentStatus,
        fulfillment_status: "pending",
        order_notes: sanitizedOrderNotes
      }])
      .select()
      .single();

    if (orderErr || !createdOrder) {
      console.error("Error inserting order into 'orders':", orderErr);
      return NextResponse.json({ error: orderErr?.message || "Gagal membuat pesanan baru" }, { status: 500 });
    }

    // 8. Insert Order Items into 'order_items' table
    const orderItemsPayload = validatedItems.map(item => ({
      order_id: createdOrder.id,
      variant_id: item.variantId,
      product_name_snapshot: item.productName,
      size_ml_snapshot: item.sizeMl,
      qty: item.quantity,
      price_snapshot: item.price,
      total_price: item.totalItemPrice
    }));

    const { error: itemsErr } = await serviceClient
      .from("order_items")
      .insert(orderItemsPayload);

    if (itemsErr) {
      console.error("Error inserting order_items into DB:", itemsErr);
    }

    // 9. Send Automated WhatsApp Confirmation via Fonnte in background via Next.js after()
    // so customer reaches the QRIS / COD invoice page immediately without waiting on external Fonnte latency.
    const originHeader = request.headers.get("origin") || request.headers.get("host") || "";
    const originUrl = originHeader.startsWith("http")
      ? originHeader
      : originHeader
      ? `https://${originHeader}`
      : "https://alparfume.store";

    const waMessage = buildOrderConfirmationMessage({
      customerName: sanitizedCustomerName,
      orderCode: createdOrder.order_code,
      items: validatedItems.map((item) => ({
        productName: item.productName,
        sizeMl: item.sizeMl,
        quantity: item.quantity,
        price: item.price,
        totalItemPrice: item.totalItemPrice,
      })),
      grandTotal: serverGrandTotal,
      subtotal: serverSubtotal,
      shippingCost: validatedShippingCost,
      paymentMethod: paymentMethod,
      deliveryMethod: deliveryMethod,
      customerAddress: sanitizedAddress,
      originUrl: originUrl,
    });

    const createdOrderId = createdOrder.id;

    after(async () => {
      try {
        const waResult = await sendFonnteMessage(sanitizedWa, waMessage);

        let waStatusTag = "[WA: Belum Terkirim]";
        if (waResult.success) {
          waStatusTag = "[WA: Terkirim]";
        } else if (waResult.statusText === "unconfigured") {
          waStatusTag = "[WA: Belum Dikonfigurasi]";
        } else {
          waStatusTag = `[WA: Gagal - ${waResult.error || waResult.statusText}]`;
        }

        const currentNotes = sanitizedOrderNotes ? `${sanitizedOrderNotes} | ${waStatusTag}` : waStatusTag;
        const [notesRes, logRes] = await Promise.all([
          serviceClient
            .from("orders")
            .update({ order_notes: currentNotes })
            .eq("id", createdOrderId),
          serviceClient
            .from("order_status_log")
            .insert([{
              order_id: createdOrderId,
              status_type: "wa_notification",
              status_value: waResult.success ? "sent" : (waResult.statusText || "failed"),
              changed_by: "system_fonnte",
            }]),
        ]);
        if (notesRes.error) {
          console.warn("[Fonnte] Failed to update order_notes:", notesRes.error.message);
        }
        if (logRes.error) {
          console.warn("[Fonnte] Failed to insert order_status_log:", logRes.error.message);
        }
      } catch (waErr) {
        console.error("[Fonnte] Error during automated WA dispatch:", waErr);
      }
    });

    // Format response compatible with frontend expected response
    const formattedData = {
      id: createdOrder.id,
      order_code: createdOrder.order_code,
      product_name: String(product_name).slice(0, 255).trim(),
      customer_name: sanitizedCustomerName,
      customer_wa: sanitizedWa,
      customer_address: sanitizedAddress,
      subtotal: serverSubtotal,
      shipping_cost: validatedShippingCost,
      price: serverGrandTotal,
      total_price: serverGrandTotal,
      grand_total: serverGrandTotal,
      items: validatedItems,
      created_at: createdOrder.created_at
    };

    return NextResponse.json({ success: true, data: formattedData });
  } catch (err) {
    console.error("Order creation API error:", err);
    const msg = err instanceof Error ? err.message : "Internal server error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
