import { ChevronDown } from "lucide-react"
import type * as React from "react"

import { cn } from "@/lib/utils"

/**
 * A native `<select>`, not the Radix listbox the rest of shadcn/ui would use.
 *
 * This app is used one-handed in a supermarket, and iOS renders a native select
 * as its own full-width wheel — bigger targets, correct keyboard avoidance, and
 * no scroll-locking bugs. The styling here only has to make it match.
 */
function Select({ className, children, ...props }: React.ComponentProps<"select">) {
  return (
    <div className="relative">
      <select
        data-slot="select"
        className={cn(
          "h-8 w-full appearance-none rounded-lg border border-input bg-transparent py-1 pr-8 pl-2.5 text-base transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm dark:bg-input/30",
          className
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
    </div>
  )
}

export { Select }
