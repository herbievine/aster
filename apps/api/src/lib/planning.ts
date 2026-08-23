import { type CanonicalUnit, convert, isCanonicalUnit } from "./units.js";

/**
 * Turning chosen recipes into one shopping list, and costing them.
 *
 * The two jobs share this module because they are the same arithmetic run for
 * different reasons: what a plan costs is what its aggregated ingredients cost,
 * and you cannot know that without aggregating them first.
 */

export interface Ingredient {
  productId: string | null;
  label: string;
  quantity: number;
  unit: string;
}

export interface ProductRef {
  id: string;
  name: string;
  unit: string;
}

/** One line of the shopping list: everything the plan needs of one thing. */
export interface AggregatedItem {
  productId: string | null;
  label: string;
  /** In `unit`, which is the product's canonical unit when there is a product. */
  quantity: number;
  unit: string;
}

/**
 * The key an ingredient aggregates under.
 *
 * A product is its own key, so "poulet" and "blanc de poulet" merge into one
 * line once both point at Chicken breast. Without a product there is nothing to
 * merge on but the words, and the unit has to be part of the key too: 2 cloves
 * and 30 g of garlic cannot be added together without knowing what a clove
 * weighs.
 */
function keyOf(ing: Ingredient): string {
  if (ing.productId) return `p:${ing.productId}`;
  return `l:${ing.label.trim().toLowerCase()}|${ing.unit.trim().toLowerCase()}`;
}

/**
 * Combine every recipe's ingredients into one list, scaled to the servings the
 * plan actually wants.
 *
 * An ingredient whose unit will not convert into its product's canonical unit
 * is kept as its own separate line rather than silently coerced. 200 ml of
 * olive oil against a per-kilo product is a real ambiguity, and inventing a
 * density to resolve it would put a fabricated number on the shopping list.
 */
export function aggregate(
  recipes: { ingredients: Ingredient[]; scale: number }[],
  products: Map<string, ProductRef>,
): AggregatedItem[] {
  const out = new Map<string, AggregatedItem>();

  for (const { ingredients, scale } of recipes) {
    for (const ing of ingredients) {
      const wanted = ing.quantity * scale;
      const product = ing.productId ? products.get(ing.productId) : undefined;

      let quantity = wanted;
      let unit = ing.unit;
      let productId = ing.productId;

      if (product && isCanonicalUnit(product.unit)) {
        const converted = convert(wanted, ing.unit, product.unit);
        if (converted === null) {
          // Units of a different kind. Drop the product link for this line so it
          // aggregates on its words instead, and no price is claimed for it.
          productId = null;
        } else {
          quantity = converted;
          unit = product.unit;
        }
      }

      const item: Ingredient = { productId, label: ing.label, quantity, unit };
      const key = keyOf(item);
      const existing = out.get(key);
      if (existing) {
        existing.quantity += quantity;
        continue;
      }
      out.set(key, {
        productId,
        // The product's name wins when there is one, so the list reads as
        // things you buy rather than as whatever each recipe happened to call
        // them.
        label: productId ? (products.get(productId)?.name ?? ing.label) : ing.label,
        quantity,
        unit,
      });
    }
  }

  // Rounded once, at the end: rounding each contribution would drift on a
  // recipe scaled to an awkward number of servings.
  for (const item of out.values()) {
    item.quantity = Math.round(item.quantity * 1000) / 1000;
  }
  return [...out.values()];
}

/**
 * What a list of aggregated items costs, in cents, given a price per product.
 *
 * Items with no product or no known price contribute nothing to the total and
 * are counted separately, so the caller can say "about 24 EUR, 3 items unpriced"
 * rather than presenting a confident undercount.
 */
export function costOf(
  items: AggregatedItem[],
  prices: Map<string, { unitPrice: number }>,
): { total: number; unpriced: number } {
  let total = 0;
  let unpriced = 0;
  for (const item of items) {
    const price = item.productId ? prices.get(item.productId) : undefined;
    if (!price) {
      unpriced++;
      continue;
    }
    total += item.quantity * price.unitPrice;
  }
  return { total: Math.round(total), unpriced };
}

/**
 * Choose `count` recipes, cheapest-first but varied.
 *
 * Picking the N cheapest outright would hand you the same lentil stew four
 * times, which is the failure mode this whole app exists to avoid: the point is
 * to stop thinking about food, and a plan you will not eat costs more than the
 * one you did not pick. So a protein already in the plan is penalised, and the
 * penalty grows each time it repeats.
 *
 * Deliberately deterministic rather than random. The same inputs give the same
 * plan, which is what makes "adjust it individually" comprehensible: swapping
 * one meal does not reshuffle the other three.
 */
export function suggest<
  T extends {
    id: string;
    protein: string;
    costPerServing: number | null;
    unpricedIngredients: number;
  },
>(
  candidates: T[],
  count: number,
  /** Recipes planned recently, most recent first. Penalised, never excluded. */
  recentlyPlanned: string[],
): T[] {
  /**
   * What one unpriced ingredient is assumed to cost per serving, in cents.
   *
   * Without this an ingredient you have never bought counts as free, so the
   * recipes ranked cheapest are the ones the app knows least about — exactly
   * backwards. A dhal whose lentils have no price would beat a costed stir-fry
   * on the strength of the missing data alone.
   *
   * The number is a guess, and deliberately a middling one: high enough that
   * ignorance is not rewarded, low enough that a recipe with one unknown
   * ingredient is not banished. It only ever affects ranking — the price shown
   * on screen stays the honest priced-only total.
   */
  const UNKNOWN_INGREDIENT_COST = 60;
  /** Cents of notional cost added per repeat of a protein already in the plan. */
  const REPEAT_PENALTY = 250;
  /** Cents added for having been planned recently, decaying with age. */
  const RECENCY_PENALTY = 200;

  const recencyRank = new Map(recentlyPlanned.map((id, i) => [id, i]));
  const chosen: T[] = [];
  const proteinUse = new Map<string, number>();
  const pool = [...candidates];

  while (chosen.length < count && pool.length > 0) {
    let bestIndex = 0;
    let bestScore = Number.POSITIVE_INFINITY;

    for (let i = 0; i < pool.length; i++) {
      const recipe = pool[i];
      const base =
        (recipe.costPerServing ?? 0) + recipe.unpricedIngredients * UNKNOWN_INGREDIENT_COST;
      const repeats = proteinUse.get(recipe.protein) ?? 0;
      const rank = recencyRank.get(recipe.id);
      const recency =
        rank === undefined
          ? 0
          : (RECENCY_PENALTY * (recentlyPlanned.length - rank)) / recentlyPlanned.length;
      const score = base + repeats * REPEAT_PENALTY + recency;
      // Ties break on the earlier candidate, and candidates arrive in a stable
      // order, so the whole selection is reproducible.
      if (score < bestScore) {
        bestScore = score;
        bestIndex = i;
      }
    }

    const [picked] = pool.splice(bestIndex, 1);
    chosen.push(picked);
    proteinUse.set(picked.protein, (proteinUse.get(picked.protein) ?? 0) + 1);
  }

  return chosen;
}

/** The Monday of the week containing `date`, as YYYY-MM-DD. */
export function mondayOf(date: Date): string {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  // getUTCDay is 0 for Sunday, which belongs to the week that started six days
  // earlier rather than the one starting tomorrow.
  const offset = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - offset);
  return d.toISOString().slice(0, 10);
}

export type { CanonicalUnit };
