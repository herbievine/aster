import { createFileRoute, Link } from "@tanstack/react-router";
import { BookOpen, Clock, Plus, Users } from "lucide-react";
import { Empty, Page, Skeleton } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { duration, label } from "@/lib/format";
import { useRecipes } from "@/lib/queries";
import { cn } from "@/lib/utils";

/** Everything you know how to cook. The pool the weekly plan draws from. */
function RecipesPage() {
  const { data: recipes, isPending, isError } = useRecipes();

  return (
    <Page
      title="Recipes"
      action={
        <Link
          to="/recipe/$id"
          // "new" is not an id, which is exactly how the editor tells a new
          // recipe from an existing one — no separate route, no flag.
          params={{ id: "new" }}
          className={cn(buttonVariants({ size: "lg" }), "gap-1")}
        >
          <Plus className="size-4" aria-hidden="true" />
          New
        </Link>
      }
    >
      {isPending ? (
        <Skeleton rows={4} />
      ) : isError ? (
        <p className="px-1 py-3 text-sm text-muted-foreground">Couldn’t load your recipes.</p>
      ) : recipes.length === 0 ? (
        <Empty icon={BookOpen} title="No recipes yet">
          Add a few and the weekly plan can start suggesting from them.
        </Empty>
      ) : (
        <ul className="space-y-2">
          {recipes.map((r) => (
            <li key={r.id}>
              <Link
                to="/recipe/$id"
                params={{ id: r.id }}
                className="flex flex-col gap-1.5 rounded-lg bg-card px-4 py-3 ring-1 ring-foreground/10 active:bg-accent"
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="truncate font-semibold">{r.name}</span>
                  <Badge variant="secondary" className="shrink-0 capitalize">
                    {r.protein}
                  </Badge>
                </span>
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="size-3.5" aria-hidden="true" />
                    {duration(r.timeMinutes)}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Users className="size-3.5" aria-hidden="true" />
                    {r.servings} servings
                  </span>
                  <span>{r.ingredientCount} ingredients</span>
                  {r.equipment
                    .filter((e) => e !== "none")
                    .map((e) => (
                      <span key={e}>{label(e)}</span>
                    ))}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}

export const Route = createFileRoute("/_app/recipes")({
  component: RecipesPage,
});
