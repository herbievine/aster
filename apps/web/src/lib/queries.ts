import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "./api";
import type { RecipeInput } from "./types";

export const keys = {
  meta: ["meta"] as const,
  vendors: ["vendors"] as const,
  products: ["products"] as const,
  product: (id: string) => ["product", id] as const,
  receipts: ["receipts"] as const,
  receipt: (id: string) => ["receipt", id] as const,
  recipes: ["recipes"] as const,
  recipe: (id: string) => ["recipe", id] as const,
  plans: ["plans"] as const,
  plan: (id: string) => ["plan", id] as const,
};

/**
 * Closed vocabularies and whether OCR is configured. Effectively static for the
 * life of a deploy, so it is fetched once and never refetched.
 */
export function useMeta() {
  return useQuery({
    queryKey: keys.meta,
    queryFn: api.getMeta,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export function useVendors() {
  return useQuery({ queryKey: keys.vendors, queryFn: api.getVendors, staleTime: 60_000 });
}

export function useProducts() {
  return useQuery({ queryKey: keys.products, queryFn: api.getProducts, staleTime: 30_000 });
}

export function useProduct(id: string) {
  return useQuery({
    queryKey: keys.product(id),
    queryFn: () => api.getProduct(id),
    enabled: Boolean(id),
  });
}

export function useReceipts() {
  return useQuery({ queryKey: keys.receipts, queryFn: api.getReceipts, staleTime: 30_000 });
}

export function useReceipt(id: string) {
  return useQuery({
    queryKey: keys.receipt(id),
    queryFn: () => api.getReceipt(id),
    enabled: Boolean(id),
  });
}

export function useRecipes() {
  return useQuery({ queryKey: keys.recipes, queryFn: api.getRecipes, staleTime: 30_000 });
}

export function useRecipe(id: string) {
  return useQuery({
    queryKey: keys.recipe(id),
    queryFn: () => api.getRecipe(id),
    enabled: Boolean(id),
  });
}

export function usePlans() {
  return useQuery({ queryKey: keys.plans, queryFn: api.getPlans, staleTime: 30_000 });
}

export function usePlan(id: string) {
  return useQuery({
    queryKey: keys.plan(id),
    queryFn: () => api.getPlan(id),
    enabled: Boolean(id),
  });
}

/**
 * Saving a receipt is the one write that can change almost everything: it can
 * mint products, and it always adds prices, which re-rank every shopping list
 * and every suggestion. Rather than enumerate that, invalidate broadly — this
 * happens a few times a week, not a few times a second.
 */
export function useCreateReceipt() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: api.createReceipt,
    onSuccess: () => qc.invalidateQueries(),
  });
}

export function useDeleteReceipt() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: api.deleteReceipt,
    onSuccess: () => qc.invalidateQueries(),
  });
}

export function useCreateProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: api.createProduct,
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.products }),
  });
}

export function useSaveRecipe(id?: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: RecipeInput) => (id ? api.updateRecipe(id, body) : api.createRecipe(body)),
    onSuccess: (saved) => {
      qc.invalidateQueries({ queryKey: keys.recipes });
      qc.invalidateQueries({ queryKey: keys.recipe(saved.id) });
      // An edited recipe changes what a plan built from it needs to buy.
      qc.invalidateQueries({ queryKey: keys.plans });
    },
  });
}

export function useDeleteRecipe() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: api.deleteRecipe,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.recipes });
      qc.invalidateQueries({ queryKey: keys.plans });
    },
  });
}

export function useCreatePlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: api.createPlan,
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.plans }),
  });
}

export function useSetPlanRecipes(planId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (recipes: { recipeId: string; servings: number }[]) =>
      api.setPlanRecipes(planId, recipes),
    // The endpoint answers with the rebuilt plan, so the cache can be filled
    // from the response instead of refetching what was just sent back.
    onSuccess: (plan) => qc.setQueryData(keys.plan(planId), plan),
  });
}

/**
 * Ticking something off is the most-tapped control in the app and happens while
 * standing in a shop, so it updates the cache immediately and reconciles after.
 * On failure the previous list is put back rather than left showing a change
 * that never reached the server.
 */
export function useSetItemOwned(planId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ itemId, owned }: { itemId: string; owned: boolean }) =>
      api.setItemOwned(planId, itemId, owned),
    onMutate: async ({ itemId, owned }) => {
      await qc.cancelQueries({ queryKey: keys.plan(planId) });
      const previous = qc.getQueryData(keys.plan(planId));
      qc.setQueryData(keys.plan(planId), (old: unknown) => {
        if (!old) return old;
        const plan = old as import("./types").Plan;
        const apply = <T extends { id: string; owned: boolean }>(i: T): T =>
          i.id === itemId ? { ...i, owned } : i;
        const items = plan.items.map(apply);
        return {
          ...plan,
          items,
          vendors: plan.vendors.map((g) => {
            const groupItems = g.items.map(apply);
            return {
              ...g,
              items: groupItems,
              total: groupItems.reduce((sum, i) => sum + (i.owned ? 0 : (i.lineCost ?? 0)), 0),
            };
          }),
          total: items.reduce((sum, i) => sum + (i.owned ? 0 : (i.lineCost ?? 0)), 0),
          unpriced: items.filter((i) => !i.owned && i.lineCost === null).length,
        };
      });
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) qc.setQueryData(keys.plan(planId), context.previous);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: keys.plan(planId) }),
  });
}
