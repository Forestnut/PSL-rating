import { Link } from "react-router";
import { Compass } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { EmptyState, Panel } from "@/components/ui/Surfaces";

export default function NotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center p-4" data-testid="not-found">
      <Panel className="w-full max-w-lg">
        <EmptyState
          icon={<Compass className="h-4 w-4" />}
          title="This page does not exist"
          titleAs="h1"
          description="The address is not one FaceLab serves. Everything stays in this browser, so the library and your analyses are untouched."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Link to="/">
                <Button size="sm" variant="primary">
                  Back to the library
                </Button>
              </Link>
              <Link to="/settings">
                <Button size="sm" variant="secondary">
                  Settings
                </Button>
              </Link>
            </div>
          }
        />
      </Panel>
    </main>
  );
}
