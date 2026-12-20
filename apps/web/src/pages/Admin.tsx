import * as React from "react";
import { Link } from "react-router";
import { Ban, EyeOff, Flag, RefreshCw, ScrollText, ShieldAlert, ShieldCheck, Sparkles, Users } from "lucide-react";
import { Page } from "@/components/layout/Page";
import { Button } from "@/components/ui/Button";
import { Field, Input, SegmentedControl, Select, Textarea } from "@/components/ui/Controls";
import { Badge, type Tone } from "@/components/ui/Indicators";
import { Modal } from "@/components/ui/Overlay";
import { Callout, Panel, PanelHeader } from "@/components/ui/Surfaces";
import { pickLocale, useLocale, type Locale } from "@/lib/i18n";
import { AiSettings } from "@/pages/settings/AiSettings";
import {
  adminGetDashboardStats,
  adminListUsers,
  adminModerateContent,
  adminResolveReport,
  adminSetUserRole,
  adminSetUserStatus,
  describeSocialError,
  listAdminAuditLogs,
  listModerationReports,
  type AdminAuditLogRow,
  type AdminDashboardStats,
  type AdminUserListRow,
  type ModerationReportRow,
  type ReportStatus,
} from "@/lib/social";
import { supabase } from "@/lib/supabase";
import { useAuthStore, useIsAdmin, useIsStaff, type AccountStatus, type AppRole } from "@/store/auth";

type AdminTab = "reports" | "users" | "audit" | "ai";
type ReportFilter = ReportStatus | "all";
type RoleFilter = AppRole | "all";
type StatusFilter = AccountStatus | "all";

const URGENT_REASONS = new Set(["minor", "non_consensual"]);

