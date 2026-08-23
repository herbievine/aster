import { Link } from "@tanstack/react-router";
import { BookOpen, House, Settings2, ShoppingBasket, Tags } from "lucide-react";

const TABS = [
  { to: "/", label: "Home", icon: House },
  { to: "/plan", label: "Plan", icon: ShoppingBasket },
  { to: "/recipes", label: "Recipes", icon: BookOpen },
  { to: "/prices", label: "Prices", icon: Tags },
  { to: "/settings", label: "Settings", icon: Settings2 },
] as const;

/**
 * Fixed bottom tab bar. Sits above the home indicator via the safe-area inset;
 * the app layout reserves the matching space so content never hides behind it.
 */
export function BottomNav() {
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-20 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur"
    >
      <ul className="mx-auto flex max-w-xl">
        {TABS.map(({ to, label, icon: Icon }) => (
          <li key={to} className="flex-1">
            <Link
              to={to}
              // Without exact, "/" would light up on every route.
              activeOptions={{ exact: to === "/" }}
              activeProps={{ className: "text-primary", "aria-current": "page" }}
              inactiveProps={{ className: "text-muted-foreground" }}
              className="flex h-14 flex-col items-center justify-center gap-0.5 transition-colors active:bg-accent"
            >
              <Icon className="size-5" aria-hidden="true" />
              <span className="text-[10px] font-medium tracking-tight">{label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
