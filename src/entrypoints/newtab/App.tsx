import { LayoutGrid, Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

export default function App() {
  const [dark, setDark] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-background px-6 text-foreground">
      <div className="flex max-w-md flex-col items-center gap-6 rounded-xl border border-border bg-card p-8 text-center shadow-sm">
        <div className="flex size-12 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-xs">
          <LayoutGrid className="size-6" aria-hidden="true" />
        </div>

        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight">Open TabTab</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Open-source workspace for tabs, Chrome Tab Groups, and Markdown notes across Spaces and
            Collections.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <Button
            type="button"
            variant="outline"
            onClick={() => setDark((prev) => !prev)}
            aria-pressed={dark}
          >
            {dark ? (
              <>
                <Sun className="size-4" aria-hidden="true" />
                Switch to light mode
              </>
            ) : (
              <>
                <Moon className="size-4" aria-hidden="true" />
                Switch to dark mode
              </>
            )}
          </Button>
        </div>
      </div>
    </main>
  );
}
