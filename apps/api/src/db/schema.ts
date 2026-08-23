import { integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

/**
 * Money is stored in whole cents, everywhere, as an integer. SQLite has no
 * decimal type and a euro-denominated REAL cannot represent 8.99 exactly, so
 * summing a shopping list in floats drifts. Nothing here is ever a float euro.
 */

/**
 * A shop. Prices are only ever compared *between* vendors, so a vendor exists
 * the moment a receipt names one — there is no catalog of shops to pick from,
 * and no notion of a shop you have never bought anything at. That is the whole
 * price model: "cheapest around me" means cheapest among the tills you have
 * actually stood at.
 */
export const vendors = sqliteTable("vendors", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  /** Uppercased, punctuation-stripped `name`, so "E.Leclerc" and "E LECLERC"
   *  are one vendor rather than two. Matched on, never displayed. */
  slug: text("slug").notNull().unique(),
  createdAt: text("created_at").notNull(),
});

/**
 * A grocery item in the abstract — "Chicken breast", not "PLT BLC FILET 4X".
 * This is the thing a price history belongs to and a recipe asks for.
 */
export const products = sqliteTable("products", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  category: text("category").notNull(), // produce | meat | fish | dairy | pantry | frozen | bakery | household | other
  /**
   * The unit this product's price is quoted in: "kg", "L", or "unit".
   *
   * Fixed per product rather than per purchase, because a price history is only
   * comparable if every entry is in the same unit — €/kg from one receipt and
   * €/unit from another are not two prices for the same thing. Purchases in any
   * unit are converted into this one on the way in (see lib/units.ts).
   */
  unit: text("unit").notNull(),
  createdAt: text("created_at").notNull(),
});

/**
 * A raw receipt label mapped to a product — what makes OCR get better with use.
 *
 * Scoped to a vendor because the labels are: Lidl's "PLT BLC" and Carrefour's
 * "FIL POULET" are the same product but nothing about the strings says so. Once
 * you have confirmed a label once, that vendor's receipts categorise themselves.
 */
export const productAliases = sqliteTable(
  "product_aliases",
  {
    id: text("id").primaryKey(),
    productId: text("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    vendorId: text("vendor_id")
      .notNull()
      .references(() => vendors.id, { onDelete: "cascade" }),
    /** Normalised (uppercased, collapsed whitespace) printed label. */
    label: text("label").notNull(),
    createdAt: text("created_at").notNull(),
  },
  // One label at one vendor means one product. Re-confirming it updates rather
  // than stacking a second, contradictory mapping.
  (t) => [uniqueIndex("product_aliases_vendor_label").on(t.vendorId, t.label)],
);

/** One shopping trip. */
export const receipts = sqliteTable("receipts", {
  id: text("id").primaryKey(),
  vendorId: text("vendor_id")
    .notNull()
    .references(() => vendors.id, { onDelete: "cascade" }),
  purchasedAt: text("purchased_at").notNull(), // YYYY-MM-DD
  /** Printed total in cents. Kept to check the parsed lines add up. */
  total: integer("total"),
  /** "ocr" or "manual" — how the lines got here, for when a price looks wrong. */
  source: text("source").notNull(),
  /** Full OCR text, kept so a bad parse can be re-read without the photo. */
  rawText: text("raw_text"),
  createdAt: text("created_at").notNull(),
});

/**
 * One line of one receipt. This table *is* the price history: a price is an
 * observation of what something cost at a vendor on a day, so there is no
 * separate prices table to drift out of sync with the receipts.
 */
export const receiptItems = sqliteTable("receipt_items", {
  id: text("id").primaryKey(),
  receiptId: text("receipt_id")
    .notNull()
    .references(() => receipts.id, { onDelete: "cascade" }),
  /**
   * Null until the line is categorised. A line always survives being
   * unrecognised — an uncategorised item is visible and fixable, whereas one
   * dropped at import is a silently missing price.
   */
  productId: text("product_id").references(() => products.id, { onDelete: "set null" }),
  position: integer("position").notNull(),
  /** Exactly as printed, so a mis-parse can always be traced back. */
  rawLabel: text("raw_label").notNull(),
  /** Quantity as printed, in `unit` — 1.234 kg, 6 unit, 0.75 L. */
  quantity: real("quantity").notNull(),
  unit: text("unit").notNull(),
  /** What this line cost, in cents. */
  lineTotal: integer("line_total").notNull(),
  /**
   * Price per the *product's* canonical unit, in cents — €/kg, €/L, €/unit.
   *
   * Derived from lineTotal/quantity at write time and stored, because it is the
   * only number the whole app compares on and recomputing it means re-deriving
   * the unit conversion on every read. Null while the line is uncategorised:
   * without a product there is no canonical unit to normalise into.
   */
  unitPrice: integer("unit_price"),
});

/** Something you cook. */
export const recipes = sqliteTable("recipes", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  /** The protein it is built around — what the weekly plan varies on. */
  protein: text("protein").notNull(), // chicken | beef | pork | fish | eggs | legumes | tofu | none
  /** Hands-on + cooking time, in whole minutes. */
  timeMinutes: integer("time_minutes").notNull(),
  /** Portions one batch yields — the unit the plan scales in. */
  servings: integer("servings").notNull(),
  /** What you need to cook it: ["oven", "blender"]. Filtered on when planning. */
  equipment: text("equipment", { mode: "json" }).$type<string[]>().notNull(),
  steps: text("steps").notNull().default(""),
  notes: text("notes").notNull().default(""),
  createdAt: text("created_at").notNull(),
});

