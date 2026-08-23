import type {
  Meta,
  Plan,
  PlanItem,
  PlanSummary,
  Product,
  ProductDetail,
  Receipt,
  ReceiptSummary,
  Recipe,
  RecipeInput,
  RecipeSummary,
  Scan,
  Suggestion,
  Unit,
  Vendor,
} from "./types";

const BASE = import.meta.env.VITE_API_URL;
const TOKEN = import.meta.env.VITE_API_TOKEN;

/**
 * The error the whole app throws on a failed request.
 *
 * It carries the API's own message rather than just a status, because almost
 * every failure here is a validation message worth showing verbatim — "a recipe
 * needs at least one ingredient" tells you what to do; "400" does not.
 */
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
      ...init?.headers,
    },
  });
  if (!res.ok) {
    // The API answers with JSON for every error it raises on purpose; anything
    // else is a proxy or a crash, where the status is all there is to say.
    const message = await res
      .json()
      .then((b: { error?: string }) => b.error ?? res.statusText)
      .catch(() => res.statusText);
    throw new ApiError(res.status, message);
  }
  return (await res.json()) as T;
}

const send = <T>(method: string, path: string, body?: unknown) =>
  request<T>(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });

export const getMeta = () => request<Meta>("/meta");
export const getVendors = () => request<Vendor[]>("/vendors");

export const getProducts = () => request<Product[]>("/products");
export const getProduct = (id: string) => request<ProductDetail>(`/products/${id}`);
export const createProduct = (body: { name: string; category: string; unit: Unit }) =>
  send<Product>("POST", "/products", body);
export const updateProduct = (id: string, body: { name?: string; category?: string }) =>
  send<Product>("PATCH", `/products/${id}`, body);
export const deleteProduct = (id: string) => send<{ ok: true }>("DELETE", `/products/${id}`);

/**
 * Read a photographed receipt. Returns a proposal and writes nothing — the
 * review screen is what turns it into a receipt.
 *
 * Two requests, not one. A read takes 20-110 seconds and Cloudflare gives a
 * proxied request 100 seconds before returning a 524 and throwing away the
 * answer, so the server starts a job and this polls it. Every request either
 * way is fast; only the work in between is slow.
 */
export async function scanReceipt(
  image: string,
  /** Called on each poll, so the UI can show something other than a spinner. */
  onTick?: (secondsWaited: number) => void,
): Promise<Scan> {
  const { jobId } = await send<{ jobId: string }>("POST", "/receipts/scan", { image });

  const startedAt = Date.now();
  // Generous: a slow read is still far better than typing in thirteen lines.
  const DEADLINE_MS = 240_000;
  const INTERVAL_MS = 2_000;

  while (Date.now() - startedAt < DEADLINE_MS) {
    await new Promise((r) => setTimeout(r, INTERVAL_MS));
    const state = await request<
      | { status: "pending" }
      | { status: "done"; result: Scan }
      | { status: "error"; error: string }
      | { status: "expired" }
    >(`/receipts/scan/${jobId}`);

    if (state.status === "done") return state.result;
    // The server's message is already a sentence meant for a person.
    if (state.status === "error") throw new ApiError(422, state.error);
    if (state.status === "expired") {
      throw new ApiError(410, "That scan expired before it finished. Try again.");
    }
    onTick?.(Math.round((Date.now() - startedAt) / 1000));
  }
  throw new ApiError(408, "Reading the receipt took too long. Try again, or enter it by hand.");
}

export const getReceipts = () => request<ReceiptSummary[]>("/receipts");
export const getReceipt = (id: string) => request<Receipt>(`/receipts/${id}`);
export const deleteReceipt = (id: string) => send<{ ok: true }>("DELETE", `/receipts/${id}`);

/** Store a receipt you have confirmed line by line. */
export const createReceipt = (body: {
  vendorName: string;
  purchasedAt: string;
  total: number | null;
  source: "ocr" | "manual";
  rawText: string | null;
  items: {
    rawLabel: string;
    quantity: number;
    unit: string;
    lineTotal: number;
    productId: string | null;
    newProduct: { name: string; category: string; unit: Unit } | null;
  }[];
}) => send<{ id: string }>("POST", "/receipts", body);

export const getRecipes = () => request<RecipeSummary[]>("/recipes");
export const getRecipe = (id: string) => request<Recipe>(`/recipes/${id}`);
export const createRecipe = (body: RecipeInput) => send<{ id: string }>("POST", "/recipes", body);
export const updateRecipe = (id: string, body: RecipeInput) =>
  send<{ id: string }>("PUT", `/recipes/${id}`, body);
export const deleteRecipe = (id: string) => send<{ ok: true }>("DELETE", `/recipes/${id}`);

export const getPlans = () => request<PlanSummary[]>("/plans");
export const getPlan = (id: string) => request<Plan>(`/plans/${id}`);
export const deletePlan = (id: string) => send<{ ok: true }>("DELETE", `/plans/${id}`);

/** Propose recipes for a week. Writes nothing; this is the step you argue with. */
export const suggestPlan = (body: {
  count: number;
  maxTime?: number;
  equipment?: string[];
  proteins?: string[];
  exclude?: string[];
}) => send<{ count: number; suggestions: Suggestion[] }>("POST", "/plans/suggest", body);

export const createPlan = (body: {
  weekOf?: string;
  recipes: { recipeId: string; servings: number }[];
}) => send<{ id: string }>("POST", "/plans", body);

/** Swap or rescale a plan's meals; the shopping list is regenerated. */
export const setPlanRecipes = (id: string, recipes: { recipeId: string; servings: number }[]) =>
  send<Plan>("PUT", `/plans/${id}/recipes`, { recipes });

export const setItemOwned = (planId: string, itemId: string, owned: boolean) =>
  send<PlanItem>("PATCH", `/plans/${planId}/items/${itemId}`, { owned });
