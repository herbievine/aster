import { createFileRoute } from "@tanstack/react-router";
import { Store } from "lucide-react";
import { Empty, Page } from "@/components/page";
import { Card } from "@/components/ui/card";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMeta, useVendors } from "@/lib/queries";
import { THEME_MODES, type ThemeMode, useTheme } from "@/lib/theme";

function SettingsPage() {
  const { mode, setMode } = useTheme();
  const { data: meta } = useMeta();
  const { data: vendors } = useVendors();

  return (
    <Page title="Settings">
      <section className="mb-4">
        <h2 className="mb-1 px-1 text-sm font-semibold text-muted-foreground">Theme</h2>
        <Card className="p-3">
          <ToggleGroup
            type="single"
            value={mode}
            // A toggle group can be emptied by tapping the active item; that
            // would leave the app with no theme at all, so ignore it.
            onValueChange={(v) => v && setMode(v as ThemeMode)}
            className="w-full"
          >
            {THEME_MODES.map((m) => (
              <ToggleGroupItem key={m} value={m} className="flex-1 capitalize">
                {m}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </Card>
      </section>

      <section className="mb-4">
        <h2 className="mb-1 px-1 text-sm font-semibold text-muted-foreground">Shops</h2>
        {vendors?.length ? (
          <Card className="gap-0 p-0">
            <ul className="divide-y">
              {vendors.map((v) => (
                <li key={v.id} className="flex items-baseline justify-between px-4 py-2.5">
                  <span className="font-medium">{v.name}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {v.receipts} {v.receipts === 1 ? "receipt" : "receipts"}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        ) : (
          <Empty icon={Store} title="No shops yet">
            A shop appears here the first time you save a receipt from it.
          </Empty>
        )}
      </section>

      <section>
        <h2 className="mb-1 px-1 text-sm font-semibold text-muted-foreground">Receipt scanning</h2>
        <Card className="px-4 py-3">
          <p className="text-sm">
            {meta?.scanner === "model"
              ? "On, using a vision model. It reads the page, so a sideways photo or an unfamiliar layout is fine."
              : meta?.scanner === "ocr"
                ? "On, using OCR and the built-in parser. It only knows the receipt layouts it was written for."
                : "Off — receipts can still be entered by hand."}
          </p>
          {meta?.scanner ? (
            <p className="mt-1 text-xs text-muted-foreground">
              Nothing is saved straight from a photo: you confirm every line first.
            </p>
          ) : (
            <p className="mt-1 text-xs text-muted-foreground">
              Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_AI_TOKEN on the API to turn scanning on.
            </p>
          )}
        </Card>
      </section>
    </Page>
  );
}

export const Route = createFileRoute("/_app/settings")({
  component: SettingsPage,
});