export const recipeIngredients = sqliteTable("recipe_ingredients", {
  id: text("id").primaryKey(),
  recipeId: text("recipe_id")
    .notNull()
    .references(() => recipes.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  /**
   * Null for an ingredient with no product yet — salt, or something you have
   * never bought. It still shows on the shopping list, just without a price.
   */
  productId: text("product_id").references(() => products.id, { onDelete: "set null" }),
  /** What the recipe calls it, which is not always the product's name. */
  label: text("label").notNull(),
  quantity: real("quantity").notNull(),
  unit: text("unit").notNull(),
});

/** One week's batch cook. */
export const plans = sqliteTable("plans", {
  id: text("id").primaryKey(),
  /** The Monday of the week this plan is for (YYYY-MM-DD). */
  weekOf: text("week_of").notNull(),
  createdAt: text("created_at").notNull(),
});

export const planRecipes = sqliteTable("plan_recipes", {
  id: text("id").primaryKey(),
  planId: text("plan_id")
    .notNull()
    .references(() => plans.id, { onDelete: "cascade" }),
  recipeId: text("recipe_id")
    .notNull()
    .references(() => recipes.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  /** Portions wanted this week; scales the ingredient quantities. */
  servings: integer("servings").notNull(),
});

/**
 * A line of the shopping list, materialised rather than derived on read.
 *
 * It has to persist: `owned` is a decision you make while standing in your
 * kitchen ("I already have rice"), and it would be lost on every refresh if the
 * list were recomputed from the plan each time. The vendor and price are frozen
 * here too, so the list you shop from is the list you were quoted — a receipt
 * scanned mid-week cannot silently reprice the list in your hand.
 */
export const planItems = sqliteTable("plan_items", {
  id: text("id").primaryKey(),
  planId: text("plan_id")
    .notNull()
    .references(() => plans.id, { onDelete: "cascade" }),
  productId: text("product_id").references(() => products.id, { onDelete: "set null" }),
  label: text("label").notNull(),
  /** Total needed across every recipe in the plan, in `unit`. */
  quantity: real("quantity").notNull(),
  unit: text("unit").notNull(),
  /** Cheapest vendor known for this product; null when it has no price history. */
  vendorId: text("vendor_id").references(() => vendors.id, { onDelete: "set null" }),
  /** That vendor's price per canonical unit, in cents. Null with no history. */
  unitPrice: integer("unit_price"),
  /** Already in the cupboard — kept on the list, struck through, not bought. */
  owned: integer("owned", { mode: "boolean" }).notNull().default(false),
});
