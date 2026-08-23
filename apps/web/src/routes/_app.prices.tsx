import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronRight, Search, Tags } from "lucide-react";
import { useMemo, useState } from "react";
import { Empty, Page, Skeleton } from "@/components/page";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { label, perUnit, shortDate } from "@/lib/format";
import { useProducts } from "@/lib/queries";

/**
 * Everything you buy, at the best price you have actually seen for it.
 *
 * The list is the price history's index: each row is one product, its cheapest
 * current shop, and what that shop charged per kilo, litre or item.
 */
function PricesPage() {
  const { data: products, isPending, isError } = useProducts();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");

  const categories = useMemo(
    () => [...new Set((products ?? []).map((p) => p.category))].sort(),
    [products],
  );

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (products ?? []).filter(
      (p) => (!q || p.name.toLowerCase().includes(q)) && (!category || p.category === category),
    );
  }, [products, query, category]);

  return (
    <Page title="Prices">
      {products?.length ? (
        <div className="mb-3 flex gap-2">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search products"
              aria-label="Search products"
              className="h-10 pl-8"
            />
          </div>
          <Select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            aria-label="Filter by category"
            className="h-10 w-36"
          >
            <option value="">All</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {label(c)}
              </option>
            ))}
          </Select>
        </div>
      ) : null}

      {isPending ? (
        <Skeleton rows={5} />
      ) : isError ? (
        <p className="px-1 py-3 text-sm text-muted-foreground">
          Couldn’t load your prices. They’ll reappear once you’re back online.
        </p>
      ) : products.length === 0 ? (
        <Empty icon={Tags} title="No prices yet">
          Scan a receipt and every line on it becomes a price you can compare.
        </Empty>
      ) : shown.length === 0 ? (
        <Empty icon={Search} title="Nothing matches">
          No product matches that search.
        </Empty>
      ) : (
        <ul className="space-y-2">
          {shown.map((p) => (
            <li key={p.id}>
              <Link
                to="/product/$id"
                params={{ id: p.id }}
                className="flex items-center justify-between gap-3 rounded-lg bg-card px-4 py-3 ring-1 ring-foreground/10 active:bg-accent"
              >
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate font-semibold">{p.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {p.cheapest
                      ? `${p.cheapest.vendorName} · ${shortDate(p.cheapest.observedAt)}`
                      : "No price yet"}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <span className="text-sm font-semibold tabular-nums">
                    {p.cheapest ? perUnit(p.cheapest.unitPrice, p.unit) : "—"}
                  </span>
                  <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}

export const Route = createFileRoute("/_app/prices")({
  component: PricesPage,
});
