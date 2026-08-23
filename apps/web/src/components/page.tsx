import { ChevronLeft } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";

/**
 * The header every tab screen starts with. Pulled out because the safe-area
 * padding on a notched phone is fiddly and getting it wrong on one screen out
 * of five is the kind of thing nobody notices until it ships.
 */
export function Page({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="p-3 pt-[max(env(safe-area-inset-top),0.75rem)]">
      <header className="mb-3 flex items-center justify-between gap-2 px-1">
        <h1 className="text-xl font-extrabold tracking-tight">{title}</h1>
        {action}
      </header>
      {children}
    </div>
  );
}

/** A quiet placeholder for a list with nothing in it yet. */
export function Empty({
  icon: Icon,
  title,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-1 rounded-xl bg-card px-4 py-10 text-center ring-1 ring-foreground/10">
      <Icon className="size-6 text-muted-foreground" aria-hidden="true" />
      <p className="font-semibold">{title}</p>
      {children ? <p className="max-w-[18rem] text-sm text-muted-foreground">{children}</p> : null}
    </div>
  );
}

/** Skeleton rows that match the loaded layout, so nothing shifts on arrival. */
export function Skeleton({ rows = 3, height = 62 }: { rows?: number; height?: number }) {
  return (
    <div className="space-y-2" aria-hidden="true">
      {/* Placeholders have no identity and never reorder, so the key is
          synthesised rather than taken from anything meaningful. */}
      {Array.from({ length: rows }, (_, i) => `placeholder-${i}`).map((key) => (
        <div key={key} className="w-full animate-pulse rounded-lg bg-muted" style={{ height }} />
      ))}
    </div>
  );
}

/**
 * Full-screen chrome for the views that sit outside the tab bar: a back button,
 * a title, and an optional fixed action bar along the bottom.
 *
 * These screens leave the tab bar behind because each one owns its bottom edge
 * — Save, Confirm, the running total of a shopping list — and stacking two bars
 * is worse than losing the tabs for as long as you are in here.
 */
export function Detail({
  title,
  onBack,
  action,
  bar,
  children,
}: {
  title: string;
  onBack: () => void;
  action?: ReactNode;
  /** Fixed bottom bar. The page reserves space for it automatically. */
  bar?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      className={`mx-auto min-h-dvh max-w-xl p-3 pt-[max(env(safe-area-inset-top),0.75rem)] ${
        bar ? "pb-[calc(5rem+env(safe-area-inset-bottom))]" : ""
      }`}
    >
      <header className="mb-3 flex items-center gap-1">
        <Button variant="ghost" size="icon-lg" onClick={onBack} aria-label="Back">
          <ChevronLeft className="size-5" />
        </Button>
        <h1 className="min-w-0 flex-1 truncate text-xl font-extrabold tracking-tight">{title}</h1>
        {action}
      </header>
      {children}
      {bar ? (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur">
          <div className="mx-auto max-w-xl p-3">{bar}</div>
        </div>
      ) : null}
    </div>
  );
}
