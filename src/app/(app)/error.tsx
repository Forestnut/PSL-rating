"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Surfaces";

/**
 * What a person sees when a screen throws. The analyses are in IndexedDB and are not touched by a
 * render failure, so the copy says that plainly: the work is almost certainly still there, and the
 * two things worth trying are a re-render and a reload.
 *
 * `digest` is Next.js's own hash of the error; it is shown because it is the only handle on a
 * failure in a local-first app with no telemetry.
 */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  React.useEffect(() => {
    // The console is the only place a developer can look; nothing is sent anywhere.
    console.error("FaceLab screen error", error);
  }, [error]);

  return (
    <div className="mx-auto max-w-xl p-4 lg:p-6" data-testid="app-error">
      <Panel className="p-5">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-bad/40 bg-bad/10 text-bad">
            <AlertTriangle className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h1 className="text-sm font-medium text-ink">This screen could not be drawn</h1>
            <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
              Something failed while rendering. Your analyses, photographs and snapshots are stored separately and are
              not affected — try again, and if it keeps happening reload the page.
            </p>
            {error.message && (
              <p className="mt-2 break-words rounded border border-line bg-canvas/60 px-2 py-1.5 font-mono text-[10px] leading-relaxed text-faint">
                {error.message}
                {error.digest ? ` · ${error.digest}` : ""}
              </p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" variant="primary" leadingIcon={<RefreshCw className="h-3.5 w-3.5" />} onClick={reset}>
                Try again
              </Button>
              <Link href="/">
                <Button size="sm" variant="secondary">
                  Back to the library
                </Button>
              </Link>
              <Button size="sm" variant="ghost" onClick={() => window.location.reload()}>
                Reload
              </Button>
            </div>
            <p className="mt-3 text-[10px] leading-relaxed text-faint">
              If a change had not been saved yet, it is still in this tab's recovery copy and is offered after a reload.
            </p>
          </div>
        </div>
      </Panel>
    </div>
  );
}
