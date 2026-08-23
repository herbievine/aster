import { create } from "zustand";
import { persist } from "zustand/middleware";

export type ThemeMode = "light" | "dark" | "system";
export const THEME_MODES: ThemeMode[] = ["light", "dark", "system"];

const media = window.matchMedia("(prefers-color-scheme: dark)");

/** What `mode` actually resolves to right now — "system" follows the OS. */
export function resolveTheme(mode: ThemeMode): "light" | "dark" {
  if (mode === "system") return media.matches ? "dark" : "light";
  return mode;
}

// index.css keys dark mode off `.dark` on an ancestor (`@custom-variant dark`).
function applyTheme(mode: ThemeMode): void {
  document.documentElement.classList.toggle("dark", resolveTheme(mode) === "dark");
}

interface ThemeStore {
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
}

export const useTheme = create<ThemeStore>()(
  persist(
    (set) => ({
      mode: "system",
      setMode: (mode) => {
        applyTheme(mode);
        set({ mode });
      },
    }),
    {
      name: "aster:theme",
      // Storage rehydrates synchronously, so this runs before the first paint.
      onRehydrateStorage: () => (state) => applyTheme(state?.mode ?? "system"),
    },
  ),
);

// Applying at import time (not in an effect) keeps the class on <html> ahead of
// React mounting, so there is no flash of the wrong theme.
applyTheme(useTheme.getState().mode);

// Only "system" cares when the OS flips; an explicit choice stays put.
media.addEventListener("change", () => {
  if (useTheme.getState().mode === "system") applyTheme("system");
});
