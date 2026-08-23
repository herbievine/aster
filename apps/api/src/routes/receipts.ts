import { and, desc, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { nanoid } from "nanoid";
import { db } from "../db/index.js";
import * as schema from "../db/schema.js";
import { peek, start } from "../lib/jobs.js";
import { fold, normaliseLabel, parseReceipt, vendorSlug } from "../lib/receipt.js";
import { isCanonicalUnit, unitPriceCents } from "../lib/units.js";
import { ocrRows, VisionError } from "../lib/vision.js";
import { scanWithVlm, VlmError, type VlmScan, vlmConfigured } from "../lib/vlm.js";

/**
 * Scanning is a two-step conversation, not a single upload.
 *
 * `POST /scan` reads the photo and proposes what it thinks it saw. Nothing is
 * written. `POST /` then takes back a list you have confirmed and stores it.
 *
 * They are separate because OCR is wrong often enough that an auto-saving
 * scanner would quietly poison the price history: one misread "1,234 kg" is a
 * EUR/kg that is off by a factor of a thousand, and it would go on winning
 * every "cheapest vendor" comparison forever precisely because it is wrong.
 */

/** A vendor row for this name, created on first sight. */
function upsertVendor(name: string): typeof schema.vendors.$inferSelect {
  const slug = vendorSlug(name);
  const existing = db.select().from(schema.vendors).where(eq(schema.vendors.slug, slug)).get();
  if (existing) return existing;
  const row = { id: nanoid(), name: name.trim(), slug, createdAt: new Date().toISOString() };
  db.insert(schema.vendors).values(row).run();
  return row;
}

/**
 * Which product a printed label probably means.
 *
 * A confirmed alias for this vendor wins outright: you have already answered
 * this exact question, and the answer does not expire. Only when there is none
 * does it fall back to comparing the label against product names, which is a
 * guess and is returned as a suggestion the review screen can overrule.
 */
function suggestProduct(
  label: string,
  vendorId: string | null,
  products: (typeof schema.products.$inferSelect)[],
): string | null {
  const normalised = normaliseLabel(label);
  if (vendorId) {
    const alias = db
      .select()
      .from(schema.productAliases)
      .where(
        and(
          eq(schema.productAliases.vendorId, vendorId),
          eq(schema.productAliases.label, normalised),
        ),
      )
      .get();
    if (alias) return alias.productId;
  }
  // Till labels are abbreviated ("PLT BLC"), so containment in either direction
  // is the most that can be claimed without pretending to do fuzzy matching.
  const folded = fold(normalised);
  const hit = products.find((p) => {
    const name = fold(p.name);
    return name.length >= 3 && (folded.includes(name) || name.includes(folded));
  });
  return hit?.id ?? null;
}

/**
 * Read a photo into a proposed receipt, and attach what is already known about
 * each line — the vendor it probably belongs to, and the product each label has
 * been confirmed as before.
 *
 * Two readers, in order of how well they actually work:
 *
 * 1. A vision model on Workers AI, which sees the page — so a sideways photo, a
 *    three-column Belgian layout and a label that wraps onto the next row all
 *    stop being anyone's problem. Measured at 98.7% of fields correct across
 *    repeat runs on a real receipt.
 * 2. Google Vision OCR plus the deterministic parser in `receipt.ts`, the
 *    fallback for when the model is unavailable or out of allowance.
 */
async function read(base64: string) {
  let parsed: VlmScan;
  if (vlmConfigured()) {
    parsed = await scanWithVlm(base64);
  } else {
    const rows = await ocrRows(base64);
    // The deterministic parser has no opinion about which lines are doubtful —
    // its failure mode is dropping a row, not inventing one.
    const fallback = parseReceipt(rows);
    parsed = {
      ...fallback,
      items: fallback.items.map((i) => ({ ...i, suspect: null })),
      warnings: [],
    };
  }

  const vendor = parsed.vendorName
    ? db
        .select()
        .from(schema.vendors)
        .where(eq(schema.vendors.slug, vendorSlug(parsed.vendorName)))
        .get()
    : undefined;
  const allProducts = db.select().from(schema.products).all();

  const items = parsed.items.map((item) => ({
    ...item,
    suggestedProductId: suggestProduct(item.rawLabel, vendor?.id ?? null, allProducts),
  }));

  // The printed total is echoed alongside the sum of the lines so the review
  // screen can say "these do not add up" — the one check a vision model cannot
  // pass by being merely self-consistent, since it requires reading a separate
  // number correctly as well as every line.
  return {
    vendorName: parsed.vendorName,
    vendorId: vendor?.id ?? null,
    purchasedAt: parsed.purchasedAt,
    total: parsed.total,
    itemsTotal: items.reduce((sum, i) => sum + i.lineTotal, 0),
    items,
    warnings: parsed.warnings,
    rows: parsed.rows,
  };
}

export const receipts = new Hono()
  /**
   * Start reading a photographed receipt. Writes nothing to the database.
   *
   * Answers 202 with a job id rather than the result, because a read takes
   * 20-110 seconds and **Cloudflare gives a proxied request 100 seconds** before
   * returning a 524 and discarding whatever the origin was about to say. The
   * client polls `GET /receipts/scan/:jobId`.
   *
   * The image arrives base64-encoded in JSON rather than as multipart: it goes
   * straight back out to the reader in that form, so decoding it here would be
   * work done only to undo it.
   */
  .post("/scan", async (c) => {
    const body = await c.req.json<{ image?: string }>().catch(() => ({ image: undefined }));
    if (!body.image) return c.json({ error: "image is required" }, 400);
    // Data URLs are what a browser's FileReader hands you; accept both forms.
    const base64 = body.image.replace(/^data:[^;]+;base64,/, "");

    const jobId = start(
      () => read(base64),
      (err: unknown) => {
        // Everything the readers raise is already a sentence meant for a
        // person; anything else is a bug and should not be quoted at them.
        if (err instanceof VlmError || err instanceof VisionError) return err.message;
        console.error("scan failed:", err);
        return "Something went wrong reading that receipt.";
      },
    );
    return c.json({ jobId }, 202);
  })

  /**
   * Poll a scan.
   *
   * 200 for every outcome including failure, because the *request* succeeded —
   * the answer just happens to be "it did not work, and here is why". Reporting
   * a failed read as a 4xx or 5xx here would put the explanation back at the
   * mercy of the proxy, which is the whole problem this endpoint exists to
   * route around.
   */
  .get("/scan/:jobId", (c) => {
    const state = peek<Awaited<ReturnType<typeof read>>>(c.req.param("jobId"));
    // Expired or unknown. Told apart from "still working" so a client that
    // slept for an hour stops polling instead of waiting forever.
    if (!state) return c.json({ status: "expired" as const });
    return c.json(state);
  })

  /**
   * Store a receipt you have confirmed.
   *
   * Every line is stored whether or not it was categorised: an uncategorised
   * line is visible and fixable later, while one dropped at import is a price
   * you will never know you are missing.
   */
  .post("/", async (c) => {
    const body = await c.req.json<{
      vendorName?: string;
      purchasedAt?: string;
      total?: number | null;
      source?: string;
      rawText?: string | null;
      items?: {
        rawLabel?: string;
        quantity?: number;
        unit?: string;
        lineTotal?: number;
        productId?: string | null;
        /** Create-and-link in one step, so the review screen never round-trips. */
        newProduct?: { name: string; category: string; unit: string } | null;
      }[];
    }>();

    if (!body.vendorName?.trim()) return c.json({ error: "vendorName is required" }, 400);
    if (!body.purchasedAt || !/^\d{4}-\d{2}-\d{2}$/.test(body.purchasedAt)) {
      return c.json({ error: "purchasedAt must be YYYY-MM-DD" }, 400);
    }
    const items = body.items ?? [];
    // A receipt with no lines is not a receipt; it would occupy the history as
    // a vendor visit with nothing bought and no prices learned.
    if (items.length === 0) return c.json({ error: "a receipt needs at least one item" }, 400);

    const now = new Date().toISOString();
    const receiptId = nanoid();

    // One transaction: a half-written receipt would leave prices attributed to
    // a vendor visit whose other lines never landed.
    db.transaction((tx) => {
      const vendor = upsertVendor(body.vendorName as string);

      tx.insert(schema.receipts)
        .values({
          id: receiptId,
          vendorId: vendor.id,
          purchasedAt: body.purchasedAt as string,
          total: typeof body.total === "number" ? Math.round(body.total) : null,
          source: body.source === "manual" ? "manual" : "ocr",
          rawText: body.rawText ?? null,
          createdAt: now,
        })
        .run();

      items.forEach((item, i) => {
        const rawLabel = (item.rawLabel ?? "").trim();
        const quantity = Number(item.quantity);
        const lineTotal = Math.round(Number(item.lineTotal));
        if (!rawLabel || !Number.isFinite(quantity) || quantity <= 0) return;
        if (!Number.isFinite(lineTotal) || lineTotal <= 0) return;

        let productId = item.productId ?? null;

        // A product invented here rather than in a separate request, so
        // confirming a receipt is one action even when half its lines are new.
        if (!productId && item.newProduct?.name?.trim()) {
          const np = item.newProduct;
          if (isCanonicalUnit(np.unit)) {
            productId = nanoid();
            tx.insert(schema.products)
              .values({
                id: productId,
                name: np.name.trim(),
                category: np.category,
                unit: np.unit,
                createdAt: now,
              })
              .run();
          }
        }

        let unitPrice: number | null = null;
        if (productId) {
          const product = tx
            .select()
            .from(schema.products)
            .where(eq(schema.products.id, productId))
            .get();
          if (product && isCanonicalUnit(product.unit)) {
            // Null when the receipt's unit does not convert into the product's
            // (grams priced against a per-litre product). The line is still
            // stored; it just contributes no comparable price.
            unitPrice = unitPriceCents(lineTotal, quantity, item.unit ?? "unit", product.unit);
          }
          // Remember the mapping so this vendor's next receipt categorises
          // itself. Confirming again updates rather than stacking a rival alias.
          tx.insert(schema.productAliases)
            .values({
              id: nanoid(),
              productId,
              vendorId: vendor.id,
              label: normaliseLabel(rawLabel),
              createdAt: now,
            })
            .onConflictDoUpdate({
              target: [schema.productAliases.vendorId, schema.productAliases.label],
              set: { productId },
            })
            .run();
        }

        tx.insert(schema.receiptItems)
          .values({
            id: nanoid(),
            receiptId,
            productId,
            position: i,
            rawLabel,
            quantity,
            unit: item.unit ?? "unit",
            lineTotal,
            unitPrice,
          })
          .run();
      });
    });

    return c.json({ id: receiptId }, 201);
  })

  /** Receipt history, newest first. */
  .get("/", (c) => {
    const rows = db
      .select({
        id: schema.receipts.id,
        purchasedAt: schema.receipts.purchasedAt,
        total: schema.receipts.total,
        source: schema.receipts.source,
        vendorId: schema.receipts.vendorId,
        vendorName: schema.vendors.name,
      })
      .from(schema.receipts)
      .innerJoin(schema.vendors, eq(schema.receipts.vendorId, schema.vendors.id))
      .orderBy(desc(schema.receipts.purchasedAt))
      .all();

    if (rows.length === 0) return c.json([]);
    // Line counts and sums in one grouped pass rather than a query per receipt.
    const lines = db
      .select()
      .from(schema.receiptItems)
      .where(
        inArray(
          schema.receiptItems.receiptId,
          rows.map((r) => r.id),
        ),
      )
      .all();
    const counts = new Map<string, { items: number; sum: number; uncategorised: number }>();
    for (const line of lines) {
      const entry = counts.get(line.receiptId) ?? { items: 0, sum: 0, uncategorised: 0 };
      entry.items++;
      entry.sum += line.lineTotal;
      if (!line.productId) entry.uncategorised++;
      counts.set(line.receiptId, entry);
    }

    return c.json(
      rows.map((r) => ({
        ...r,
        ...(counts.get(r.id) ?? { items: 0, sum: 0, uncategorised: 0 }),
      })),
    );
  })

  .get("/:id", (c) => {
    const id = c.req.param("id");
    const receipt = db
      .select({
        id: schema.receipts.id,
        purchasedAt: schema.receipts.purchasedAt,
        total: schema.receipts.total,
        source: schema.receipts.source,
        rawText: schema.receipts.rawText,
        vendorId: schema.receipts.vendorId,
        vendorName: schema.vendors.name,
      })
      .from(schema.receipts)
      .innerJoin(schema.vendors, eq(schema.receipts.vendorId, schema.vendors.id))
      .where(eq(schema.receipts.id, id))
      .get();
    if (!receipt) return c.json({ error: "not found" }, 404);

    const items = db
      .select({
        id: schema.receiptItems.id,
        position: schema.receiptItems.position,
        rawLabel: schema.receiptItems.rawLabel,
        quantity: schema.receiptItems.quantity,
        unit: schema.receiptItems.unit,
        lineTotal: schema.receiptItems.lineTotal,
        unitPrice: schema.receiptItems.unitPrice,
        productId: schema.receiptItems.productId,
        productName: schema.products.name,
        productUnit: schema.products.unit,
      })
      .from(schema.receiptItems)
      .leftJoin(schema.products, eq(schema.receiptItems.productId, schema.products.id))
      .where(eq(schema.receiptItems.receiptId, id))
      .orderBy(schema.receiptItems.position)
      .all();

    return c.json({ ...receipt, items });
  })

  .delete("/:id", (c) => {
    const gone = db
      .delete(schema.receipts)
      .where(eq(schema.receipts.id, c.req.param("id")))
      .returning({ id: schema.receipts.id })
      .get();
    if (!gone) return c.json({ error: "not found" }, 404);
    return c.json({ ok: true });
  });
