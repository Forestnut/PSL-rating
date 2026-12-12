import { Link } from "react-router";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Surfaces";

/** Shown instead of the AI forms when no model can be used. AI is optional; nothing else depends on it. */
export const AIOffCard = ({ id, unreachable }: { id?: string; unreachable: boolean }) => (
  <Panel className="p-5" data-testid="ai-off-card">
    <div className="flex flex-wrap items-start gap-3">
      <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-faint" aria-hidden />
      <div className="min-w-0 flex-1">
        <h2 className="text-base font-semibold text-ink">AI is off</h2>
        <p className="mt-1 max-w-xl text-sm leading-relaxed text-muted">
          {unreachable
            ? "The AI service is not reachable here, so nothing can be generated. This is normal on the hosted app."
            : "No AI model is connected, so nothing is generated. You do not need one."}{" "}
          Your score, your plan and your report are computed on this device and work exactly the same without it.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {id ? (
            <>
              <Link to={`/analysis/${id}/scoring`}>
                <Button size="sm" variant="primary">
                  See your score
                </Button>
              </Link>
              <Link to={`/analysis/${id}/report`}>
                <Button size="sm" variant="secondary">
                  Open the report
                </Button>
              </Link>
            </>
          ) : (
            <Link to="/">
              <Button size="sm" variant="primary">
                Open analyses
              </Button>
            </Link>
          )}
          <Link to="/settings#ai">
            <Button size="sm" variant="ghost">
              Connect a model (Advanced)
            </Button>
          </Link>
        </div>
      </div>
    </div>
  </Panel>
);
