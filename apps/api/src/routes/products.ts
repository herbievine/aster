import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { nanoid } from "nanoid";
import { db } from "../db/index.js";
import * as schema from "../db/schema.js";
import { cheapestPrices, currentPrices, priceHistory } from "../lib/prices.js";
import { isCanonicalUnit } from "../lib/units.js";

export const PRODUCT_CATEGORIES = [
  "produce",
  "meat",
  "fish",
  "dairy",
  "bakery",
  "pantry",
  "frozen",
  "drinks",
  "household",
  "other",
] as const;

const isCategory = (s: unknown): s is string =>
  typeof s === "string" && (PRODUCT_CATEGORIES as readonly string[]).includes(s);

export const products = new Hono()
  /**
   * Every product with its cheapest current price. One payload: the list is in
   * the low hundreds even after a year of shopping, and the alternative is the
   * client firing a price request per row.
   */
  .get("/", (c) => {
    const rows = db.select().from(schema.products).orderBy(schema.products.name).all();
    const prices = cheapestPrices(rows.map((p) => p.id));
    return c.json(
      rows.map((p) => ({
        ...p,
        // Null means no price inside the freshness window, which is different
        // from "free" and different from "never bought" only in degree. The
        // client renders all three the same way: no price yet.
        cheapest: prices.get(p.id) ?? null,
      })),
    );
  })

  .post("/", async (c) => {
    const body = await c.req.json<{ name?: string; category?: string; unit?: string }>();
    const name = body.name?.trim();
    if (!name) return c.json({ error: "name is required" }, 400);
    if (!isCategory(body.category)) return c.json({ error: "unknown category" }, 400);
    // The unit is fixed at creation because a product's whole price history is
    // denominated in it; changing it later would silently rescale every past
    // observation by 1000.
    if (!body.unit || !isCanonicalUnit(body.unit)) {
      return c.json({ error: "unit must be kg, L or unit" }, 400);
    }
    const row = {
      id: nanoid(),
      name,
      category: body.category,
      unit: body.unit,
      createdAt: new Date().toISOString(),
    };
    db.insert(schema.products).values(row).run();
    return c.json(row, 201);
  })

  /** One product, its price at every vendor, and the full series over time. */
  .get("/:id", (c) => {
    const id = c.req.param("id");
    const product = db.select().from(schema.products).where(eq(schema.products.id, id)).get();
    if (!product) return c.json({ error: "not found" }, 404);
    return c.json({
      ...product,
      vendors: currentPrices([id]).get(id) ?? [],
      history: priceHistory(id),
    });
  })

  /**
   * Rename or recategorise. The unit is deliberately not editable here: see the
   * note on creation.
   */
  .patch("/:id", async (c) => {
    const id = c.req.param("id");
    const body = await c.req.json<{ name?: string; category?: string }>();
    const patch: Partial<typeof schema.products.$inferInsert> = {};
    if (body.name !== undefined) {
      const name = body.name.trim();
      if (!name) return c.json({ error: "name cannot be empty" }, 400);
      patch.name = name;
    }
    if (body.category !== undefined) {
      if (!isCategory(body.category)) return c.json({ error: "unknown category" }, 400);
      patch.category = body.category;
    }
    if (Object.keys(patch).length === 0) return c.json({ error: "nothing to update" }, 400);
    const updated = db
      .update(schema.products)
      .set(patch)
      .where(eq(schema.products.id, id))
      .returning()
      .get();
    if (!updated) return c.json({ error: "not found" }, 404);
    return c.json(updated);
  })

  /**
   * Delete a product. Its receipt lines survive as uncategorised rather than
   * cascading away (`ON DELETE SET NULL`): the money was still spent, and
   * deleting a mis-created product should not erase a receipt you photographed.
   */
  .delete("/:id", (c) => {
    const id = c.req.param("id");
    const gone = db
      .delete(schema.products)
      .where(eq(schema.products.id, id))
      .returning({ id: schema.products.id })
      .get();
    if (!gone) return c.json({ error: "not found" }, 404);
    return c.json({ ok: true });
  });
