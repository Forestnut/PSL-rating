import * as React from "react";
import { Link, useNavigate } from "react-router";
import {
  Bookmark,
  ChevronRight,
  LogOut,
  ScanFace,
  Settings,
  Shield,
  SlidersHorizontal,
  UserPen,
  Activity,
} from "lucide-react";
import { pickLocale, useLocale } from "@/lib/i18n";
import { supabase } from "@/lib/supabase";
import { useAnalysisLibrary } from "@/store/analysis";
import { useAuthStore, useIsStaff } from "@/store/auth";
import { cn } from "@/lib/utils";

const useCounts = (userId: string | null) => {
  const [counts, setCounts] = React.useState<{ posts: number | null; following: number | null }>({
    posts: null,
    following: null,
  });
  React.useEffect(() => {
    const client = supabase();
    if (!client || !userId) return;
    let cancelled = false;
    void (async () => {
      try {
        const [posts, following] = await Promise.all([
          client.from("social_posts").select("id", { count: "exact", head: true }).eq("author_id", userId),
          client.from("user_follows").select("followee_id", { count: "exact", head: true }).eq("follower_id", userId),
        ]);
        if (!cancelled) setCounts({ posts: posts.count ?? 0, following: following.count ?? 0 });
      } catch {
        /* the counters simply stay as dashes */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId]);
  return counts;
};

const Row = ({
  to,
  icon: Icon,
  label,
  testId,
}: {
  to: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  label: string;
  testId?: string;
}) => (
  <Link
    to={to}
    data-testid={testId}
    className="focusring flex items-center gap-3 rounded-2xl border border-line/70 bg-panel px-4 py-3.5 text-[15px] font-medium text-ink shadow-sm transition-colors hover:bg-raised"
  >
    <Icon className="h-[18px] w-[18px] text-accent" strokeWidth={1.8} />
    <span className="flex-1">{label}</span>
    <ChevronRight className="h-4 w-4 text-faint" aria-hidden />
  </Link>
);

/** `/account` for a signed-in person: avatar, counters, clean navigation rows and an obvious sign-out. */
export function ProfileHub() {
  const locale = useLocale();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const profile = useAuthStore((s) => s.profile);
  const signOut = useAuthStore((s) => s.signOut);
  const isStaff = useIsStaff();
  const library = useAnalysisLibrary();
  const counts = useCounts(user?.id ?? null);
  const username = profile?.username ?? user?.email?.split("@")[0] ?? "";
  const name = profile?.display_name || username;
  const show = (value: number | null) => (value === null ? "–" : String(value));

  const stats = [
    { label: pickLocale(locale, { en: "Scans", pl: "Skany" }), value: String(library.length) },
    { label: pickLocale(locale, { en: "Posts", pl: "Posty" }), value: show(counts.posts) },
    { label: pickLocale(locale, { en: "Following", pl: "Obserwowani" }), value: show(counts.following) },
  ];

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-4" data-testid="account-hub">
      <div className="flex items-center justify-between">
        <Link
          to="/settings"
          aria-label={pickLocale(locale, { en: "Settings", pl: "Ustawienia" })}
          className="focusring flex h-10 w-10 items-center justify-center rounded-full border border-line/70 bg-panel text-muted shadow-sm hover:text-ink"
        >
          <Settings className="h-[18px] w-[18px]" />
        </Link>
        <button
          type="button"
          data-testid="hub-sign-out-top"
          onClick={() => void signOut().then(() => navigate("/welcome", { replace: true }))}
          className="focusring h-9 rounded-full border border-line/70 bg-panel px-4 text-sm font-medium text-ink shadow-sm hover:bg-raised"
        >
          {pickLocale(locale, { en: "Sign out", pl: "Wyloguj się" })}
        </button>
      </div>

      <div className="flex flex-col items-center text-center">
        <div className="relative h-24 w-24 overflow-hidden rounded-full border-2 border-panel bg-raised shadow-md">
          {profile?.avatar_url ? (
            <img src={profile.avatar_url} alt="" className="h-full w-full object-cover" />
          ) : (
            <span className="flex h-full w-full items-center justify-center text-3xl font-semibold text-muted">
              {(name || "?").charAt(0).toUpperCase()}
            </span>
          )}
        </div>
        <h1 className="mt-3 text-xl font-semibold tracking-tight text-ink">{name}</h1>
        <p className="text-sm text-muted">@{username}</p>
        {profile?.age_confirmed_18_plus && (
          <span className="mt-1.5 rounded-full bg-accent/10 px-2 py-0.5 text-2xs font-semibold text-accent">18+</span>
        )}
      </div>

      <dl className="grid grid-cols-3 rounded-2xl border border-line/70 bg-panel py-3 shadow-sm">
        {stats.map((stat, index) => (
          <div key={stat.label} className={cn("text-center", index > 0 && "border-l border-line/70")}>
            <dd className="text-lg font-semibold text-ink">{stat.value}</dd>
            <dt className="text-xs text-muted">{stat.label}</dt>
          </div>
        ))}
      </dl>

      <div className="flex flex-col gap-2.5">
        <Row
          to="/history"
          icon={ScanFace}
          label={pickLocale(locale, { en: "My 3D scans", pl: "Moje skany 3D" })}
          testId="hub-scans"
        />
        <Row
          to="/progress"
          icon={Activity}
          label={pickLocale(locale, { en: "Habit tracker & routine", pl: "Tracker nawyków i rutyna" })}
        />
        <Row
          to="/guides"
          icon={Bookmark}
          label={pickLocale(locale, { en: "Saved cards and guides", pl: "Zapisane karty i poradniki" })}
        />
        <Row
          to="/account?view=edit"
          icon={UserPen}
          label={pickLocale(locale, { en: "Edit profile & consents", pl: "Edytuj profil i zgody" })}
          testId="hub-edit-profile"
        />
        <Row
          to="/settings"
          icon={SlidersHorizontal}
          label={pickLocale(locale, { en: "Settings & privacy", pl: "Ustawienia i prywatność" })}
        />
        {isStaff && (
          <Row
            to="/admin"
            icon={Shield}
            label={pickLocale(locale, { en: "Admin panel", pl: "Panel Admina" })}
            testId="hub-admin"
          />
        )}
      </div>

      <div className="flex flex-col gap-2.5 pt-2">
        <Link
          to="/new"
          className="focusring flex h-12 items-center justify-center rounded-full bg-ink text-[15px] font-semibold text-canvas"
        >
          {pickLocale(locale, { en: "New 3D face scan", pl: "Nowy skan twarzy 3D" })}
        </Link>
        <button
          type="button"
          data-testid="hub-sign-out"
          onClick={() => void signOut().then(() => navigate("/welcome", { replace: true }))}
          className="focusring flex h-12 items-center justify-center gap-2 rounded-full border border-line bg-panel text-[15px] font-medium text-bad shadow-sm hover:bg-raised"
        >
          <LogOut className="h-4 w-4" aria-hidden />
          {pickLocale(locale, { en: "Sign out", pl: "Wyloguj się" })}
        </button>
      </div>
    </div>
  );
}
