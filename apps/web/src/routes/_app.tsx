import { createFileRoute, Outlet } from "@tanstack/react-router";
import { BottomNav } from "@/components/bottom-nav";

/**
 * Pathless layout for the tab-bar screens. The scanner, the recipe editor and
 * the shopping list live outside it: each is a full-screen view with its own
 * fixed action bar, and stacking two bottom bars is worse than losing the tabs.
 */
function AppLayout() {
  return (
    <div className="mx-auto min-h-dvh max-w-xl pb-[calc(5rem+env(safe-area-inset-bottom))]">
      <Outlet />
      <BottomNav />
    </div>
  );
}

export const Route = createFileRoute("/_app")({
  component: AppLayout,
});
