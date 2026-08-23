import { and, desc, eq, gte, inArray } from "drizzle-orm";
import { db } from "../db/index.js";
import * as schema from "../db/schema.js";

/**
 * What a product costs, and where it is cheapest.
 *
 * "Cheapest around me" is answered entirely from your own receipts: a vendor
 * has a price for a product because you once bought it there. There is no shelf
 * data, no scraping, and nothing about a shop you have never been to.
 */

/**
 * How far back a price still counts, in days.
 *
 * A price is an observation with a date, not a fact. Beyond about a season the
 * observation is worse than no information: it will happily win a "cheapest"
 * comparison against a vendor whose price you checked last week, and send you
 * across town for a number that no longer exists.
 */
export const PRICE_WINDOW_DAYS = 120;

export interface VendorPrice {
  /** The receipt line this price was observed on. Absent on aggregates. */
  id?: string;
  vendorId: string;
  vendorName: string;
  /** Cents per the product's canonical unit. */
  unitPrice: number;
  /** When this price was observed (YYYY-MM-DD). */
  observedAt: string;
}

function windowStart(days = PRICE_WINDOW_DAYS): string {
  return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * The current price of each given product at each vendor that sells it.
 *
 * "Current" is the most recent observation per (product, vendor) inside the
 * window, not the cheapest one ever seen there. Taking the minimum would
 * quietly plan your shopping around a promotion that ended in March.
 *
 * One query for every product rather than one per product: the shopping list
 * asks about twenty at once, and this runs on a Raspberry Pi.
 */
export function currentPrices(productIds: string[]): Map<string, VendorPrice[]> {
  const out = new Map<string, VendorPrice[]>();
  if (productIds.length === 0) return out;

  const rows = db
    .select({
      productId: schema.receiptItems.productId,
      unitPrice: schema.receiptItems.unitPrice,
      vendorId: schema.receipts.vendorId,
      vendorName: schema.vendors.name,
      observedAt: schema.receipts.purchasedAt,
    })
    .from(schema.receiptItems)
    .innerJoin(schema.receipts, eq(schema.receiptItems.receiptId, schema.receipts.id))
    .innerJoin(schema.vendors, eq(schema.receipts.vendorId, schema.vendors.id))
    .where(
      and(
        inArray(schema.receiptItems.productId, productIds),
        gte(schema.receipts.purchasedAt, windowStart()),
      ),
    )
    // Newest first, so the first row seen for a (product, vendor) pair is the
    // current one and the rest can be skipped.
    .orderBy(desc(schema.receipts.purchasedAt))
    .all();

  const seen = new Set<string>();
  for (const row of rows) {
    // An uncategorised line has no product, and a line whose units did not
    // convert has no comparable price. Neither is a price for anything.
    if (!row.productId || row.unitPrice === null) continue;
    const pair = `${row.productId} ${row.vendorId}`;
    if (seen.has(pair)) continue;
    seen.add(pair);
    const price: VendorPrice = {
      vendorId: row.vendorId,
      vendorName: row.vendorName,
      unitPrice: row.unitPrice,
      observedAt: row.observedAt,
    };
    const list = out.get(row.productId);
    if (list) list.push(price);
    else out.set(row.productId, [price]);
  }

  for (const list of out.values()) list.sort((a, b) => a.unitPrice - b.unitPrice);
  return out;
}

/** The cheapest current price for each product, or nothing if it has no history. */
export function cheapestPrices(productIds: string[]): Map<string, VendorPrice> {
  const out = new Map<string, VendorPrice>();
  for (const [productId, list] of currentPrices(productIds)) {
    // Already sorted ascending by `currentPrices`.
    if (list[0]) out.set(productId, list[0]);
  }
  return out;
}

/**
 * Every price ever observed for one product, oldest first: the price-over-time
 * series. Unwindowed on purpose, because this is the history view, where a
 * price that has since gone stale is the actual subject rather than a
 * distraction.
 */
export function priceHistory(productId: string): VendorPrice[] {
  return db
    .select({
      id: schema.receiptItems.id,
      vendorId: schema.receipts.vendorId,
      vendorName: schema.vendors.name,
      unitPrice: schema.receiptItems.unitPrice,
      observedAt: schema.receipts.purchasedAt,
    })
    .from(schema.receiptItems)
    .innerJoin(schema.receipts, eq(schema.receiptItems.receiptId, schema.receipts.id))
    .innerJoin(schema.vendors, eq(schema.receipts.vendorId, schema.vendors.id))
    .where(eq(schema.receiptItems.productId, productId))
    .orderBy(schema.receipts.purchasedAt)
    .all()
    .flatMap((r) =>
      r.unitPrice === null
        ? []
        : [
            {
              id: r.id,
              vendorId: r.vendorId,
              vendorName: r.vendorName,
              unitPrice: r.unitPrice,
              observedAt: r.observedAt,
            },
          ],
    );
}
