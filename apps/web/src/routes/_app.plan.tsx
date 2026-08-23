import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  ChevronRight,
  Clock,
  Minus,
  Plus,
  RefreshCw,
  ShoppingBasket,
  Sparkles,
  X,
} from "lucide-react";
import { useState } from "react";
import { Empty, Page, Skeleton } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { suggestPlan } from "@/lib/api";
import { duration, euros, label as pretty, weekLabel } from "@/lib/format";
import { useCreatePlan, useMeta, usePlans, useRecipes } from "@/lib/queries";
import type { Suggestion } from "@/lib/types";

/**
 * The weekly batch cook, in the three steps it actually takes:
 *
 *   1. say how many meals you want (and what you can be bothered to cook)
 *   2. read what it proposes, and swap out anything you do not fancy
 *   3. turn it into a shopping list
 *
 * Steps 1 and 2 write nothing. A plan only exists once you have agreed to it,
 * which is what makes re-rolling a suggestion free.
 */
function PlanPage() {
  const navigate = useNavigate();
  const { data: plans, isPending } = usePlans();
  const { data: recipes } = useRecipes();
  const { data: meta } = useMeta();
  const createPlan = useCreatePlan();

  const [count, setCount] = useState(4);
  const [maxTime, setMaxTime] = useState<number | "">("");
  const [equipment, setEquipment] = useState<string[]>([]);
  /** The proposal. Null until you ask for one. */
  const [chosen, setChosen] = useState<Suggestion[] | null>(null);
  /** Servings wanted per recipe id, defaulting to what one batch makes. */
  const [servings, setServings] = useState<Record<string, number>>({});
  /** Everything you have rejected this session, so a re-roll never returns it. */
  const [rejected, setRejected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const filters = {
    ...(maxTime ? { maxTime: Number(maxTime) } : {}),
    ...(equipment.length ? { equipment } : {}),
  };

  const propose = async () => {
    setBusy(true);
    setError(null);
    try {
      const { suggestions } = await suggestPlan({ count, ...filters, exclude: rejected });
      setChosen(suggestions);
      setServings(Object.fromEntries(suggestions.map((s) => [s.id, s.servings])));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not suggest a plan.");
    } finally {
      setBusy(false);
    }
  };

  /**
   * Replace one meal without disturbing the others.
   *
   * Asks for one more recipe than is currently on screen while excluding
   * everything already chosen, then takes the first thing that comes back that
   * is not already in the plan. Suggestion is deterministic, so this is the only
   * way to get a genuinely different answer for one slot.
   */
  const swap = async (target: Suggestion) => {
    if (!chosen) return;
    setBusy(true);
    setError(null);
    const nextRejected = [...rejected, target.id];
    try {
      const keep = chosen.filter((s) => s.id !== target.id);
      const { suggestions } = await suggestPlan({
        count: chosen.length,
        ...filters,
        exclude: [...nextRejected, ...keep.map((s) => s.id)],
      });
      const replacement = suggestions.find((s) => !keep.some((k) => k.id === s.id));
      setRejected(nextRejected);
      if (!replacement) {
        // Nothing left that fits the filters. Drop the slot rather than
        // silently leaving the rejected meal in place.
        setChosen(keep);
        setError("No other recipe fits — add more recipes or loosen the filters.");
        return;
      }
      setChosen(chosen.map((s) => (s.id === target.id ? replacement : s)));
      setServings((v) => ({ ...v, [replacement.id]: replacement.servings }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not swap that one out.");
    } finally {
      setBusy(false);
    }
  };

  const confirm = () => {
    if (!chosen?.length) return;
    createPlan.mutate(
      { recipes: chosen.map((s) => ({ recipeId: s.id, servings: servings[s.id] ?? s.servings })) },
      {
        onSuccess: ({ id }) => navigate({ to: "/plan/$id", params: { id } }),
        onError: (e) => setError(e instanceof Error ? e.message : "Could not save the plan."),
      },
    );
  };

  // What the proposal costs, counting only what has a price. Shown with the
  // unpriced count so it never reads as a firm quote.
  const estimate = (chosen ?? []).reduce(
    (acc, s) => {
      const portions = servings[s.id] ?? s.servings;
      if (s.costPerServing !== null) acc.total += s.costPerServing * portions;
      acc.unpriced += s.unpricedIngredients;
      return acc;
    },
    { total: 0, unpriced: 0 },
  );

  const noRecipes = recipes?.length === 0;

  return (
    <Page title="Plan">
      {noRecipes ? (
        <Empty icon={ShoppingBasket} title="No recipes to plan with">
          Add a few recipes first — the weekly plan chooses from them.
        </Empty>
      ) : chosen === null ? (
        <Card className="mb-4 gap-3 p-4">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold">How many meals this week?</span>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="icon"
                aria-label="One fewer"
                onClick={() => setCount((n) => Math.max(1, n - 1))}
              >
                <Minus className="size-4" />
              </Button>
              <span className="w-6 text-center text-lg font-bold tabular-nums">{count}</span>
              <Button
                variant="outline"
                size="icon"
                aria-label="One more"
                onClick={() => setCount((n) => Math.min(14, n + 1))}
              >
                <Plus className="size-4" />
              </Button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-sm text-muted-foreground">Max time</span>
            <Select
              value={maxTime}
              onChange={(e) => setMaxTime(e.target.value ? Number(e.target.value) : "")}
              aria-label="Maximum cooking time"
              className="h-9 w-32"
            >
              <option value="">Any</option>
              <option value="20">20 min</option>
              <option value="30">30 min</option>
              <option value="45">45 min</option>
              <option value="60">1 h</option>
            </Select>
          </div>

          <div className="grid gap-1.5">
            <span className="text-sm text-muted-foreground">Only use</span>
            <ToggleGroup
              type="multiple"
              value={equipment}
              onValueChange={setEquipment}
              className="flex flex-wrap justify-start gap-1"
            >
              {(meta?.equipment ?? [])
                .filter((e) => e !== "none")
                .map((e) => (
                  <ToggleGroupItem key={e} value={e} className="h-8 px-2.5 text-xs">
                    {pretty(e)}
                  </ToggleGroupItem>
                ))}
            </ToggleGroup>
            <p className="text-xs text-muted-foreground">
              Leave empty to allow anything. Otherwise only recipes you can make with these.
            </p>
          </div>

          <Button className="h-11" onClick={propose} disabled={busy}>
            <Sparkles className="size-4" aria-hidden="true" />
            {busy ? "Thinking…" : `Suggest ${count} meals`}
          </Button>
        </Card>
      ) : (
        <section className="mb-4">
          <div className="mb-1 flex items-center justify-between px-1">
            <h2 className="text-sm font-semibold text-muted-foreground">
              {chosen.length} meals proposed
            </h2>
            <Button variant="ghost" size="sm" onClick={() => setChosen(null)}>
              Start over
            </Button>
          </div>

          {chosen.length === 0 ? (
            <Empty icon={ShoppingBasket} title="Nothing left to suggest">
              Loosen the filters or add more recipes.
            </Empty>
          ) : (
            <ul className="space-y-2">
              {chosen.map((s) => (
                <li key={s.id}>
                  <Card className="gap-2 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate font-semibold">{s.name}</p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                          <Badge variant="secondary" className="capitalize">
                            {s.protein}
                          </Badge>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="size-3.5" aria-hidden="true" />
                            {duration(s.timeMinutes)}
                          </span>
                          <span>
                            {s.costPerServing === null
                              ? "no price yet"
                              : `${euros(s.costPerServing)}/serving`}
                            {s.unpricedIngredients > 0 && s.costPerServing !== null
                              ? ` · ${s.unpricedIngredients} unpriced`
                              : ""}
                          </span>
                        </p>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Swap out ${s.name}`}
                          disabled={busy}
                          onClick={() => swap(s)}
                        >
                          <RefreshCw className="size-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Remove ${s.name}`}
                          onClick={() => setChosen(chosen.filter((c) => c.id !== s.id))}
                        >
                          <X className="size-4" />
                        </Button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="text-xs text-muted-foreground">Portions to make</span>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          size="icon-sm"
                          aria-label={`Fewer portions of ${s.name}`}
                          onClick={() =>
                            setServings((v) => ({
                              ...v,
                              [s.id]: Math.max(1, (v[s.id] ?? s.servings) - 1),
                            }))
                          }
                        >
                          <Minus className="size-3.5" />
                        </Button>
                        <span className="w-6 text-center text-sm font-semibold tabular-nums">
                          {servings[s.id] ?? s.servings}
                        </span>
                        <Button
                          variant="outline"
                          size="icon-sm"
                          aria-label={`More portions of ${s.name}`}
                          onClick={() =>
                            setServings((v) => ({ ...v, [s.id]: (v[s.id] ?? s.servings) + 1 }))
                          }
                        >
                          <Plus className="size-3.5" />
                        </Button>
                      </div>
                    </div>
                  </Card>
                </li>
              ))}
            </ul>
          )}

          {chosen.length > 0 ? (
            <div className="mt-3">
              <p className="mb-2 px-1 text-xs text-muted-foreground">
                About {euros(estimate.total)} of ingredients
                {estimate.unpriced > 0
                  ? ` — ${estimate.unpriced} without a price yet, so expect more.`
                  : "."}
              </p>
              <Button className="h-11 w-full" onClick={confirm} disabled={createPlan.isPending}>
                <ShoppingBasket className="size-4" aria-hidden="true" />
                {createPlan.isPending ? "Building…" : "Build the shopping list"}
              </Button>
            </div>
          ) : null}
        </section>
      )}

      {error ? (
        <p className="mb-3 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <section>
        <h2 className="mb-1 px-1 text-sm font-semibold text-muted-foreground">Past weeks</h2>
        {isPending ? (
          <Skeleton rows={2} />
        ) : plans?.length ? (
          <ul className="space-y-2">
            {plans.map((p) => (
              <li key={p.id}>
                <Link
                  to="/plan/$id"
                  params={{ id: p.id }}
                  className="flex items-center justify-between rounded-lg bg-card px-4 py-3 ring-1 ring-foreground/10 active:bg-accent"
                >
                  <span className="flex flex-col gap-0.5">
                    <span className="font-semibold">{weekLabel(p.weekOf)}</span>
                    <span className="text-xs text-muted-foreground">
                      {p.recipeCount} {p.recipeCount === 1 ? "meal" : "meals"}
                    </span>
                  </span>
                  <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-1 text-sm text-muted-foreground">No plans yet.</p>
        )}
      </section>
    </Page>
  );
}

export const Route = createFileRoute("/_app/plan")({
  component: PlanPage,
});
