import { desc, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { nanoid } from "nanoid";
import { db } from "../db/index.js";
import * as schema from "../db/schema.js";
import { aggregate, costOf, type Ingredient, mondayOf, suggest } from "../lib/planning.js";
import { cheapestPrices } from "../lib/prices.js";

/**
 * The weekly batch cook: pick how many meals, get a suggestion, adjust it, and
 * turn it into a shopping list priced at whichever shop is cheapest for each
 * thing.
 */

interface Selection {
  recipeId: string;
  servings: number;
}

interface LoadedRecipe {
  id: string;
  name: string;
  protein: string;
  timeMinutes: number;
  servings: number;
  equipment: string[];
  ingredients: Ingredient[];
}

/** Recipes with their ingredients attached, in two queries rather than N+1. */
function loadRecipes(ids?: string[]): LoadedRecipe[] {
  const rows = ids
    ? ids.length === 0
      ? []
      : db.select().from(schema.recipes).where(inArray(schema.recipes.id, ids)).all()
    : db.select().from(schema.recipes).all();
  if (rows.length === 0) return [];

  const ings = db
    .select()
    .from(schema.recipeIngredients)
    .where(
      inArray(
        schema.recipeIngredients.recipeId,
        rows.map((r) => r.id),
      ),
    )
    .orderBy(schema.recipeIngredients.position)
    .all();

  const byRecipe = new Map<string, Ingredient[]>();
  for (const i of ings) {
    const list = byRecipe.get(i.recipeId) ?? [];
    list.push({ productId: i.productId, label: i.label, quantity: i.quantity, unit: i.unit });
    byRecipe.set(i.recipeId, list);
  }
  return rows.map((r) => ({ ...r, ingredients: byRecipe.get(r.id) ?? [] }));
}

/** Every product, as the lookup `aggregate` needs. */
function productMap() {
  return new Map(
    db
      .select({ id: schema.products.id, name: schema.products.name, unit: schema.products.unit })
      .from(schema.products)
      .all()
      .map((p) => [p.id, p]),
  );
}

/**
 * Rewrite a plan's shopping list from its current recipe selection.
 *
 * `owned` is carried across, keyed on the item rather than its row id: ticking
 * off "I already have rice" is a fact about your cupboard, and swapping one
 * meal for another should not make you re-tick the eight things that did not
 * change.
 */
function rebuildItems(planId: string, selections: Selection[]): void {
  const previouslyOwned = new Set(
    db
      .select()
      .from(schema.planItems)
      .where(eq(schema.planItems.planId, planId))
      .all()
      .filter((i) => i.owned)
      .map((i) => i.productId ?? `label:${i.label.toLowerCase()}`),
  );

  const recipes = new Map(loadRecipes(selections.map((s) => s.recipeId)).map((r) => [r.id, r]));
  const scaled = selections.flatMap((s) => {
    const recipe = recipes.get(s.recipeId);
    if (!recipe) return [];
    return [{ ingredients: recipe.ingredients, scale: s.servings / recipe.servings }];
  });

  const items = aggregate(scaled, productMap());
  const prices = cheapestPrices(items.flatMap((i) => (i.productId ? [i.productId] : [])));

  db.delete(schema.planItems).where(eq(schema.planItems.planId, planId)).run();
  if (items.length === 0) return;

  db.insert(schema.planItems)
    .values(
      items.map((item) => {
        const price = item.productId ? prices.get(item.productId) : undefined;
        return {
          id: nanoid(),
          planId,
          productId: item.productId,
          label: item.label,
          quantity: item.quantity,
          unit: item.unit,
          // Frozen here rather than looked up on read, so the list you shop
          // from is the list you were quoted.
          vendorId: price?.vendorId ?? null,
          unitPrice: price?.unitPrice ?? null,
          owned: previouslyOwned.has(item.productId ?? `label:${item.label.toLowerCase()}`),
        };
      }),
    )
    .run();
}

/** A plan with its recipes, its list grouped by shop, and what it should cost. */
function planDetail(planId: string) {
  const plan = db.select().from(schema.plans).where(eq(schema.plans.id, planId)).get();
  if (!plan) return null;

  const chosen = db
    .select({
      id: schema.planRecipes.id,
      recipeId: schema.planRecipes.recipeId,
      servings: schema.planRecipes.servings,
      position: schema.planRecipes.position,
      name: schema.recipes.name,
      protein: schema.recipes.protein,
      timeMinutes: schema.recipes.timeMinutes,
      recipeServings: schema.recipes.servings,
      equipment: schema.recipes.equipment,
    })
    .from(schema.planRecipes)
    .innerJoin(schema.recipes, eq(schema.planRecipes.recipeId, schema.recipes.id))
    .where(eq(schema.planRecipes.planId, planId))
    .orderBy(schema.planRecipes.position)
    .all();

  const items = db
    .select({
      id: schema.planItems.id,
      productId: schema.planItems.productId,
      label: schema.planItems.label,
      quantity: schema.planItems.quantity,
      unit: schema.planItems.unit,
      unitPrice: schema.planItems.unitPrice,
      owned: schema.planItems.owned,
      vendorId: schema.planItems.vendorId,
      vendorName: schema.vendors.name,
    })
    .from(schema.planItems)
    .leftJoin(schema.vendors, eq(schema.planItems.vendorId, schema.vendors.id))
    .where(eq(schema.planItems.planId, planId))
    .all();

  const priced = items.map((i) => ({
    ...i,
    // What this line is expected to cost. Null when there is no price for it,
    // which the client shows as "no price yet" rather than as zero.
    lineCost: i.unitPrice === null ? null : Math.round(i.quantity * i.unitPrice),
  }));

  // Grouped by shop because that is how the list gets used: one group is one
  // trip. Items with no known vendor go in their own group rather than being
  // hidden — you still have to buy them.
  const groups = new Map<
    string,
    { vendorId: string | null; vendorName: string | null; items: typeof priced; total: number }
  >();
  for (const item of priced) {
    const key = item.vendorId ?? "";
    const group = groups.get(key) ?? {
      vendorId: item.vendorId,
      vendorName: item.vendorName,
      items: [] as typeof priced,
      total: 0,
    };
    group.items.push(item);
    // Something you already have is not something you are about to pay for.
    if (!item.owned && item.lineCost !== null) group.total += item.lineCost;
    groups.set(key, group);
  }

  const toBuy = priced.filter((i) => !i.owned);
  return {
    ...plan,
    recipes: chosen,
    items: priced,
    // Named vendors first, then the unpriced group, then alphabetically.
    vendors: [...groups.values()].sort((a, b) =>
      a.vendorId === null
        ? 1
        : b.vendorId === null
          ? -1
          : (a.vendorName ?? "").localeCompare(b.vendorName ?? ""),
    ),
    total: toBuy.reduce((sum, i) => sum + (i.lineCost ?? 0), 0),
    unpriced: toBuy.filter((i) => i.lineCost === null).length,
  };
}

export const plans = new Hono()
  /**
   * Propose `count` recipes for a week. Writes nothing: this is the step you
   * are meant to argue with before a plan exists.
   */
  .post("/suggest", async (c) => {
    const body = await c.req.json<{
      count?: number;
      maxTime?: number;
      equipment?: string[];
      proteins?: string[];
      /** Recipe ids to leave out, so "not that one" is one request. */
      exclude?: string[];
    }>();
    const count = Math.min(Math.max(Math.round(Number(body.count) || 4), 1), 14);

    const products = productMap();
    const excluded = new Set(body.exclude ?? []);
    const available = body.equipment;

    const candidates = loadRecipes().filter((r) => {
      if (excluded.has(r.id)) return false;
      if (body.maxTime && r.timeMinutes > body.maxTime) return false;
      if (body.proteins?.length && !body.proteins.includes(r.protein)) return false;
      // Every piece of gear a recipe needs has to be gear you have. "none" is
      // always satisfied.
      if (available?.length) {
        const needs = r.equipment.filter((e) => e !== "none");
        if (!needs.every((e) => available.includes(e))) return false;
      }
      return true;
    });

    // Cost every candidate at one serving, so recipes are compared on what a
    // meal costs rather than on how big a batch they happen to make.
    const allPrices = cheapestPrices([...products.keys()]);
    const scored = candidates.map((r) => {
      const items = aggregate([{ ingredients: r.ingredients, scale: 1 / r.servings }], products);
      const { total, unpriced } = costOf(items, allPrices);
      return {
        id: r.id,
        name: r.name,
        protein: r.protein,
        timeMinutes: r.timeMinutes,
        servings: r.servings,
        equipment: r.equipment,
        // Null when nothing in it has a price yet — an honest "unknown" that
        // `suggest` scores mid-range rather than as free.
        costPerServing: unpriced === items.length ? null : total,
        unpricedIngredients: unpriced,
      };
    });
    // Stable input order makes the whole selection reproducible.
    scored.sort((a, b) => a.name.localeCompare(b.name));

    const recent = db
      .select({ recipeId: schema.planRecipes.recipeId })
      .from(schema.planRecipes)
      .innerJoin(schema.plans, eq(schema.planRecipes.planId, schema.plans.id))
      .orderBy(desc(schema.plans.weekOf))
      .limit(24)
      .all()
      .map((r) => r.recipeId);

    return c.json({ count, suggestions: suggest(scored, count, recent) });
  })

  /** Turn a chosen set of recipes into a plan and its shopping list. */
  .post("/", async (c) => {
    const body = await c.req.json<{ weekOf?: string; recipes?: Selection[] }>();
    const selections = (body.recipes ?? []).flatMap((s) => {
      const servings = Math.round(Number(s.servings));
      if (!s.recipeId || !Number.isFinite(servings) || servings <= 0) return [];
      return [{ recipeId: s.recipeId, servings }];
    });
    if (selections.length === 0) return c.json({ error: "a plan needs at least one recipe" }, 400);

    const weekOf =
      body.weekOf && /^\d{4}-\d{2}-\d{2}$/.test(body.weekOf) ? body.weekOf : mondayOf(new Date());
    const id = nanoid();

    db.transaction(() => {
      db.insert(schema.plans).values({ id, weekOf, createdAt: new Date().toISOString() }).run();
      db.insert(schema.planRecipes)
        .values(
          selections.map((s, i) => ({
            id: nanoid(),
            planId: id,
            recipeId: s.recipeId,
            position: i,
            servings: s.servings,
          })),
        )
        .run();
      rebuildItems(id, selections);
    });

    return c.json({ id }, 201);
  })

  .get("/", (c) => {
    const rows = db.select().from(schema.plans).orderBy(desc(schema.plans.weekOf)).all();
    if (rows.length === 0) return c.json([]);
    const counts = db
      .select({ planId: schema.planRecipes.planId })
      .from(schema.planRecipes)
      .where(
        inArray(
          schema.planRecipes.planId,
          rows.map((r) => r.id),
        ),
      )
      .all();
    const byPlan = new Map<string, number>();
    for (const c2 of counts) byPlan.set(c2.planId, (byPlan.get(c2.planId) ?? 0) + 1);
    return c.json(rows.map((r) => ({ ...r, recipeCount: byPlan.get(r.id) ?? 0 })));
  })

  .get("/:id", (c) => {
    const detail = planDetail(c.req.param("id"));
    if (!detail) return c.json({ error: "not found" }, 404);
    return c.json(detail);
  })

  /**
   * Swap or rescale the meals in an existing plan, regenerating the list.
   * A full replace, because the adjust screen holds the whole selection.
   */
  .put("/:id/recipes", async (c) => {
    const id = c.req.param("id");
    const plan = db.select().from(schema.plans).where(eq(schema.plans.id, id)).get();
    if (!plan) return c.json({ error: "not found" }, 404);

    const body = await c.req.json<{ recipes?: Selection[] }>();
    const selections = (body.recipes ?? []).flatMap((s) => {
      const servings = Math.round(Number(s.servings));
      if (!s.recipeId || !Number.isFinite(servings) || servings <= 0) return [];
      return [{ recipeId: s.recipeId, servings }];
    });
    if (selections.length === 0) return c.json({ error: "a plan needs at least one recipe" }, 400);

    db.transaction(() => {
      db.delete(schema.planRecipes).where(eq(schema.planRecipes.planId, id)).run();
      db.insert(schema.planRecipes)
        .values(
          selections.map((s, i) => ({
            id: nanoid(),
            planId: id,
            recipeId: s.recipeId,
            position: i,
            servings: s.servings,
          })),
        )
        .run();
      rebuildItems(id, selections);
    });

    return c.json(planDetail(id));
  })

  /** Tick something off as already in the cupboard, or untick it. */
  .patch("/:id/items/:itemId", async (c) => {
    const body = await c.req.json<{ owned?: boolean }>();
    if (typeof body.owned !== "boolean") return c.json({ error: "owned must be a boolean" }, 400);
    const updated = db
      .update(schema.planItems)
      .set({ owned: body.owned })
      .where(eq(schema.planItems.id, c.req.param("itemId")))
      .returning()
      .get();
    if (!updated) return c.json({ error: "not found" }, 404);
    return c.json(updated);
  })

  .delete("/:id", (c) => {
    const gone = db
      .delete(schema.plans)
      .where(eq(schema.plans.id, c.req.param("id")))
      .returning({ id: schema.plans.id })
      .get();
    if (!gone) return c.json({ error: "not found" }, 404);
    return c.json({ ok: true });
  });
