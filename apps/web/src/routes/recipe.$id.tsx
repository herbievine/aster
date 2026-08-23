import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Detail, Skeleton } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { label as pretty } from "@/lib/format";
import { useDeleteRecipe, useMeta, useProducts, useRecipe, useSaveRecipe } from "@/lib/queries";
import type { RecipeInput } from "@/lib/types";

/** The units an ingredient can be written in, as a recipe would write them. */
const INGREDIENT_UNITS = ["g", "kg", "ml", "cl", "L", "unit"];

interface Row {
  /** Local row identity. Ingredient labels repeat, so React cannot key on them. */
  key: string;
  productId: string;
  label: string;
  quantity: string;
  unit: string;
}

const blankRow = (): Row => ({
  key: Math.random().toString(36).slice(2),
  productId: "",
  label: "",
  quantity: "",
  unit: "g",
});

const EMPTY: RecipeInput & { rows: Row[] } = {
  name: "",
  protein: "chicken",
  timeMinutes: 30,
  servings: 4,
  equipment: [],
  steps: "",
  notes: "",
  ingredients: [],
  rows: [blankRow()],
};

/**
 * Write or edit one recipe.
 *
 * A recipe id of "new" means a recipe that does not exist yet. That is the only
 * thing distinguishing the two cases — there is no separate create route and no
 * "isNew" flag, so the form has exactly one shape.
 */
