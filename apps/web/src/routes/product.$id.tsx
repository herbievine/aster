import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { TrendingDown, TrendingUp } from "lucide-react";
import { Detail, Empty, Skeleton } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { euros, label, perUnit, shortDate } from "@/lib/format";
import { useProduct } from "@/lib/queries";

/**
 * One product: what it costs at each shop, and what it has cost over time.
 *
 * The history is a list rather than a chart on purpose. A product you buy
 * fortnightly has three or four observations in it, and a line drawn through
 * four points implies a trend the data cannot support — the dates and the
 * numbers say more.
 */
function ProductPage() {
  const { id } = Route.useParams();
  const navigate = useNavigate();
  const { data: product, isPending, isError } = useProduct(id);

  if (isPending) {
    return (
      <Detail onBack={() => navigate({ to: "/prices" })} title="">
        <Skeleton rows={4} />
      </Detail>
    );
  }
  if (isError || !product) {
    return (
      <Detail onBack={() => navigate({ to: "/prices" })} title="Not found">
        <p className="text-sm text-muted-foreground">That product no longer exists.</p>
      </Detail>
    );
  }

  // Oldest first from the API; reversed here so the most recent trip is the
  // first thing you read.
  const history = [...product.history].reverse();
  const prices = product.history.map((h) => h.unitPrice);
  const lowest = prices.length ? Math.min(...prices) : null;
  const highest = prices.length ? Math.max(...prices) : null;

  return (
    <Detail onBack={() => navigate({ to: "/prices" })} title={product.name}>
      <div className="mb-3 flex items-center gap-2">
        <Badge variant="secondary">{label(product.category)}</Badge>
        <span className="text-xs text-muted-foreground">priced per {product.unit}</span>
      </div>

      {product.vendors.length === 0 ? (
        <Empty icon={TrendingDown} title="No price yet">
          Save a receipt with this product on it and its price appears here.
        </Empty>
      ) : (
        <>
          <section className="mb-4">
            <h2 className="mb-1 px-1 text-sm font-semibold text-muted-foreground">
              Where it’s cheapest now
            </h2>
            <Card className="gap-0 p-0">
              <ul className="divide-y">
                {product.vendors.map((v, i) => (
                  <li
                    key={v.vendorId}
                    className="flex items-baseline justify-between gap-3 px-4 py-2.5"
                  >
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate font-medium">
                        {v.vendorName}
                        {/* The first row is the cheapest: the API sorts them. */}
                        {i === 0 && product.vendors.length > 1 ? (
                          <span className="ml-1.5 text-xs font-semibold text-primary">
                            cheapest
                          </span>
                        ) : null}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        seen {shortDate(v.observedAt)}
                      </span>
                    </span>
                    <span className="shrink-0 text-sm font-semibold tabular-nums">
                      {perUnit(v.unitPrice, product.unit)}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
            {product.vendors.length > 1 ? (
              <p className="mt-1.5 px-1 text-xs text-muted-foreground">
                {/* The spread is the whole reason for the app: it is what you
                    save by buying this one thing at the right shop. */}
                {euros(
                  product.vendors[product.vendors.length - 1].unitPrice -
                    product.vendors[0].unitPrice,
                )}
                /{product.unit} cheaper at {product.vendors[0].vendorName} than at{" "}
                {product.vendors[product.vendors.length - 1].vendorName}.
              </p>
            ) : null}
          </section>

          <section>
            <h2 className="mb-1 px-1 text-sm font-semibold text-muted-foreground">
              Every price you’ve paid
            </h2>
            <Card className="gap-0 p-0">
              <ul className="divide-y">
                {history.map((h) => (
                  <li key={h.id} className="flex items-baseline justify-between gap-3 px-4 py-2">
                    <span className="flex min-w-0 items-baseline gap-2">
                      <span className="w-16 shrink-0 text-xs text-muted-foreground tabular-nums">
                        {shortDate(h.observedAt)}
                      </span>
                      <span className="truncate text-sm">{h.vendorName}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1 text-sm tabular-nums">
                      {perUnit(h.unitPrice, product.unit)}
                      {/* Marked only when there is a spread to mark. */}
                      {lowest !== highest && h.unitPrice === lowest ? (
                        <TrendingDown className="size-3.5 text-primary" aria-label="lowest" />
                      ) : lowest !== highest && h.unitPrice === highest ? (
                        <TrendingUp
                          className="size-3.5 text-muted-foreground"
                          aria-label="highest"
                        />
                      ) : (
                        <span className="size-3.5" aria-hidden="true" />
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          </section>
        </>
      )}
    </Detail>
  );
}

export const Route = createFileRoute("/product/$id")({
  component: ProductPage,
});
