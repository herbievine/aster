import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Check, Clock, Store } from "lucide-react";
import { Detail, Skeleton } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { duration, euros, perUnit, quantity, weekLabel } from "@/lib/format";
import { usePlan, useSetItemOwned } from "@/lib/queries";
import type { PlanItem } from "@/lib/types";
import { cn } from "@/lib/utils";

/**
 * The shopping list: one week's meals, priced, split by the shop that is
 * cheapest for each thing.
 *
 * Each group is one trip. Ticking something off does not remove it — it stays
 * in place, struck through and out of the total, because "I already have rice"
 * is worth seeing again next time you scan the list in the aisle.
 */
function PlanDetail() {
  const { id } = Route.useParams();
  const navigate = useNavigate();
  const { data: plan, isPending, isError } = usePlan(id);
  const setOwned = useSetItemOwned(id);

  if (isPending) {
    return (
      <Detail title="" onBack={() => navigate({ to: "/plan" })}>
        <Skeleton rows={5} />
      </Detail>
    );
  }
  if (isError || !plan) {
    return (
      <Detail title="Not found" onBack={() => navigate({ to: "/plan" })}>
        <p className="text-sm text-muted-foreground">That plan no longer exists.</p>
      </Detail>
    );
  }

  const remaining = plan.items.filter((i) => !i.owned).length;

  return (
    <Detail
      title={weekLabel(plan.weekOf)}
      onBack={() => navigate({ to: "/plan" })}
      bar={
        <div className="flex items-baseline justify-between">
          <span className="text-sm text-muted-foreground">
            {remaining} to buy
            {plan.unpriced > 0 ? ` · ${plan.unpriced} unpriced` : ""}
          </span>
          <span className="text-lg font-bold tabular-nums">{euros(plan.total)}</span>
        </div>
      }
    >
      <section className="mb-4">
        <h2 className="mb-1 px-1 text-sm font-semibold text-muted-foreground">Cooking</h2>
        <Card className="gap-0 p-0">
          <ul className="divide-y">
            {plan.recipes.map((r) => (
              <li key={r.id} className="flex items-baseline justify-between gap-3 px-4 py-2.5">
                <span className="flex min-w-0 flex-col">
                  <span className="truncate font-medium">{r.name}</span>
                  <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                    <Badge variant="secondary" className="capitalize">
                      {r.protein}
                    </Badge>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="size-3.5" aria-hidden="true" />
                      {duration(r.timeMinutes)}
                    </span>
                  </span>
                </span>
                <span className="shrink-0 text-sm tabular-nums">
                  {r.servings} {r.servings === 1 ? "portion" : "portions"}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      </section>

      {plan.vendors.map((group) => (
        <section key={group.vendorId ?? "unpriced"} className="mb-4">
          <div className="mb-1 flex items-baseline justify-between px-1">
            <h2 className="inline-flex items-center gap-1.5 text-sm font-semibold">
              <Store className="size-3.5 text-muted-foreground" aria-hidden="true" />
              {group.vendorName ?? "No price yet"}
            </h2>
            <span className="text-sm font-semibold tabular-nums text-muted-foreground">
              {group.vendorId ? euros(group.total) : `${group.items.length} items`}
            </span>
          </div>
          <Card className="gap-0 p-0">
            <ul className="divide-y">
              {group.items.map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  onToggle={() => setOwned.mutate({ itemId: item.id, owned: !item.owned })}
                />
              ))}
            </ul>
          </Card>
          {group.vendorId === null ? (
            <p className="mt-1.5 px-1 text-xs text-muted-foreground">
              {/* Not an error, and not free: these are things no receipt has
                  priced yet. Scanning one fixes it for every future week. */}
              You’ve never scanned a receipt with these on it, so there’s no price to compare.
            </p>
          ) : null}
        </section>
      ))}
    </Detail>
  );
}

/**
 * One line of the list. The whole row is the tap target — this gets used
 * one-handed, pushing a trolley.
 */
function ItemRow({ item, onToggle }: { item: PlanItem; onToggle: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onToggle}
        aria-pressed={item.owned}
        className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-accent"
      >
        <span
          className={cn(
            "flex size-5 shrink-0 items-center justify-center rounded border transition-colors",
            item.owned ? "border-primary bg-primary text-primary-foreground" : "border-input",
          )}
          aria-hidden="true"
        >
          {item.owned ? <Check className="size-3.5" /> : null}
        </span>

        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span
            className={cn(
              "truncate font-medium",
              item.owned && "text-muted-foreground line-through",
            )}
          >
            {item.label}
          </span>
          <span className="text-xs text-muted-foreground tabular-nums">
            {quantity(item.quantity, item.unit)}
            {item.unitPrice !== null ? ` · ${perUnit(item.unitPrice, item.unit)}` : ""}
          </span>
        </span>

        <span
          className={cn(
            "shrink-0 text-sm font-semibold tabular-nums",
            item.owned && "text-muted-foreground line-through",
          )}
        >
          {item.lineCost === null ? "—" : euros(item.lineCost)}
        </span>
      </button>
    </li>
  );
}

export const Route = createFileRoute("/plan/$id")({
  component: PlanDetail,
});
