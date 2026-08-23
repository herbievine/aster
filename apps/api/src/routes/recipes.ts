import { eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { nanoid } from "nanoid";
import { db } from "../db/index.js";
import * as schema from "../db/schema.js";

/** What a recipe is built around. The weekly plan varies deliberately on this. */
export const PROTEINS = [
  "chicken",
  "beef",
  "pork",
  "fish",
  "eggs",
  "legumes",
  "tofu",
  "none",
] as const;

/** What you need to cook it. Planning filters on these. */
export const EQUIPMENT = [
  "hob",
  "oven",
  "airfryer",
  "blender",
  "food-processor",
  "slow-cooker",
  "pressure-cooker",
  "rice-cooker",
  "grill",
  "none",
] as const;

const isProtein = (s: unknown): s is string =>
  typeof s === "string" && (PROTEINS as readonly string[]).includes(s);

interface IngredientInput {
  productId?: string | null;
  label?: string;
  quantity?: number;
  unit?: string;
}

interface RecipeInput {
  name?: string;
  protein?: string;
  timeMinutes?: number;
  servings?: number;
  equipment?: string[];
  steps?: string;
  notes?: string;
  ingredients?: IngredientInput[];
}

/** An ingredient that has been through `validate` and has no optional fields left. */
interface Ingredient {
  productId: string | null;
  label: string;
  quantity: number;
  unit: string;
}

interface Recipe {
  name: string;
  protein: string;
  timeMinutes: number;
  servings: number;
  equipment: string[];
  steps: string;
  notes: string;
  ingredients: Ingredient[];
}

/**
 * Validate and normalise a recipe payload. Returns an error string rather than
 * throwing, so create and update share one set of rules and one set of messages.
 */
function validate(body: RecipeInput): { error: string } | { value: Recipe } {
  const name = body.name?.trim();
  if (!name) return { error: "name is required" };
  if (!isProtein(body.protein)) return { error: "unknown protein" };
  const timeMinutes = Number(body.timeMinutes);
  if (!Number.isFinite(timeMinutes) || timeMinutes <= 0) {
    return { error: "timeMinutes must be a positive number" };
  }
  const servings = Number(body.servings);
  // Servings is the unit the plan scales in, so a zero here would divide the
  // whole shopping list by nothing.
  if (!Number.isFinite(servings) || servings <= 0) {
    return { error: "servings must be a positive number" };
  }
  const equipment = (body.equipment ?? []).filter((e): e is string =>
    (EQUIPMENT as readonly string[]).includes(e),
  );

  const ingredients: Ingredient[] = [];
  for (const raw of body.ingredients ?? []) {
    const label = raw.label?.trim();
    if (!label) continue; // a blank row in the editor, not an error
    const quantity = Number(raw.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      return { error: `"${label}" needs a positive quantity` };
    }
    ingredients.push({
      productId: raw.productId ?? null,
      label,
      quantity,
      unit: raw.unit?.trim() || "unit",
    });
  }
  if (ingredients.length === 0) return { error: "a recipe needs at least one ingredient" };

  return {
    value: {
      name,
      protein: body.protein,
      timeMinutes: Math.round(timeMinutes),
      servings: Math.round(servings),
      equipment,
      steps: body.steps ?? "",
      notes: body.notes ?? "",
      ingredients,
    },
  };
}

/** Replace a recipe's ingredient rows. Used by both create and update. */
function writeIngredients(tx: typeof db, recipeId: string, ingredients: Ingredient[]): void {
  tx.delete(schema.recipeIngredients).where(eq(schema.recipeIngredients.recipeId, recipeId)).run();
  tx.insert(schema.recipeIngredients)
    .values(
      ingredients.map((ing, i) => ({
        id: nanoid(),
        recipeId,
        position: i,
        productId: ing.productId,
        label: ing.label,
        quantity: ing.quantity,
        unit: ing.unit,
      })),
    )
    .run();
}

export const recipes = new Hono()
  /** Every recipe with its ingredient count. The list view needs nothing more. */
  .get("/", (c) => {
    const rows = db.select().from(schema.recipes).orderBy(schema.recipes.name).all();
    if (rows.length === 0) return c.json([]);
    const ings = db
      .select({ recipeId: schema.recipeIngredients.recipeId })
      .from(schema.recipeIngredients)
      .where(
        inArray(
          schema.recipeIngredients.recipeId,
          rows.map((r) => r.id),
        ),
      )
      .all();
    const counts = new Map<string, number>();
    for (const i of ings) counts.set(i.recipeId, (counts.get(i.recipeId) ?? 0) + 1);
    return c.json(rows.map((r) => ({ ...r, ingredientCount: counts.get(r.id) ?? 0 })));
  })

  .post("/", async (c) => {
    const result = validate(await c.req.json<RecipeInput>());
    if ("error" in result) return c.json({ error: result.error }, 400);
    const v = result.value;
    const id = nanoid();
    db.transaction((tx) => {
      tx.insert(schema.recipes)
        .values({
          id,
          name: v.name,
          protein: v.protein,
          timeMinutes: v.timeMinutes,
          servings: v.servings,
          equipment: v.equipment,
          steps: v.steps,
          notes: v.notes,
          createdAt: new Date().toISOString(),
        })
        .run();
      writeIngredients(tx as unknown as typeof db, id, v.ingredients);
    });
    return c.json({ id }, 201);
  })

  .get("/:id", (c) => {
    const id = c.req.param("id");
    const recipe = db.select().from(schema.recipes).where(eq(schema.recipes.id, id)).get();
    if (!recipe) return c.json({ error: "not found" }, 404);
    const ingredients = db
      .select({
        id: schema.recipeIngredients.id,
        position: schema.recipeIngredients.position,
        productId: schema.recipeIngredients.productId,
        label: schema.recipeIngredients.label,
        quantity: schema.recipeIngredients.quantity,
        unit: schema.recipeIngredients.unit,
        productName: schema.products.name,
        productUnit: schema.products.unit,
      })
      .from(schema.recipeIngredients)
      .leftJoin(schema.products, eq(schema.recipeIngredients.productId, schema.products.id))
      .where(eq(schema.recipeIngredients.recipeId, id))
      .orderBy(schema.recipeIngredients.position)
      .all();
    return c.json({ ...recipe, ingredients });
  })

  /**
   * Full replace, not a patch. A recipe is edited on one screen with every
   * field on it, so a partial update would only ever mean "the editor forgot
   * to send something".
   */
  .put("/:id", async (c) => {
    const id = c.req.param("id");
    const exists = db
      .select({ id: schema.recipes.id })
      .from(schema.recipes)
      .where(eq(schema.recipes.id, id))
      .get();
    if (!exists) return c.json({ error: "not found" }, 404);

    const result = validate(await c.req.json<RecipeInput>());
    if ("error" in result) return c.json({ error: result.error }, 400);
    const v = result.value;

    db.transaction((tx) => {
      tx.update(schema.recipes)
        .set({
          name: v.name,
          protein: v.protein,
          timeMinutes: v.timeMinutes,
          servings: v.servings,
          equipment: v.equipment,
          steps: v.steps,
          notes: v.notes,
        })
        .where(eq(schema.recipes.id, id))
        .run();
      writeIngredients(tx as unknown as typeof db, id, v.ingredients);
    });
    return c.json({ id });
  })

  .delete("/:id", (c) => {
    const gone = db
      .delete(schema.recipes)
      .where(eq(schema.recipes.id, c.req.param("id")))
      .returning({ id: schema.recipes.id })
      .get();
    if (!gone) return c.json({ error: "not found" }, 404);
    return c.json({ ok: true });
  });
