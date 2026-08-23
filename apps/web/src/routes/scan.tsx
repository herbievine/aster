import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { AlertTriangle, Camera, Plus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { Detail } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { scanReceipt } from "@/lib/api";
import { euros, label as pretty, today } from "@/lib/format";
import { downscale } from "@/lib/image";
import { useCreateReceipt, useMeta, useProducts, useVendors } from "@/lib/queries";
import type { Unit } from "@/lib/types";
import { cn } from "@/lib/utils";

/** The unit a line's printed unit implies for a brand-new product. */
function guessUnit(written: string): Unit {
  const u = written.toLowerCase();
  if (["g", "gr", "kg", "mg"].includes(u)) return "kg";
  if (["ml", "cl", "dl", "l"].includes(u)) return "L";
  return "unit";
}

/** "PLT BLC FILET" -> "Plt blc filet", a starting point you can edit. */
function titleCase(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

interface Row {
  key: string;
  rawLabel: string;
  quantity: string;
  unit: string;
  /** Euros as typed, e.g. "8,09". Converted to cents on save. */
  price: string;
  /** "" uncategorised, "__new" a product to create, else a product id. */
  productId: string;
  newName: string;
  newCategory: string;
  newUnit: Unit;
  /** Why the reader thinks this line may be wrong. Null when it looks fine. */
  suspect: string | null;
}

let counter = 0;
const rowKey = () => `r${counter++}`;

const blankRow = (): Row => ({
  key: rowKey(),
  rawLabel: "",
  quantity: "1",
  unit: "unit",
  price: "",
  productId: "",
  newName: "",
  newCategory: "other",
  newUnit: "unit",
  suspect: null,
});

/**
 * Photograph a receipt, then confirm what was read off it.
 *
 * The confirmation step is not politeness: OCR misreads a decimal often enough
 * that saving straight from a photo would poison the price history, and a
 * price that is wrong by a factor of a thousand goes on winning every "cheapest
 * shop" comparison forever precisely because it is wrong.
 */
function ScanPage() {
  const navigate = useNavigate();
  const { data: meta } = useMeta();
  const { data: products } = useProducts();
  const { data: vendors } = useVendors();
  const create = useCreateReceipt();
  const fileInput = useRef<HTMLInputElement>(null);

  const [vendorName, setVendorName] = useState("");
  const [purchasedAt, setPurchasedAt] = useState(today());
  const [rows, setRows] = useState<Row[]>([]);
  /** The printed total, kept to check the lines against. */
  const [printedTotal, setPrintedTotal] = useState<number | null>(null);
  const [rawText, setRawText] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [source, setSource] = useState<"ocr" | "manual">("manual");
  const [busy, setBusy] = useState(false);
  /** Seconds spent on the current read, so the button can count rather than hang. */
  const [waited, setWaited] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const onPhoto = async (file: File) => {
    setBusy(true);
    setWaited(0);
    setError(null);
    try {
      // Shrunk here rather than server-side: it saves the upload as well as
      // the reader's input tokens, and a phone on mobile data feels it most.
      const base64 = await downscale(file);
      const scan = await scanReceipt(base64, setWaited);
      setSource("ocr");
      setVendorName(scan.vendorName ?? "");
      setPurchasedAt(scan.purchasedAt ?? today());
      setPrintedTotal(scan.total);
      setRawText(scan.rows.length ? scan.rows.join("\n") : null);
      setWarnings(scan.warnings ?? []);
      setRows(
        scan.items.map((item) => ({
          key: rowKey(),
          rawLabel: item.rawLabel,
          quantity: String(item.quantity),
          unit: item.unit,
          price: (item.lineTotal / 100).toFixed(2).replace(".", ","),
          productId: item.suggestedProductId ?? "",
          newName: titleCase(item.rawLabel),
          newCategory: "other",
          newUnit: guessUnit(item.unit),
          suspect: item.suspect,
        })),
      );
      if (scan.items.length === 0) {
        setError("Nothing readable on that photo. Try again, or add the lines by hand.");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read that receipt.");
    } finally {
      setBusy(false);
    }
  };

  const setRow = (key: string, patch: Partial<Row>) =>
    setRows((rs) =>
      rs.map((r) => {
        if (r.key !== key) return r;
        // Touching one of the flagged fields is you answering the question, so
        // the warning clears rather than nagging for the rest of the session.
        const answered = "quantity" in patch || "unit" in patch || "price" in patch;
        return { ...r, ...patch, ...(answered ? { suspect: null } : {}) };
      }),
    );

  const cents = (s: string): number => Math.round(Number(s.replace(",", ".")) * 100);
  const linesTotal = rows.reduce((sum, r) => sum + (cents(r.price) || 0), 0);
  // The one cheap check that catches a dropped or doubled line.
  const mismatch =
    printedTotal !== null && Math.abs(printedTotal - linesTotal) > 1 ? printedTotal : null;

  const onSave = () => {
    setError(null);
    if (!vendorName.trim()) return setError("Which shop was this?");
    const items = rows
      .filter((r) => r.rawLabel.trim())
      .map((r) => ({
        rawLabel: r.rawLabel.trim(),
        quantity: Number(r.quantity.replace(",", ".")),
        unit: r.unit,
        lineTotal: cents(r.price),
        productId: r.productId && r.productId !== "__new" ? r.productId : null,
        newProduct:
          r.productId === "__new" && r.newName.trim()
            ? { name: r.newName.trim(), category: r.newCategory, unit: r.newUnit }
            : null,
      }));
    if (items.length === 0) return setError("Add at least one line.");
    const bad = items.find(
      (i) =>
        !Number.isFinite(i.quantity) ||
        i.quantity <= 0 ||
        !Number.isFinite(i.lineTotal) ||
        i.lineTotal <= 0,
    );
    if (bad) return setError(`"${bad.rawLabel}" needs a quantity and a price.`);

    create.mutate(
      { vendorName: vendorName.trim(), purchasedAt, total: printedTotal, source, rawText, items },
      {
        onSuccess: () => navigate({ to: "/prices" }),
        onError: (e) => setError(e instanceof Error ? e.message : "Could not save."),
      },
    );
  };

  return (
    <Detail
      title="Add a receipt"
      onBack={() => navigate({ to: "/" })}
      bar={
        rows.length > 0 ? (
          <Button className="h-11 w-full" onClick={onSave} disabled={create.isPending}>
            {create.isPending ? "Saving…" : `Save ${rows.length} lines · ${euros(linesTotal)}`}
          </Button>
        ) : undefined
      }
    >
      {error ? (
        <p className="mb-3 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      ) : null}

      {meta?.ocr ? (
        <>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            // Opens the rear camera straight away on a phone, and a file picker
            // everywhere else.
            capture="environment"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onPhoto(file);
              // Cleared so re-picking the same file fires change again.
              e.target.value = "";
            }}
          />
          <Button
            variant={rows.length ? "outline" : "default"}
            className="mb-3 h-11 w-full"
            onClick={() => fileInput.current?.click()}
            disabled={busy}
          >
            <Camera className="size-4" aria-hidden="true" />
            {busy
              ? `Reading… ${waited}s`
              : rows.length
                ? "Photograph another"
                : "Photograph the receipt"}
          </Button>
        </>
      ) : null}

      <Card className="mb-3 gap-3 p-4">
        <div className="grid gap-1.5">
          <Label htmlFor="vendor">Shop</Label>
          <Input
            id="vendor"
            value={vendorName}
            onChange={(e) => setVendorName(e.target.value)}
            placeholder="Lidl"
            list="known-vendors"
            className="h-10"
          />
          {/* Offering the shops already on record keeps "Lidl" from becoming a
              second vendor as "LIDL" — the API folds case, but only for names
              it can already see are the same shop. */}
          <datalist id="known-vendors">
            {(vendors ?? []).map((v) => (
              <option key={v.id} value={v.name} />
            ))}
          </datalist>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="date">Date</Label>
          <Input
            id="date"
            type="date"
            value={purchasedAt}
            onChange={(e) => setPurchasedAt(e.target.value)}
            className="h-10"
          />
        </div>
      </Card>

      {warnings.length > 0 ? (
        <ul className="mb-3 space-y-1 rounded-lg bg-amber-500/10 px-3 py-2">
          {warnings.map((w) => (
            <li
              key={w}
              className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400"
            >
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              {w}
            </li>
          ))}
        </ul>
      ) : null}

      {mismatch !== null ? (
        <p className="mb-3 rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
          The receipt says {euros(mismatch)} but these lines add up to {euros(linesTotal)}. A line
          was probably missed or misread.
        </p>
      ) : null}

      <div className="mb-1 flex items-center justify-between px-1">
        <h2 className="text-sm font-semibold text-muted-foreground">
          {rows.length ? `${rows.length} lines` : "Lines"}
        </h2>
        <Button variant="ghost" size="sm" onClick={() => setRows((rs) => [...rs, blankRow()])}>
          <Plus className="size-3.5" aria-hidden="true" />
          Add line
        </Button>
      </div>

      {rows.length === 0 ? (
        <p className="px-1 py-3 text-sm text-muted-foreground">
          {meta?.ocr
            ? "Photograph a receipt above, or add its lines by hand."
            : "Add the receipt's lines by hand."}
        </p>
      ) : (
        <ul className="space-y-2">
          {rows.map((row) => (
            <li key={row.key}>
              <Card className={cn("gap-2 p-3", row.suspect && "ring-2 ring-amber-500/60")}>
                {row.suspect ? (
                  <p className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                    {row.suspect}
                  </p>
                ) : null}
                <div className="flex gap-2">
                  <Input
                    value={row.rawLabel}
                    onChange={(e) => setRow(row.key, { rawLabel: e.target.value })}
                    placeholder="As printed"
                    aria-label="Printed label"
                    className="h-10 flex-1"
                  />
                  <Button
                    variant="ghost"
                    size="icon-lg"
                    aria-label={`Remove ${row.rawLabel || "line"}`}
                    onClick={() => setRows((rs) => rs.filter((r) => r.key !== row.key))}
                  >
                    <Trash2 className="size-4 text-muted-foreground" />
                  </Button>
                </div>

                <div className="flex gap-2">
                  <Input
                    value={row.quantity}
                    onChange={(e) => setRow(row.key, { quantity: e.target.value })}
                    inputMode="decimal"
                    aria-label="Quantity"
                    className="h-10 w-16"
                  />
                  <Select
                    value={row.unit}
                    onChange={(e) => setRow(row.key, { unit: e.target.value })}
                    aria-label="Unit"
                    className="h-10 w-20"
                  >
                    {["unit", "g", "kg", "ml", "cl", "L"].map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </Select>
                  <Input
                    value={row.price}
                    onChange={(e) => setRow(row.key, { price: e.target.value })}
                    inputMode="decimal"
                    placeholder="0,00"
                    aria-label="Line total in euros"
                    className="h-10 flex-1"
                  />
                </div>

                {/* Categorising is what turns a line into a price. Skipping it
                    keeps the spend on record but teaches the app nothing. */}
                <Select
                  value={row.productId}
                  onChange={(e) => setRow(row.key, { productId: e.target.value })}
                  aria-label="Product"
                  className="h-10"
                >
                  <option value="">Uncategorised</option>
                  <option value="__new">＋ New product…</option>
                  {(products ?? []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </Select>

                {row.productId === "__new" ? (
                  <div className="flex gap-2">
                    <Input
                      value={row.newName}
                      onChange={(e) => setRow(row.key, { newName: e.target.value })}
                      placeholder="Product name"
                      aria-label="New product name"
                      className="h-10 flex-1"
                    />
                    <Select
                      value={row.newCategory}
                      onChange={(e) => setRow(row.key, { newCategory: e.target.value })}
                      aria-label="Category"
                      className="h-10 w-28"
                    >
                      {(meta?.categories ?? []).map((c) => (
                        <option key={c} value={c}>
                          {pretty(c)}
                        </option>
                      ))}
                    </Select>
                    <Select
                      value={row.newUnit}
                      onChange={(e) => setRow(row.key, { newUnit: e.target.value as Unit })}
                      aria-label="Priced per"
                      className="h-10 w-20"
                    >
                      {(meta?.units ?? ["kg", "L", "unit"]).map((u) => (
                        <option key={u} value={u}>
                          /{u}
                        </option>
                      ))}
                    </Select>
                  </div>
                ) : null}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </Detail>
  );
}

export const Route = createFileRoute("/scan")({
  component: ScanPage,
});
