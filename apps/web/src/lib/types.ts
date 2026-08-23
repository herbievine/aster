/**
 * The shapes the API returns.
 *
 * Declared here rather than inferred from the server through hono's RPC client,
 * which is what the sibling projects do. With five mounted routers and roughly
 * twenty endpoints, that inference becomes the slowest thing in the build and
 * produces error messages nobody can read. These are the same types, written
 * once, and `pnpm typecheck` still fails on either side if they drift from the
 * handlers.
 */

/** The unit a product's price is quoted in. Never mixed within one product. */
export type Unit = "kg" | "L" | "unit";

export interface Meta {
  categories: string[];
  proteins: string[];
  equipment: string[];
  units: Unit[];
  /** Whether receipt scanning is configured; false hides the camera button. */
  ocr: boolean;
  /**
   * Which reader answers. "model" sees the page and copes with any layout;
   * "ocr" is the deterministic parser, which only knows the layouts it was
   * written for. Null when scanning is off.
   */
  scanner: "model" | "ocr" | null;
}

export interface Vendor {
  id: string;
  name: string;
  slug: string;
  receipts: number;
}

/** A price seen at one shop on one day. Cents per canonical unit. */
export interface VendorPrice {
  /** The receipt line this price came from. Only present in a price history. */
  id?: string;
  vendorId: string;
  vendorName: string;
  unitPrice: number;
  observedAt: string;
}

export interface Product {
  id: string;
  name: string;
  category: string;
  unit: Unit;
  createdAt: string;
  /** Cheapest current price, or null when nothing recent is known. */
  cheapest: VendorPrice | null;
}

export interface ProductDetail extends Omit<Product, "cheapest"> {
  /** Current price at each shop that has one, cheapest first. */
  vendors: VendorPrice[];
  /** Every observation ever, oldest first — the price-over-time series. */
  history: VendorPrice[];
}

/** One line proposed by the scanner, before you have confirmed it. */
export interface ScannedItem {
  rawLabel: string;
  quantity: number;
  unit: string;
  lineTotal: number;
  /** A remembered alias, or a name match. Null when it is genuinely new. */
  suggestedProductId: string | null;
  /**
   * Why this line might be misread, or null when it passed every check. A
   * vision model can produce a self-consistent wrong line, so these are the
   * checks made against arithmetic rather than against the model's own output.
   */
  suspect: string | null;
}

export interface Scan {
  vendorName: string | null;
  vendorId: string | null;
  purchasedAt: string | null;
  /** The total printed on the receipt, for checking the lines add up. */
  total: number | null;
  itemsTotal: number;
  items: ScannedItem[];
  /** Receipt-level problems worth showing above the lines. */
  warnings: string[];
  rows: string[];
}

export interface ReceiptSummary {
  id: string;
  purchasedAt: string;
  total: number | null;
  source: string;
  vendorId: string;
  vendorName: string;
  items: number;
  sum: number;
  uncategorised: number;
}

export interface ReceiptItem {
  id: string;
  position: number;
  rawLabel: string;
  quantity: number;
  unit: string;
  lineTotal: number;
  unitPrice: number | null;
  productId: string | null;
  productName: string | null;
  productUnit: Unit | null;
}

export interface Receipt {
  id: string;
  purchasedAt: string;
  total: number | null;
  source: string;
  rawText: string | null;
  vendorId: string;
  vendorName: string;
  items: ReceiptItem[];
}

export interface RecipeSummary {
  id: string;
  name: string;
  protein: string;
  timeMinutes: number;
  servings: number;
  equipment: string[];
  steps: string;
  notes: string;
  createdAt: string;
  ingredientCount: number;
}

export interface RecipeIngredient {
  id: string;
  position: number;
  productId: string | null;
  label: string;
  quantity: number;
  unit: string;
  productName: string | null;
  productUnit: Unit | null;
}

export interface Recipe extends Omit<RecipeSummary, "ingredientCount"> {
  ingredients: RecipeIngredient[];
}

/** What a recipe editor sends. Ids are assigned server-side. */
export interface RecipeInput {
  name: string;
  protein: string;
  timeMinutes: number;
  servings: number;
  equipment: string[];
  steps: string;
  notes: string;
  ingredients: {
    productId: string | null;
    label: string;
    quantity: number;
    unit: string;
  }[];
}

/** A recipe proposed for a week, with what one portion of it costs. */
export interface Suggestion {
  id: string;
  name: string;
  protein: string;
  timeMinutes: number;
  servings: number;
  equipment: string[];
  /**
   * Cents per serving, counting only ingredients with a known price. Null when
   * none of them have one. Always read alongside `unpricedIngredients` — on its
   * own it is an undercount.
   */
  costPerServing: number | null;
  unpricedIngredients: number;
}

export interface PlanSummary {
  id: string;
  weekOf: string;
  createdAt: string;
  recipeCount: number;
}

export interface PlanItem {
  id: string;
  productId: string | null;
  label: string;
  quantity: number;
  unit: string;
  unitPrice: number | null;
  owned: boolean;
  vendorId: string | null;
  vendorName: string | null;
  /** quantity x unitPrice, in cents. Null when the item has no price. */
  lineCost: number | null;
}

export interface PlanRecipe {
  id: string;
  recipeId: string;
  servings: number;
  position: number;
  name: string;
  protein: string;
  timeMinutes: number;
  /** What one batch of the recipe yields, as opposed to `servings` wanted. */
  recipeServings: number;
  equipment: string[];
}

/** One shop's share of the list: one group is one trip. */
export interface PlanVendorGroup {
  vendorId: string | null;
  vendorName: string | null;
  items: PlanItem[];
  /** Cents, excluding anything ticked as already owned. */
  total: number;
}

export interface Plan {
  id: string;
  weekOf: string;
  createdAt: string;
  recipes: PlanRecipe[];
  items: PlanItem[];
  vendors: PlanVendorGroup[];
  /** Cents for everything still to buy. */
  total: number;
  /** How many of those have no price, so the total is known to be short. */
  unpriced: number;
}
