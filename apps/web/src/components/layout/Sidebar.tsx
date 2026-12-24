import { Link, useLocation, useNavigate } from "react-router";
import { LogOut, Settings } from "lucide-react";
import { pickLocale, useLocale, type Locale } from "@/lib/i18n";
import { useAuthStore } from "@/store/auth";
import { cn } from "@/lib/utils";
import { BrandMark } from "./BrandMark";
import { NAV_ICONS } from "./navIcons";
import { SIDEBAR_NAV, isNavItemActive } from "./navigation";

const SIDEBAR_LABELS: Record<string, { en: string; pl: string }> = {
  "/app": { en: "Discover", pl: "Start / Odkrywaj" },
  "/new": { en: "3D scan", pl: "Skan 3D" },
  "/facegpt": { en: "FaceLab AI", pl: "FaceLab AI" },
  "/progress": { en: "Progress", pl: "Postępy" },
  "/guides": { en: "Knowledge base", pl: "Baza wiedzy" },
  "/community": { en: "Community", pl: "Społeczność" },
  "/messages": { en: "Messages", pl: "Wiadomości" },
  "/rate": { en: "Rating", pl: "Ocenianie" },
};

const sidebarLabel = (href: string, fallback: string, locale: Locale) => {
  const entry = SIDEBAR_LABELS[href];
  return entry ? pickLocale(locale, entry) : fallback;
};

/** Desktop-only left navigation: brand, seven sections and a compact account card that always offers sign-out. */
export const Sidebar = () => {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const locale = useLocale();
  const user = useAuthStore((s) => s.user);
  const profile = useAuthStore((s) => s.profile);
  const signOut = useAuthStore((s) => s.signOut);
  const username = profile?.username ?? user?.email?.split("@")[0] ?? "";
  const initial = (profile?.display_name ?? username ?? "?").trim().charAt(0).toUpperCase() || "?";

  const handleSignOut = async () => {
    await signOut();
    navigate("/welcome", { replace: true });
  };

  return (
    <aside
      data-testid="app-sidebar"
      aria-label={pickLocale(locale, { en: "Main navigation", pl: "Nawigacja główna" })}
      className="no-print fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-line/70 bg-panel/70 px-3 pb-3 pt-5 backdrop-blur-2xl lg:flex"
    >
      <Link to="/app" className="focusring mb-6 flex items-center gap-2.5 rounded-xl px-2.5 py-1" aria-label="FaceLab">
        <BrandMark className="h-7 w-7" />
        <span className="text-[15px] font-semibold tracking-[0.14em] text-ink">FACELAB</span>
      </Link>

      <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto">
        {SIDEBAR_NAV.map((item) => {
          const Icon = NAV_ICONS[item.icon] ?? NAV_ICONS.LayoutDashboard;
          const active = isNavItemActive(item, pathname, SIDEBAR_NAV);
          return (
            <Link
              key={item.href}
              to={item.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "focusring flex items-center gap-3 rounded-xl px-3 py-2.5 text-[14px] font-medium transition-colors",
                active ? "bg-accent/10 text-accent" : "text-muted hover:bg-raised/70 hover:text-ink",
              )}
            >
              <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={active ? 2 : 1.7} />
              <span className="truncate">{sidebarLabel(item.href, item.label, locale)}</span>
            </Link>
          );
        })}
      </nav>

      <div className="mt-3 rounded-2xl border border-line/70 bg-canvas/70 p-3 shadow-sm" data-testid="sidebar-account">
        {user ? (
          <>
            <div className="flex items-center gap-2.5">
              <Link
                to="/account"
                className="focusring flex min-w-0 flex-1 items-center gap-2.5 rounded-xl"
                aria-label={pickLocale(locale, { en: "Profile", pl: "Profil" })}
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-raised text-sm font-semibold text-ink">
                  {profile?.avatar_url ? (
                    <img src={profile.avatar_url} alt="" className="h-full w-full object-cover" />
                  ) : (
                    initial
                  )}
                </span>
                <span className="min-w-0 truncate text-sm font-medium text-ink">@{username}</span>
              </Link>
              <Link
                to="/settings"
                aria-label={pickLocale(locale, { en: "Settings", pl: "Ustawienia" })}
                className="focusring flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted hover:bg-raised hover:text-ink"
              >
                <Settings className="h-4 w-4" />
              </Link>
            </div>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              data-testid="sidebar-sign-out"
              className="focusring mt-2.5 flex h-9 w-full items-center justify-center gap-2 rounded-full border border-line bg-panel text-sm font-medium text-ink transition-colors hover:bg-raised"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden />
              {pickLocale(locale, { en: "Sign out", pl: "Wyloguj się" })}
            </button>
          </>
        ) : (
          <div className="flex items-center gap-2">
            <Link
              to="/account"
              className="focusring flex h-9 flex-1 items-center justify-center rounded-full bg-ink text-sm font-medium text-canvas"
            >
              {pickLocale(locale, { en: "Sign in", pl: "Zaloguj się" })}
            </Link>
            <Link
              to="/settings"
              aria-label={pickLocale(locale, { en: "Settings", pl: "Ustawienia" })}
              className="focusring flex h-9 w-9 items-center justify-center rounded-full text-muted hover:bg-raised hover:text-ink"
            >
              <Settings className="h-4 w-4" />
            </Link>
          </div>
        )}
      </div>
    </aside>
  );
};