function RecipeEditor() {
  const { id } = Route.useParams();
  const isNew = id === "new";
  const navigate = useNavigate();

  const { data: meta } = useMeta();
  const { data: products } = useProducts();
  const { data: recipe, isPending } = useRecipe(isNew ? "" : id);
  const save = useSaveRecipe(isNew ? undefined : id);
  const remove = useDeleteRecipe();

  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState<string | null>(null);

  // Seed the form once the recipe arrives. Keyed on the id so navigating from
  // one recipe straight to another re-seeds instead of showing the last one.
  useEffect(() => {
    if (isNew) {
      setForm({ ...EMPTY, rows: [blankRow()] });
      return;
    }
    if (!recipe) return;
    setForm({
      name: recipe.name,
      protein: recipe.protein,
      timeMinutes: recipe.timeMinutes,
      servings: recipe.servings,
      equipment: recipe.equipment,
      steps: recipe.steps,
      notes: recipe.notes,
      ingredients: [],
      rows: recipe.ingredients.map((i) => ({
        key: i.id,
        productId: i.productId ?? "",
        label: i.label,
        quantity: String(i.quantity),
        unit: i.unit,
      })),
    });
  }, [recipe, isNew]);

  const setRow = (key: string, patch: Partial<Row>) =>
    setForm((f) => ({
      ...f,
      rows: f.rows.map((r) => (r.key === key ? { ...r, ...patch } : r)),
    }));

  const onSubmit = () => {
    setError(null);
    const ingredients = form.rows
      .filter((r) => r.label.trim())
      .map((r) => ({
        productId: r.productId || null,
        label: r.label.trim(),
        quantity: Number(r.quantity.replace(",", ".")),
        unit: r.unit,
      }));
    // Checked here as well as on the server so the message lands next to the
    // field rather than after a round trip.
    if (!form.name.trim()) return setError("Give it a name.");
    if (ingredients.length === 0) return setError("Add at least one ingredient.");
    const bad = ingredients.find((i) => !Number.isFinite(i.quantity) || i.quantity <= 0);
    if (bad) return setError(`"${bad.label}" needs a quantity.`);

    save.mutate(
      {
        name: form.name.trim(),
        protein: form.protein,
        timeMinutes: form.timeMinutes,
        servings: form.servings,
        equipment: form.equipment,
        steps: form.steps,
        notes: form.notes,
        ingredients,
      },
      {
        onSuccess: () => navigate({ to: "/recipes" }),
        onError: (e) => setError(e instanceof Error ? e.message : "Could not save."),
      },
    );
  };

  if (!isNew && isPending) {
    return (
      <Detail title="" onBack={() => navigate({ to: "/recipes" })}>
        <Skeleton rows={5} />
      </Detail>
    );
  }

  return (
    <Detail
      title={isNew ? "New recipe" : form.name || "Recipe"}
      onBack={() => navigate({ to: "/recipes" })}
      action={
        isNew ? null : (
          <Button
            variant="destructive"
            size="icon-lg"
            aria-label="Delete recipe"
            onClick={() => {
              remove.mutate(id, { onSuccess: () => navigate({ to: "/recipes" }) });
            }}
          >
            <Trash2 className="size-4" />
          </Button>
        )
      }
      bar={
        <Button className="h-11 w-full" onClick={onSubmit} disabled={save.isPending}>
          {save.isPending ? "Saving…" : "Save recipe"}
        </Button>
      }
    >
      {error ? (
        <p className="mb-3 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <Card className="mb-3 gap-3 p-4">
        <div className="grid gap-1.5">
          <Label htmlFor="name">Name</Label>
          <Input
            id="name"
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            placeholder="Chicken rice bowl"
            className="h-10"
          />
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div className="grid gap-1.5">
            <Label htmlFor="protein">Protein</Label>
            <Select
              id="protein"
              value={form.protein}
              onChange={(e) => setForm((f) => ({ ...f, protein: e.target.value }))}
              className="h-10"
            >
              {(meta?.proteins ?? [form.protein]).map((p) => (
                <option key={p} value={p}>
                  {pretty(p)}
                </option>
              ))}
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="time">Minutes</Label>
            <Input
              id="time"
              type="number"
              inputMode="numeric"
              min={1}
              value={form.timeMinutes}
              onChange={(e) => setForm((f) => ({ ...f, timeMinutes: Number(e.target.value) }))}
              className="h-10"
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="servings">Servings</Label>
            <Input
              id="servings"
              type="number"
              inputMode="numeric"
              min={1}
              value={form.servings}
              onChange={(e) => setForm((f) => ({ ...f, servings: Number(e.target.value) }))}
              className="h-10"
            />
          </div>
        </div>

        <div className="grid gap-1.5">
          <Label>Equipment</Label>
          <ToggleGroup
            type="multiple"
            value={form.equipment}
            onValueChange={(v) => setForm((f) => ({ ...f, equipment: v }))}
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
        </div>
      </Card>

      <section className="mb-3">
        <div className="mb-1 flex items-center justify-between px-1">
          <h2 className="text-sm font-semibold text-muted-foreground">Ingredients</h2>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setForm((f) => ({ ...f, rows: [...f.rows, blankRow()] }))}
          >
            <Plus className="size-3.5" aria-hidden="true" />
            Add
          </Button>
        </div>

        <ul className="space-y-2">
          {form.rows.map((row) => (
            <li key={row.key}>
              <Card className="gap-2 p-3">
                <div className="flex gap-2">
                  <Input
                    value={row.label}
                    onChange={(e) => setRow(row.key, { label: e.target.value })}
                    placeholder="Ingredient"
                    aria-label="Ingredient"
                    className="h-10 flex-1"
                  />
                  <Button
                    variant="ghost"
                    size="icon-lg"
                    aria-label={`Remove ${row.label || "ingredient"}`}
                    onClick={() =>
                      setForm((f) => ({
                        ...f,
                        // Never leave the list empty: an editor with no rows
                        // has no obvious way back to having one.
                        rows:
                          f.rows.length === 1
                            ? [blankRow()]
                            : f.rows.filter((r) => r.key !== row.key),
                      }))
                    }
                  >
                    <Trash2 className="size-4 text-muted-foreground" />
                  </Button>
                </div>
                <div className="flex gap-2">
                  <Input
                    value={row.quantity}
                    onChange={(e) => setRow(row.key, { quantity: e.target.value })}
                    inputMode="decimal"
                    placeholder="Qty"
                    aria-label="Quantity"
                    className="h-10 w-20"
                  />
                  <Select
                    value={row.unit}
                    onChange={(e) => setRow(row.key, { unit: e.target.value })}
                    aria-label="Unit"
                    className="h-10 w-24"
                  >
                    {INGREDIENT_UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </Select>
                  {/* Linking to a product is what gives this ingredient a price
                      and lets it merge with the same thing in another recipe.
                      Optional: salt never needs one. */}
                  <Select
                    value={row.productId}
                    onChange={(e) => setRow(row.key, { productId: e.target.value })}
                    aria-label="Linked product"
                    className="h-10 flex-1"
                  >
                    <option value="">No price link</option>
                    {(products ?? []).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </Select>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      </section>

      <Card className="gap-3 p-4">
        <div className="grid gap-1.5">
          <Label htmlFor="steps">Method</Label>
          <Textarea
            id="steps"
            value={form.steps}
            onChange={(e) => setForm((f) => ({ ...f, steps: e.target.value }))}
            placeholder="One step per line."
            rows={5}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="notes">Notes</Label>
          <Textarea
            id="notes"
            value={form.notes}
            onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
            placeholder="Freezes well, double the chilli…"
            rows={2}
          />
        </div>
      </Card>
    </Detail>
  );
}

export const Route = createFileRoute("/recipe/$id")({
  component: RecipeEditor,
});