const formatDateTime = (iso: string, locale: Locale): string => {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString(locale === "pl" ? "pl-PL" : "en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  });
};

const reportStatusTone = (status: ReportStatus): Tone => {
  if (status === "open") return "bad";
  if (status === "reviewing") return "warn";
  if (status === "resolved") return "good";
  return "neutral";
};

const accountStatusTone = (status: AccountStatus): Tone => {
  if (status === "banned") return "bad";
  if (status === "suspended") return "warn";
  return "good";
};

const roleTone = (role: AppRole): Tone => {
  if (role === "admin") return "accent";
  if (role === "moderator") return "ai";
  return "neutral";
};

const defaultFutureSuspension = () => {
  const date = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

export default function AdminPage() {
  const client = supabase();
  const locale = useLocale();
  const user = useAuthStore((s) => s.user);
  const profile = useAuthStore((s) => s.profile);
  const isStaff = useIsStaff();
  const isAdmin = useIsAdmin();

  const [tab, setTab] = React.useState<AdminTab>("reports");
  const refreshProfile = useAuthStore((s) => s.refreshProfile);
  const updateProfile = useAuthStore((s) => s.updateProfile);
  const [activating, setActivating] = React.useState(false);
  const [activationError, setActivationError] = React.useState<string | null>(null);

  // The staff check mirrors the server, so re-read the profile instead of trusting a stale copy.
  React.useEffect(() => {
    if (user) void refreshProfile().catch(() => undefined);
  }, [user, refreshProfile]);

  const confirmAge = async () => {
    setActivating(true);
    setActivationError(null);
    try {
      await updateProfile({ age_confirmed_18_plus: true });
    } catch (error) {
      setActivationError((error as { message?: string }).message ?? "Error");
    } finally {
      setActivating(false);
    }
  };
  const [refreshTick, setRefreshTick] = React.useState(0);
  const [stats, setStats] = React.useState<AdminDashboardStats | null>(null);
  const [globalError, setGlobalError] = React.useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = React.useState<string | null>(null);
  const [loadingStats, setLoadingStats] = React.useState(false);

  // Reports state
  const [reportFilter, setReportFilter] = React.useState<ReportFilter>("open");
  const [reports, setReports] = React.useState<ModerationReportRow[]>([]);
  const [loadingReports, setLoadingReports] = React.useState(false);
  const [activeReport, setActiveReport] = React.useState<ModerationReportRow | null>(null);
  const [resolutionNote, setResolutionNote] = React.useState("");
  const [reportBusy, setReportBusy] = React.useState(false);

  // Users state
  const [userSearch, setUserSearch] = React.useState("");
  const [userRoleFilter, setUserRoleFilter] = React.useState<RoleFilter>("all");
  const [userStatusFilter, setUserStatusFilter] = React.useState<StatusFilter>("all");
  const [users, setUsers] = React.useState<AdminUserListRow[]>([]);
  const [loadingUsers, setLoadingUsers] = React.useState(false);
  const [roleTarget, setRoleTarget] = React.useState<AdminUserListRow | null>(null);
  const [nextRole, setNextRole] = React.useState<AppRole>("user");
  const [roleReason, setRoleReason] = React.useState("");
  const [statusTarget, setStatusTarget] = React.useState<AdminUserListRow | null>(null);
  const [nextStatus, setNextStatus] = React.useState<AccountStatus>("suspended");
  const [statusReason, setStatusReason] = React.useState("");
  const [suspendedUntilInput, setSuspendedUntilInput] = React.useState(defaultFutureSuspension);
  const [userBusy, setUserBusy] = React.useState(false);

  // Audit logs state
  const [auditLogs, setAuditLogs] = React.useState<AdminAuditLogRow[]>([]);
  const [loadingAudit, setLoadingAudit] = React.useState(false);

  const triggerRefresh = React.useCallback(() => {
    setGlobalError(null);
    setActionSuccess(null);
    setRefreshTick((n) => n + 1);
  }, []);

  React.useEffect(() => {
    if (!user || !isStaff || !client) return;
    let active = true;
    setLoadingStats(true);
    adminGetDashboardStats(client)
      .then((data) => {
        if (active) setStats(data);
      })
      .catch((err) => {
        if (active) setGlobalError(describeSocialError(err as { code?: string; message?: string }, locale));
      })
      .finally(() => {
        if (active) setLoadingStats(false);
      });
    return () => {
      active = false;
    };
  }, [user, isStaff, client, locale, refreshTick]);

  React.useEffect(() => {
    if (!user || !isStaff || !client || tab !== "reports") return;
    let active = true;
    setLoadingReports(true);
    listModerationReports(client, { status: reportFilter === "all" ? undefined : reportFilter, limit: 100 })
      .then((rows) => {
        if (active) setReports(rows);
      })
      .catch((err) => {
        if (active) setGlobalError(describeSocialError(err as { code?: string; message?: string }, locale));
      })
      .finally(() => {
        if (active) setLoadingReports(false);
      });
    return () => {
      active = false;
    };
  }, [user, isStaff, client, tab, reportFilter, locale, refreshTick]);

  React.useEffect(() => {
    if (!user || !isStaff || !client || tab !== "users") return;
    let active = true;
    setLoadingUsers(true);
    adminListUsers(client, {
      search: userSearch.trim() || undefined,
      role: userRoleFilter === "all" ? undefined : userRoleFilter,
      status: userStatusFilter === "all" ? undefined : userStatusFilter,
      limit: 100,
    })
      .then((rows) => {
        if (active) setUsers(rows);
      })
      .catch((err) => {
        if (active) setGlobalError(describeSocialError(err as { code?: string; message?: string }, locale));
      })
      .finally(() => {
        if (active) setLoadingUsers(false);
      });
    return () => {
      active = false;
    };
  }, [user, isStaff, client, tab, userSearch, userRoleFilter, userStatusFilter, locale, refreshTick]);

  React.useEffect(() => {
    if (!user || !isStaff || !isAdmin || !client || tab !== "audit") return;
    let active = true;
    setLoadingAudit(true);
    listAdminAuditLogs(client, { limit: 100 })
      .then((rows) => {
        if (active) setAuditLogs(rows);
      })
      .catch((err) => {
        if (active) setGlobalError(describeSocialError(err as { code?: string; message?: string }, locale));
      })
      .finally(() => {
        if (active) setLoadingAudit(false);
      });
    return () => {
      active = false;
    };
  }, [user, isStaff, isAdmin, client, tab, locale, refreshTick]);

  if (!user || !isStaff) {
    const missingActivation =
      profile && (profile.role === "admin" || profile.role === "moderator") && !profile.age_confirmed_18_plus;

    return (
      <Page width="form">
        <Panel className="mx-auto max-w-lg p-6 text-center" data-testid="admin-access-denied">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-bad/30 bg-bad/10 text-bad">
            <ShieldAlert className="h-6 w-6" aria-hidden />
          </div>
          <h1 className="mt-4 text-title font-semibold tracking-tight text-ink">
            {pickLocale(locale, { en: "Access restricted", pl: "Dostęp ograniczony" })}
          </h1>
          <p className="mt-2 text-md text-muted">
            {missingActivation
              ? pickLocale(locale, {
                  en: "Staff access requires an active account with 18+ confirmation saved on your profile.",
                  pl: "Dostęp moderatora/administratora wymaga aktywnego konta i potwierdzenia pełnoletności (18+) w profilu.",
                })
              : pickLocale(locale, {
                  en: "The moderation and admin console is available only to active moderators and administrators.",
                  pl: "Panel administracji i moderacji jest dostępny wyłącznie dla aktywnych moderatorów i administratorów.",
                })}
          </p>
          {missingActivation && (
            <div className="mt-4">
              <button
                type="button"
                disabled={activating}
                onClick={() => void confirmAge()}
                className="focusring inline-flex h-10 items-center rounded-full bg-accent px-4 text-sm font-medium text-canvas"
                data-testid="admin-confirm-age"
              >
                {pickLocale(locale, { en: "I confirm I am 18 or older", pl: "Potwierdzam, że mam 18 lat" })}
              </button>
              {activationError && (
                <p role="alert" className="mt-2 text-sm text-bad">
                  {activationError}
                </p>
              )}
            </div>
          )}
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <Link
              to="/account"
              className="focusring inline-flex h-10 items-center rounded-full bg-accent px-4 text-sm font-medium text-canvas"
            >
              {pickLocale(locale, { en: "Go to Account", pl: "Przejdź do konta" })}
            </Link>
            <Link
              to="/"
              className="focusring inline-flex h-10 items-center rounded-full border border-line bg-raised px-4 text-sm font-medium text-ink"
            >
              {pickLocale(locale, { en: "Back to Home", pl: "Wróć na start" })}
            </Link>
          </div>
        </Panel>
      </Page>
    );
  }

  const handleReportAction = async (mode: "hide_resolve" | "reviewing" | "resolved" | "dismissed") => {
    if (!client || !activeReport) return;
    setReportBusy(true);
    setGlobalError(null);
    setActionSuccess(null);
    try {
      const note = resolutionNote.trim() || null;
      if (mode === "hide_resolve") {
        if (activeReport.target_type === "user") {
          throw new Error(
            pickLocale(locale, {
              en: "User reports cannot hide content directly; manage the account in the Users tab.",
              pl: "Zgłoszeń użytkownika nie można ukryć jako treści — zmień status konta w zakładce Użytkownicy.",
            }),
          );
        }
        await adminModerateContent(client, {
          targetType: activeReport.target_type,
          targetId: activeReport.target_id,
          action: "hide",
          reason: note,
        });
        await adminResolveReport(client, activeReport.id, "resolved", note);
      } else {
        await adminResolveReport(client, activeReport.id, mode, note);
      }
      setActiveReport(null);
      setResolutionNote("");
      setActionSuccess(pickLocale(locale, { en: "Report updated.", pl: "Zgłoszenie zaktualizowane." }));
      setRefreshTick((n) => n + 1);
    } catch (err) {
      setGlobalError(describeSocialError(err as { code?: string; message?: string }, locale));
    } finally {
      setReportBusy(false);
    }
  };

  const handleSaveRole = async () => {
    if (!client || !roleTarget || !isAdmin) return;
    setUserBusy(true);
    setGlobalError(null);
    setActionSuccess(null);
    try {
      await adminSetUserRole(client, roleTarget.id, nextRole, roleReason);
      setRoleTarget(null);
      setRoleReason("");
      setActionSuccess(pickLocale(locale, { en: "User role updated.", pl: "Rola użytkownika zaktualizowana." }));
      setRefreshTick((n) => n + 1);
    } catch (err) {
      setGlobalError(describeSocialError(err as { code?: string; message?: string }, locale));
    } finally {
      setUserBusy(false);
    }
  };

  const handleSaveStatus = async () => {
    if (!client || !statusTarget) return;
    const reason = statusReason.trim();
    if (!reason) {
      setGlobalError(
        pickLocale(locale, {
          en: "A reason is required to change account status.",
          pl: "Podaj powód zmiany statusu konta.",
        }),
      );
      return;
    }
    let suspendedUntilIso: string | null = null;
    if (nextStatus === "suspended") {
      const parsed = new Date(suspendedUntilInput);
      if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
        setGlobalError(
          pickLocale(locale, {
            en: "Choose a future date and time for the suspension.",
            pl: "Wybierz przyszłą datę i godzinę zakończenia zawieszenia.",
          }),
        );
        return;
      }
      suspendedUntilIso = parsed.toISOString();
    }

    setUserBusy(true);
    setGlobalError(null);
    setActionSuccess(null);
    try {
      await adminSetUserStatus(client, {
        targetUserId: statusTarget.id,
        status: nextStatus,
        reason,
        suspendedUntil: suspendedUntilIso,
      });
      setStatusTarget(null);
      setStatusReason("");
      setActionSuccess(pickLocale(locale, { en: "Account status updated.", pl: "Status konta zaktualizowany." }));
      setRefreshTick((n) => n + 1);
    } catch (err) {
      setGlobalError(describeSocialError(err as { code?: string; message?: string }, locale));
    } finally {
      setUserBusy(false);
    }
  };

  const kpiCards = [
    {
      label: pickLocale(locale, { en: "Users", pl: "Użytkownicy" }),
      value: stats ? `${stats.users_total}` : "—",
      sub: stats
        ? pickLocale(locale, { en: `+${stats.users_new_7d} in 7d`, pl: `+${stats.users_new_7d} w 7 dni` })
        : undefined,
    },
    {
      label: pickLocale(locale, { en: "Open reports", pl: "Otwarte zgłoszenia" }),
      value: stats ? `${stats.reports_open}` : "—",
      tone: stats && stats.reports_open > 0 ? "text-bad" : "text-ink",
    },
    {
      label: pickLocale(locale, { en: "Staff", pl: "Zespół" }),
      value: stats ? `${stats.admins + stats.moderators}` : "—",
      sub: stats
        ? pickLocale(locale, {
            en: `${stats.admins} admin · ${stats.moderators} mod`,
            pl: `${stats.admins} adm · ${stats.moderators} mod`,
          })
        : undefined,
    },
    {
      label: pickLocale(locale, { en: "Restricted", pl: "Ograniczone" }),
      value: stats ? `${stats.suspended + stats.banned}` : "—",
      sub: stats
        ? pickLocale(locale, {
            en: `${stats.suspended} susp. · ${stats.banned} ban`,
            pl: `${stats.suspended} zaw. · ${stats.banned} ban`,
          })
        : undefined,
    },
    {
      label: pickLocale(locale, { en: "Community", pl: "Społeczność" }),
      value: stats ? `${stats.posts + stats.threads}` : "—",
      sub: stats
        ? pickLocale(locale, {
            en: `${stats.posts} posts · ${stats.threads} threads`,
            pl: `${stats.posts} postów · ${stats.threads} wątków`,
          })
        : undefined,
    },
    {
      label: pickLocale(locale, { en: "Photos & Groups", pl: "Zdjęcia i grupy" }),
      value: stats ? `${stats.photos}` : "—",
      sub: stats
        ? pickLocale(locale, {
            en: `${stats.rating_sets} rating sets`,
            pl: `${stats.rating_sets} grup ocen`,
          })
        : undefined,
    },
  ];

  return (
    <Page width="wide" data-testid="admin-console">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-title font-semibold tracking-tight text-ink">
              {pickLocale(locale, { en: "Moderation & Admin Console", pl: "Panel administracji i moderacji" })}
            </h1>
            <Badge tone={isAdmin ? "accent" : "ai"}>
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
              {isAdmin
                ? pickLocale(locale, { en: "Admin", pl: "Administrator" })
                : pickLocale(locale, { en: "Moderator", pl: "Moderator" })}
            </Badge>
          </div>
          <p className="mt-1 text-md text-muted">
            {pickLocale(locale, {
              en: "Review safety reports, manage account statuses, and inspect audit records under strict database RLS.",
              pl: "Obsługuj zgłoszenia, zarządzaj statusami kont i sprawdzaj logi audytu zgodnie z politykami RLS.",
            })}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={triggerRefresh} disabled={!client || loadingStats}>
            <RefreshCw className="h-4 w-4" aria-hidden />
            {pickLocale(locale, { en: "Refresh", pl: "Odśwież" })}
          </Button>
          <Link
            to="/account"
            className="focusring inline-flex h-9 items-center rounded-full border border-line bg-raised px-3.5 text-sm font-medium text-ink"
          >
            {pickLocale(locale, { en: "Account", pl: "Konto" })}
          </Link>
        </div>
      </div>

      {!client && (
        <Callout tone="neutral">
          {pickLocale(locale, {
            en: "Cloud connection is not active in this environment. Connect Supabase to load live reports, users, and audit logs.",
            pl: "Połączenie z chmurą nie jest aktywne w tym środowisku. Połącz Supabase, aby załadować zgłoszenia, użytkowników i logi audytu.",
          })}
        </Callout>
      )}

      {globalError && <Callout tone="bad">{globalError}</Callout>}
      {actionSuccess && <Callout tone="good">{actionSuccess}</Callout>}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6" data-testid="admin-kpi-strip">
        {kpiCards.map((card) => (
          <Panel key={card.label} className="p-3.5">
            <div className="text-xs font-medium text-faint">{card.label}</div>
            <div className={`numeric mt-1 text-xl font-semibold ${card.tone ?? "text-ink"}`}>{card.value}</div>
            {card.sub && <div className="mt-0.5 truncate text-xs text-muted">{card.sub}</div>}
          </Panel>
        ))}
      </div>

      <SegmentedControl
        value={tab}
        onChange={setTab}
        options={[
          {
            value: "reports",
            label: (
              <span className="inline-flex items-center gap-1.5">
                <Flag className="h-3.5 w-3.5" aria-hidden />
                {pickLocale(locale, { en: "Reports", pl: "Zgłoszenia" })}
              </span>
            ),
          },
          {
            value: "users",
            label: (
              <span className="inline-flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5" aria-hidden />
                {pickLocale(locale, { en: "Users", pl: "Użytkownicy" })}
              </span>
            ),
          },
          {
            value: "audit",
            label: (
              <span className="inline-flex items-center gap-1.5">
                <ScrollText className="h-3.5 w-3.5" aria-hidden />
                {pickLocale(locale, { en: "Audit log", pl: "Logi audytu" })}
              </span>
            ),
          },
          {
            value: "ai",
            label: (
              <span className="inline-flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5" aria-hidden />
                {pickLocale(locale, { en: "AI & Prompts", pl: "AI i Prompty" })}
              </span>
            ),
          },
        ]}
        wrap
      />

      {tab === "reports" && (
        <Panel className="p-4" data-testid="admin-reports-tab">
          <PanelHeader
            className="px-0 pt-0"
            title={pickLocale(locale, { en: "Moderation queue", pl: "Kolejka zgłoszeń" })}
            subtitle={pickLocale(locale, {
              en: "Urgent safety reports (minor / non-consensual) are quarantined immediately by the database.",
              pl: "Pilne zgłoszenia bezpieczeństwa są automatycznie izolowane przez bazę danych.",
            })}
            action={
              <Select
                aria-label={pickLocale(locale, {
                  en: "Filter reports by status",
                  pl: "Filtruj zgłoszenia po statusie",
                })}
                value={reportFilter}
                onChange={(e) => setReportFilter(e.target.value as ReportFilter)}
                compact
              >
                <option value="open">{pickLocale(locale, { en: "Open", pl: "Otwarte" })}</option>
                <option value="reviewing">{pickLocale(locale, { en: "Reviewing", pl: "W trakcie" })}</option>
                <option value="resolved">{pickLocale(locale, { en: "Resolved", pl: "Rozwiązane" })}</option>
                <option value="dismissed">{pickLocale(locale, { en: "Dismissed", pl: "Odrzucone" })}</option>
                <option value="all">{pickLocale(locale, { en: "All statuses", pl: "Wszystkie statusy" })}</option>
              </Select>
            }
          />

          <div className="mt-4">
            {loadingReports ? (
              <p className="text-md text-muted">
                {pickLocale(locale, { en: "Loading reports…", pl: "Ładowanie zgłoszeń…" })}
              </p>
            ) : reports.length === 0 ? (
              <p className="text-md text-muted">
                {pickLocale(locale, {
                  en: "No reports match the current filter.",
                  pl: "Brak zgłoszeń dla wybranego filtra.",
                })}
              </p>
            ) : (
              <div className="divide-y divide-line">
                {reports.map((report) => {
                  const urgent = URGENT_REASONS.has(report.reason);
                  return (
                    <div
                      key={report.id}
                      className="flex flex-wrap items-start justify-between gap-3 py-3.5 first:pt-0 last:pb-0"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={reportStatusTone(report.status)}>{report.status}</Badge>
                          <Badge tone={urgent ? "bad" : "warn"}>{report.reason}</Badge>
                          <span className="text-sm font-medium text-ink">
                            {report.target_type} ·{" "}
                            <span className="font-mono text-xs text-muted">{report.target_id.slice(0, 8)}</span>
                          </span>
                        </div>
                        {report.details && <p className="mt-1.5 text-md text-muted">{report.details}</p>}
                        {report.resolution_note && (
                          <p className="mt-1 text-sm text-faint">
                            {pickLocale(locale, { en: "Note:", pl: "Notatka:" })} {report.resolution_note}
                          </p>
                        )}
                        <p className="mt-1 text-xs text-faint">{formatDateTime(report.created_at, locale)}</p>
                      </div>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setActiveReport(report);
                          setResolutionNote(report.resolution_note ?? "");
                        }}
                      >
                        {pickLocale(locale, { en: "Review", pl: "Rozpatrz" })}
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Panel>
      )}

      {tab === "users" && (
        <Panel className="p-4" data-testid="admin-users-tab">
          <PanelHeader
            className="px-0 pt-0"
            title={pickLocale(locale, { en: "User directory", pl: "Lista użytkowników" })}
            subtitle={pickLocale(locale, {
              en: isAdmin
                ? "Administrators can change roles and account statuses (excluding their own account)."
                : "Moderators can suspend or ban ordinary accounts with a written reason.",
              pl: isAdmin
                ? "Administratorzy mogą zmieniać role i statusy kont (z wyłączeniem własnego konta)."
                : "Moderatorzy mogą zawieszać lub blokować zwykłe konta z podaniem powodu.",
            })}
          />
          <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_160px_160px]">
            <Input
              value={userSearch}
              onChange={(e) => setUserSearch(e.target.value)}
              placeholder={pickLocale(locale, {
                en: "Search @username or name…",
                pl: "Szukaj @username lub nazwy…",
              })}
              aria-label={pickLocale(locale, { en: "Search users", pl: "Szukaj użytkowników" })}
            />
            <Select
              aria-label={pickLocale(locale, { en: "Filter by role", pl: "Filtruj po roli" })}
              value={userRoleFilter}
              onChange={(e) => setUserRoleFilter(e.target.value as RoleFilter)}
            >
              <option value="all">{pickLocale(locale, { en: "All roles", pl: "Wszystkie role" })}</option>
              <option value="user">{pickLocale(locale, { en: "User", pl: "Użytkownik" })}</option>
              <option value="moderator">{pickLocale(locale, { en: "Moderator", pl: "Moderator" })}</option>
              <option value="admin">{pickLocale(locale, { en: "Admin", pl: "Admin" })}</option>
            </Select>
            <Select
              aria-label={pickLocale(locale, { en: "Filter by status", pl: "Filtruj po statusie" })}
              value={userStatusFilter}
              onChange={(e) => setUserStatusFilter(e.target.value as StatusFilter)}
            >
              <option value="all">{pickLocale(locale, { en: "All statuses", pl: "Wszystkie statusy" })}</option>
              <option value="active">{pickLocale(locale, { en: "Active", pl: "Aktywne" })}</option>
              <option value="suspended">{pickLocale(locale, { en: "Suspended", pl: "Zawieszone" })}</option>
              <option value="banned">{pickLocale(locale, { en: "Banned", pl: "Zablokowane" })}</option>
            </Select>
          </div>

          <div className="mt-4">
            {loadingUsers ? (
              <p className="text-md text-muted">
                {pickLocale(locale, { en: "Loading users…", pl: "Ładowanie użytkowników…" })}
              </p>
            ) : users.length === 0 ? (
              <p className="text-md text-muted">
                {pickLocale(locale, { en: "No users found.", pl: "Nie znaleziono użytkowników." })}
              </p>
            ) : (
              <div className="divide-y divide-line">
                {users.map((row) => {
                  const isSelf = row.id === user.id;
                  const canModerateRow = !isSelf && (isAdmin || row.role === "user");
                  return (
                    <div
                      key={row.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-3.5 first:pt-0 last:pb-0"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-md font-medium text-ink">
                            {row.display_name || `@${row.username}`}
                          </span>
                          <span className="text-sm text-muted">@{row.username}</span>
                          <Badge tone={roleTone(row.role)}>{row.role}</Badge>
                          <Badge tone={accountStatusTone(row.status)}>{row.status}</Badge>
                          {isSelf && <Badge tone="neutral">{pickLocale(locale, { en: "You", pl: "Ty" })}</Badge>}
                        </div>
                        <p className="mt-0.5 text-xs text-faint">
                          {row.email ? `${row.email} · ` : ""}
                          {formatDateTime(row.created_at, locale)}
                          {row.status_reason ? ` · ${row.status_reason}` : ""}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {isAdmin && !isSelf && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              setRoleTarget(row);
                              setNextRole(row.role);
                              setRoleReason("");
                            }}
                          >
                            {pickLocale(locale, { en: "Change role", pl: "Zmień rolę" })}
                          </Button>
                        )}
                        {canModerateRow && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setStatusTarget(row);
                              setNextStatus(row.status === "active" ? "suspended" : "active");
                              setStatusReason(row.status_reason ?? "");
                              setSuspendedUntilInput(defaultFutureSuspension());
                            }}
                          >
                            <Ban className="h-3.5 w-3.5" aria-hidden />
                            {pickLocale(locale, { en: "Change status", pl: "Zmień status" })}
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Panel>
      )}

      {tab === "audit" && (
        <Panel className="p-4" data-testid="admin-audit-tab">
          <PanelHeader
            className="px-0 pt-0"
            title={pickLocale(locale, { en: "Audit log", pl: "Logi audytu moderacji" })}
            subtitle={pickLocale(locale, {
              en: "Immutable record of role updates, account suspensions, content actions, and report resolutions.",
              pl: "Niezmienny rejestr zmian ról, zawieszeń kont, akcji na treściach i rozpatrzeń zgłoszeń.",
            })}
          />
          <div className="mt-4">
            {!isAdmin ? (
              <Callout tone="neutral">
                {pickLocale(locale, {
                  en: "Audit logs are restricted to administrators by database security policies.",
                  pl: "Logi audytu są dostępne wyłącznie dla administratorów zgodnie z politykami RLS bazy danych.",
                })}
              </Callout>
            ) : loadingAudit ? (
              <p className="text-md text-muted">
                {pickLocale(locale, { en: "Loading audit logs…", pl: "Ładowanie logów…" })}
              </p>
            ) : auditLogs.length === 0 ? (
              <p className="text-md text-muted">
                {pickLocale(locale, { en: "No audit events recorded yet.", pl: "Brak zapisanych zdarzeń audytu." })}
              </p>
            ) : (
              <div className="divide-y divide-line">
                {auditLogs.map((entry) => (
                  <div key={entry.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="neutral">{entry.action}</Badge>
                        <span className="text-sm font-medium text-ink">
                          {entry.target_type}
                          {entry.target_id ? ` · ${entry.target_id.slice(0, 8)}` : ""}
                        </span>
                      </div>
                      <span className="text-xs text-faint">{formatDateTime(entry.created_at, locale)}</span>
                    </div>
                    {entry.reason && <p className="mt-1 text-sm text-muted">{entry.reason}</p>}
                    <p className="mt-0.5 text-xs text-faint">
                      {pickLocale(locale, { en: "Actor:", pl: "Wykonawca:" })}{" "}
                      {entry.actor_id ? entry.actor_id.slice(0, 8) : "system"}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Panel>
      )}

      {tab === "ai" && (
        <div className="space-y-4" data-testid="admin-ai-tab">
          <Panel className="p-4">
            <PanelHeader
              className="px-0 pt-0"
              title={pickLocale(locale, { en: "AI Providers & Prompts", pl: "Dostawcy AI i Prompty" })}
              subtitle={pickLocale(locale, {
                en: "Full provider matrix (Gemini, Groq, OpenRouter, OpenAI, Anthropic, Mistral, Ollama, Chrome Built-in AI), prompt library, and diagnostics.",
                pl: "Pełna konfiguracja dostawców (Gemini, Groq, OpenRouter, OpenAI, Anthropic, Mistral, Ollama, Chrome AI), biblioteka promptów i diagnostyka.",
              })}
              action={
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    to="/library"
                    className="focusring inline-flex min-h-[36px] items-center rounded-full border border-line bg-raised px-3 text-xs font-medium text-ink"
                  >
                    {pickLocale(locale, { en: "Prompt library", pl: "Biblioteka promptów" })}
                  </Link>
                  <Link
                    to="/facegpt"
                    className="focusring inline-flex min-h-[36px] items-center rounded-full border border-line bg-raised px-3 text-xs font-medium text-ink"
                  >
                    {pickLocale(locale, { en: "Open AI chat", pl: "Otwórz czat AI" })}
                  </Link>
                </div>
              }
            />
          </Panel>
          <AiSettings />
        </div>
      )}

      {/* Review Report Modal */}
      <Modal
        open={Boolean(activeReport)}
        onClose={() => !reportBusy && setActiveReport(null)}
        title={pickLocale(locale, { en: "Review moderation report", pl: "Rozpatrz zgłoszenie" })}
        description={
          activeReport
            ? `${activeReport.target_type} · ${activeReport.reason} (${activeReport.target_id.slice(0, 8)})`
            : undefined
        }
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            {activeReport && activeReport.target_type !== "user" && (
              <Button
                variant="danger"
                size="sm"
                disabled={reportBusy}
                onClick={() => void handleReportAction("hide_resolve")}
              >
                <EyeOff className="h-4 w-4" aria-hidden />
                {pickLocale(locale, { en: "Hide content & resolve", pl: "Ukryj treść i zamknij" })}
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              disabled={reportBusy}
              onClick={() => void handleReportAction("reviewing")}
            >
              {pickLocale(locale, { en: "Mark reviewing", pl: "Oznacz jako w trakcie" })}
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={reportBusy}
              onClick={() => void handleReportAction("resolved")}
            >
              {pickLocale(locale, { en: "Resolve", pl: "Rozwiąż" })}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={reportBusy}
              onClick={() => void handleReportAction("dismissed")}
            >
              {pickLocale(locale, { en: "Dismiss", pl: "Odrzuć" })}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3">
          {activeReport?.details && (
            <div className="rounded-xl border border-line bg-canvas/60 p-3 text-sm text-muted">
              {activeReport.details}
            </div>
          )}
          <Field
            label={pickLocale(locale, { en: "Resolution note", pl: "Notatka z rozpatrzenia" })}
            htmlFor="admin-report-note"
          >
            <Textarea
              id="admin-report-note"
              maxLength={1000}
              value={resolutionNote}
              onChange={(e) => setResolutionNote(e.target.value)}
              placeholder={pickLocale(locale, {
                en: "Explain why this report was resolved or dismissed…",
                pl: "Wyjaśnij powód decyzji moderacyjnej…",
              })}
            />
          </Field>
        </div>
      </Modal>

      {/* Change Role Modal (Admin only) */}
      <Modal
        open={Boolean(roleTarget)}
        onClose={() => !userBusy && setRoleTarget(null)}
        title={pickLocale(locale, { en: "Change user role", pl: "Zmień rolę użytkownika" })}
        description={roleTarget ? `@${roleTarget.username}` : undefined}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" disabled={userBusy} onClick={() => setRoleTarget(null)}>
              {pickLocale(locale, { en: "Cancel", pl: "Anuluj" })}
            </Button>
            <Button variant="primary" size="sm" disabled={userBusy} onClick={() => void handleSaveRole()}>
              {pickLocale(locale, { en: "Save role", pl: "Zapisz rolę" })}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label={pickLocale(locale, { en: "Role", pl: "Rola" })} htmlFor="admin-user-role">
            <Select id="admin-user-role" value={nextRole} onChange={(e) => setNextRole(e.target.value as AppRole)}>
              <option value="user">{pickLocale(locale, { en: "User", pl: "Użytkownik" })}</option>
              <option value="moderator">{pickLocale(locale, { en: "Moderator", pl: "Moderator" })}</option>
              <option value="admin">{pickLocale(locale, { en: "Admin", pl: "Administrator" })}</option>
            </Select>
          </Field>
          <Field
            label={pickLocale(locale, { en: "Reason (optional)", pl: "Powód (opcjonalnie)" })}
            htmlFor="admin-role-reason"
          >
            <Textarea
              id="admin-role-reason"
              maxLength={500}
              value={roleReason}
              onChange={(e) => setRoleReason(e.target.value)}
            />
          </Field>
        </div>
      </Modal>

      {/* Change Status Modal (Staff) */}
      <Modal
        open={Boolean(statusTarget)}
        onClose={() => !userBusy && setStatusTarget(null)}
        title={pickLocale(locale, { en: "Change account status", pl: "Zmień status konta" })}
        description={statusTarget ? `@${statusTarget.username}` : undefined}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" disabled={userBusy} onClick={() => setStatusTarget(null)}>
              {pickLocale(locale, { en: "Cancel", pl: "Anuluj" })}
            </Button>
            <Button variant="danger" size="sm" disabled={userBusy} onClick={() => void handleSaveStatus()}>
              {pickLocale(locale, { en: "Save status", pl: "Zapisz status" })}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label={pickLocale(locale, { en: "Status", pl: "Status" })} htmlFor="admin-user-status">
            <Select
              id="admin-user-status"
              value={nextStatus}
              onChange={(e) => setNextStatus(e.target.value as AccountStatus)}
            >
              <option value="active">{pickLocale(locale, { en: "Active", pl: "Aktywne" })}</option>
              <option value="suspended">{pickLocale(locale, { en: "Suspended", pl: "Zawieszone" })}</option>
              <option value="banned">{pickLocale(locale, { en: "Banned", pl: "Zablokowane" })}</option>
            </Select>
          </Field>
          {nextStatus === "suspended" && (
            <Field
              label={pickLocale(locale, { en: "Suspended until", pl: "Zawieszone do" })}
              htmlFor="admin-suspended-until"
            >
              <Input
                id="admin-suspended-until"
                type="datetime-local"
                value={suspendedUntilInput}
                onChange={(e) => setSuspendedUntilInput(e.target.value)}
              />
            </Field>
          )}
          <Field
            label={pickLocale(locale, { en: "Reason (required)", pl: "Powód (wymagany)" })}
            htmlFor="admin-status-reason"
          >
            <Textarea
              id="admin-status-reason"
              maxLength={500}
              value={statusReason}
              onChange={(e) => setStatusReason(e.target.value)}
              placeholder={pickLocale(locale, {
                en: "Explain why this account status is changing…",
                pl: "Wyjaśnij powód zmiany statusu konta…",
              })}
            />
          </Field>
        </div>
      </Modal>
    </Page>
  );
}
