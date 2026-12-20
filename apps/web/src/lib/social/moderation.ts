import type { SupabaseClient } from "@supabase/supabase-js";
import type { AccountStatus, AppRole } from "@/store/auth";
import type {
  AdminAuditLogRow,
  AdminDashboardStats,
  AdminUserListRow,
  ModerationContentAction,
  ModerationReportRow,
  ReportReason,
  ReportStatus,
  ReportTargetType,
} from "./types";

const REPORT_SELECT =
  "id,reporter_id,target_type,target_id,reason,details,status,resolved_by,resolution_note,created_at,resolved_at";

export async function fileModerationReport(
  client: SupabaseClient,
  input: {
    reporterId: string;
    targetType: ReportTargetType;
    targetId: string;
    reason: ReportReason;
    details?: string | null;
  },
): Promise<ModerationReportRow> {
  const details = input.details?.trim() || null;
  if (details && details.length > 1000) {
    throw new Error("Report details must be at most 1000 characters.");
  }

  const res = await client
    .from("moderation_reports")
    .insert({
      reporter_id: input.reporterId,
      target_type: input.targetType,
      target_id: input.targetId,
      reason: input.reason,
      details,
    })
    .select(REPORT_SELECT)
    .single();

  if (res.error) throw res.error;
  return res.data as ModerationReportRow;
}

export async function listModerationReports(
  client: SupabaseClient,
  options: { status?: ReportStatus; limit?: number } = {},
): Promise<ModerationReportRow[]> {
  const limit = Math.min(Math.max(Math.round(options.limit ?? 50), 1), 200);
  let query = client
    .from("moderation_reports")
    .select(REPORT_SELECT)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (options.status) query = query.eq("status", options.status);
  const res = await query;
  if (res.error) throw res.error;
  return (res.data ?? []) as ModerationReportRow[];
}

export async function adminSetUserRole(
  client: SupabaseClient,
  targetUserId: string,
  role: AppRole,
  reason?: string | null,
): Promise<void> {
  const res = await client.rpc("admin_set_user_role", {
    p_target_user: targetUserId,
    p_role: role,
    p_reason: reason?.trim() || null,
  });
  if (res.error) throw res.error;
}

export async function adminSetUserStatus(
  client: SupabaseClient,
  input: { targetUserId: string; status: AccountStatus; reason: string; suspendedUntil?: string | null },
): Promise<void> {
  const reason = input.reason.trim();
  if (!reason) {
    throw new Error("A reason is required to change account status.");
  }
  if (input.status === "suspended" && !input.suspendedUntil) {
    throw new Error("A suspension requires an end date in the future.");
  }

  const res = await client.rpc("admin_set_user_status", {
    p_target_user: input.targetUserId,
    p_status: input.status,
    p_reason: reason,
    p_suspended_until: input.status === "suspended" ? input.suspendedUntil : null,
  });
  if (res.error) throw res.error;
}

export async function adminModerateContent(
  client: SupabaseClient,
  input: {
    targetType: Exclude<ReportTargetType, "user">;
    targetId: string;
    action: ModerationContentAction;
    reason?: string | null;
  },
): Promise<void> {
  const res = await client.rpc("admin_moderate_content", {
    p_target_type: input.targetType,
    p_target_id: input.targetId,
    p_action: input.action,
    p_reason: input.reason?.trim() || null,
  });
  if (res.error) throw res.error;
}

export async function adminResolveReport(
  client: SupabaseClient,
  reportId: string,
  status: Exclude<ReportStatus, "open">,
  resolutionNote?: string | null,
): Promise<void> {
  const res = await client.rpc("admin_resolve_report", {
    p_report_id: reportId,
    p_status: status,
    p_resolution_note: resolutionNote?.trim() || null,
  });
  if (res.error) throw res.error;
}

export async function adminGetDashboardStats(client: SupabaseClient): Promise<AdminDashboardStats> {
  const res = await client.rpc("admin_get_dashboard_stats");
  if (res.error) throw res.error;
  return res.data as AdminDashboardStats;
}

export async function adminListUsers(
  client: SupabaseClient,
  options: { search?: string; role?: AppRole; status?: AccountStatus; limit?: number; offset?: number } = {},
): Promise<AdminUserListRow[]> {
  const res = await client.rpc("admin_list_users", {
    p_search: options.search?.trim() || null,
    p_role: options.role ?? null,
    p_status: options.status ?? null,
    p_limit: Math.min(Math.max(Math.round(options.limit ?? 50), 1), 200),
    p_offset: Math.max(Math.round(options.offset ?? 0), 0),
  });
  if (res.error) throw res.error;
  return (res.data ?? []) as AdminUserListRow[];
}

const AUDIT_LOG_SELECT = "id,actor_id,action,target_type,target_id,reason,metadata,created_at";

export async function listAdminAuditLogs(
  client: SupabaseClient,
  options: { limit?: number } = {},
): Promise<AdminAuditLogRow[]> {
  const limit = Math.min(Math.max(Math.round(options.limit ?? 50), 1), 200);
  const res = await client
    .from("admin_audit_logs")
    .select(AUDIT_LOG_SELECT)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (res.error) throw res.error;
  return (res.data ?? []) as AdminAuditLogRow[];
}
