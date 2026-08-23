import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronRight, Receipt, ScanLine, ShoppingBasket } from "lucide-react";
import { Empty, Page, Skeleton } from "@/components/page";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { euros, shortDate, weekLabel } from "@/lib/format";
import { usePlans, useReceipts } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { mondayOf } from "@/lib/week";

const RECENT = 5;

/**
 * The two things you do between cooking: shop from this week's list, and put
 * the receipt back in when you get home. Everything else is a tab away.
 */
function HomePage() {
  const { data: plans, isPending: plansPending } = usePlans();
  const { data: receipts, isPending: receiptsPending } = useReceipts();

  const thisWeek = plans?.find((p) => p.weekOf === mondayOf(new Date()));
  const recent = (receipts ?? []).slice(0, RECENT);
  // Only the current month, because that is the number you can still do
  // something about.
  const monthPrefix = new Date().toISOString().slice(0, 7);
  const spentThisMonth = (receipts ?? [])
    .filter((r) => r.purchasedAt.startsWith(monthPrefix))
    .reduce((sum, r) => sum + (r.total ?? r.sum), 0);

  return (
    <Page title="Aster">
      <section className="mb-4">
        <h2 className="mb-1 px-1 text-sm font-semibold text-muted-foreground">This week</h2>
        {plansPending ? (
          <Skeleton rows={1} height={96} />
        ) : thisWeek ? (
          <Link
            to="/plan/$id"
            params={{ id: thisWeek.id }}
            className="flex items-center justify-between rounded-xl bg-card px-4 py-4 ring-1 ring-foreground/10 active:bg-accent"
          >
            <span className="flex flex-col gap-0.5">
              <span className="font-semibold">{weekLabel(thisWeek.weekOf)}</span>
              <span className="text-xs text-muted-foreground">
                {thisWeek.recipeCount} {thisWeek.recipeCount === 1 ? "meal" : "meals"} · open the
                shopping list
              </span>
            </span>
            <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
          </Link>
        ) : (
          <Link
            to="/plan"
            className="flex items-center justify-between rounded-xl bg-card px-4 py-4 ring-1 ring-foreground/10 active:bg-accent"
          >
            <span className="flex flex-col gap-0.5">
              <span className="font-semibold">No plan yet</span>
              <span className="text-xs text-muted-foreground">
                Pick how many meals and it’ll suggest them
              </span>
            </span>
            <ShoppingBasket className="size-4 text-muted-foreground" aria-hidden="true" />
          </Link>
        )}
      </section>

      <Link to="/scan" className={cn(buttonVariants({ size: "lg" }), "mb-4 h-12 w-full gap-2")}>
        <ScanLine className="size-4" aria-hidden="true" />
        Add a receipt
      </Link>

      <section>
        <div className="mb-1 flex items-baseline justify-between px-1">
          <h2 className="text-sm font-semibold text-muted-foreground">Recent receipts</h2>
          {spentThisMonth > 0 ? (
            <span className="text-xs text-muted-foreground tabular-nums">
              {euros(spentThisMonth)} this month
            </span>
          ) : null}
        </div>

        {receiptsPending ? (
          <Skeleton rows={3} />
        ) : recent.length === 0 ? (
          <Empty icon={Receipt} title="No receipts yet">
            Every receipt you add teaches Aster what things cost and where.
          </Empty>
        ) : (
          <ul className="space-y-2">
            {recent.map((r) => (
              <li key={r.id}>
                <Card className="flex-row items-center justify-between gap-3 px-4 py-3">
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate font-semibold">{r.vendorName}</span>
                    <span className="text-xs text-muted-foreground">
                      {shortDate(r.purchasedAt)} · {r.items} {r.items === 1 ? "line" : "lines"}
                      {/* Worth surfacing: an uncategorised line is spend that
                          taught the price history nothing. */}
                      {r.uncategorised > 0 ? ` · ${r.uncategorised} uncategorised` : ""}
                    </span>
                  </span>
                  <span className="shrink-0 text-sm font-semibold tabular-nums">
                    {euros(r.total ?? r.sum)}
                  </span>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>
    </Page>
  );
}

export const Route = createFileRoute("/_app/")({
  component: HomePage,
});
