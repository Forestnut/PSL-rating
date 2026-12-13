import * as React from "react";
import { Link, useLocation } from "react-router";
import { AlertTriangle, ArrowRight, ShieldCheck } from "lucide-react";
import { BrandMark } from "@/components/layout/BrandMark";
import { InteractiveResultCard } from "@/components/share/InteractiveResultCard";
import { Button } from "@/components/ui/Button";
import { Glass } from "@/components/ui/Glass";
import { Callout } from "@/components/ui/Surfaces";
import { decodeSharePayload } from "@/lib/shareLink";

export interface PublicShareProps {
  initialHash?: string;
}

export default function PublicSharePage({ initialHash }: PublicShareProps = {}) {
  const location = useLocation();
  const [windowHash, setWindowHash] = React.useState(() => (typeof window !== "undefined" ? window.location.hash : ""));

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const sync = () => setWindowHash(window.location.hash);
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  const rawHash = initialHash !== undefined ? initialHash : location.hash || windowHash;
  const payload = React.useMemo(() => decodeSharePayload(rawHash), [rawHash]);

  return (
    <div className="min-h-screen" data-testid="public-share-page">
      <header className="mx-auto flex max-w-[1120px] items-center justify-between px-4 pt-5 lg:px-6">
        <Link to="/welcome" className="flex items-center gap-2">
          <BrandMark className="h-6 w-6" />
          <span className="text-sm font-semibold tracking-[0.18em] text-ink">FACELAB</span>
        </Link>
        <Link to="/">
          <Glass pill interactive className="px-4 py-2 text-sm font-medium text-ink">
            Open FaceLab
          </Glass>
        </Link>
      </header>

      <main className="mx-auto flex max-w-[760px] flex-col items-center gap-6 px-4 pb-20 pt-10 lg:px-6 lg:pt-14">
        {payload ? (
          <>
            <div className="text-center">
              <div className="micro-label">Shared FaceLab result</div>
              <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
                Interactive score card
              </h1>
            </div>

            <Glass
              refract
              className="flex w-full flex-col items-center justify-center p-5 sm:p-8"
              data-testid="public-share-stage"
            >
              <InteractiveResultCard payload={payload} />
            </Glass>

            <Callout tone="measured" icon={<ShieldCheck className="h-4 w-4" />} className="w-full">
              <span className="font-medium text-ink">
                Zero photos shared — numbers &amp; labels encoded locally in the URL fragment only
              </span>
              <p className="mt-1 text-sm text-muted">
                This card is decoded directly in your browser from the link after the{" "}
                <code className="font-mono text-xs text-ink">#</code> symbol. Nothing is stored on a server and no
                photograph ever travels with the link.
              </p>
            </Callout>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              <Link to="/new">
                <Button variant="primary" size="lg" trailingIcon={<ArrowRight className="h-4 w-4" />}>
                  Try your own face free
                </Button>
              </Link>
              <Link to="/welcome">
                <Button variant="secondary" size="lg">
                  Explore FaceLab
                </Button>
              </Link>
            </div>
          </>
        ) : (
          <Glass className="w-full max-w-lg p-6 text-center sm:p-8" data-testid="public-share-invalid">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-warn/40 bg-warn/10 text-warn">
              <AlertTriangle className="h-5 w-5" aria-hidden />
            </div>
            <h1 className="mt-4 text-xl font-semibold tracking-tight text-ink">
              Invalid or incomplete share card link
            </h1>
            <p className="mt-2 text-base leading-relaxed text-muted">
              This share link is missing its score data or was cut off. Because FaceLab never uploads cards to a server,
              a broken URL cannot be looked up remotely.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <Link to="/new">
                <Button variant="primary" size="lg" trailingIcon={<ArrowRight className="h-4 w-4" />}>
                  Try your own face free
                </Button>
              </Link>
              <Link to="/welcome">
                <Button variant="secondary" size="lg">
                  Explore FaceLab
                </Button>
              </Link>
            </div>
          </Glass>
        )}
      </main>
    </div>
  );
}
