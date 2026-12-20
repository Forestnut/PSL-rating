import type { AccountStatus, AppRole } from "@/store/auth";

export type SocialLocale = "en" | "pl";

export type PostKind = "post" | "reel";
export type MediaType = "image" | "video";

export interface PublicProfileSummary {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
}

export interface SocialPostRow {
  id: string;
  author_id: string;
  kind: PostKind;
  body: string;
  media_path: string | null;
  media_type: MediaType | null;
  hashtags: string[];
  like_count: number;
  comment_count: number;
  is_hidden: boolean;
  hidden_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface SocialCommentRow {
  id: string;
  post_id: string;
  author_id: string;
  parent_id: string | null;
  body: string;
  is_hidden: boolean;
  hidden_reason: string | null;
  created_at: string;
}

export type ForumCategory = "general" | "skincare" | "grooming" | "fitness" | "style" | "mindset" | "feedback";

export interface ForumThreadRow {
  id: string;
  author_id: string;
  title: string;
  body: string;
  category: ForumCategory;
  tags: string[];
  is_solved: boolean;
  solution_reply_id: string | null;
  is_locked: boolean;
  is_pinned: boolean;
  is_hidden: boolean;
  hidden_reason: string | null;
  reply_count: number;
  vote_score: number;
  created_at: string;
  updated_at: string;
}

export interface ForumReplyRow {
  id: string;
  thread_id: string;
  author_id: string;
  body: string;
  is_hidden: boolean;
  hidden_reason: string | null;
  vote_score: number;
  created_at: string;
}

export type ForumVoteTarget = "thread" | "reply";
export type ForumVoteValue = -1 | 1;

export type GuideCategory = "basics" | "skincare" | "grooming" | "fitness" | "style" | "mindset" | "photography";
export type GuideDifficulty = "beginner" | "intermediate" | "advanced";

export interface CuratedGuideRow {
  id: string;
  slug: string;
  title: string;
  summary: string;
  body: string;
  category: GuideCategory;
  difficulty: GuideDifficulty;
  read_minutes: number;
  locale: string;
  is_published: boolean;
  sort_order: number;
  created_at: string;
}

export type ProductCategory =
  "cleanser" | "moisturizer" | "sunscreen" | "treatment" | "grooming" | "haircare" | "dental" | "tools";

export interface CuratedProductRow {
  id: string;
  slug: string;
  name: string;
  brand: string | null;
  category: ProductCategory;
  description: string;
  what_to_look_for: string | null;
  info_url: string | null;
  is_published: boolean;
  sort_order: number;
  created_at: string;
}

export interface ProductReviewRow {
  id: string;
  product_id: string;
  author_id: string;
  rating: number;
  body: string;
  is_hidden: boolean;
  hidden_reason: string | null;
  created_at: string;
}

export type ReportTargetType = "post" | "comment" | "thread" | "reply" | "review" | "user";
export type ReportReason = "spam" | "harassment" | "nsfw" | "minor" | "non_consensual" | "misinformation" | "other";
export type ReportStatus = "open" | "reviewing" | "resolved" | "dismissed";

export interface ModerationReportRow {
  id: string;
  reporter_id: string;
  target_type: ReportTargetType;
  target_id: string;
  reason: ReportReason;
  details: string | null;
  status: ReportStatus;
  resolved_by: string | null;
  resolution_note: string | null;
  created_at: string;
  resolved_at: string | null;
}

export interface AdminDashboardStats {
  users_total: number;
  users_new_7d: number;
  moderators: number;
  admins: number;
  suspended: number;
  banned: number;
  reports_open: number;
  posts: number;
  comments: number;
  threads: number;
  replies: number;
  photos: number;
  rating_sets: number;
}

export interface AdminUserListRow {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  role: AppRole;
  status: AccountStatus;
  status_reason: string | null;
  suspended_until: string | null;
  email: string | null;
  created_at: string;
}

export interface AdminAuditLogRow {
  id: string;
  actor_id: string | null;
  action: string;
  target_type: string;
  target_id: string | null;
  reason: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export type ModerationContentAction = "hide" | "unhide" | "delete";

export interface InvitePreviewInvalid {
  valid: false;
}

export interface InvitePreviewValid {
  valid: true;
  set_id: string;
  set_name: string;
  owner_username: string;
  owner_display_name: string | null;
  owner_avatar_url: string | null;
  member_count: number;
  expires_at: string;
  uses_remaining: number;
  already_member: boolean;
}

export type InvitePreview = InvitePreviewValid | InvitePreviewInvalid;

export interface SocialErrorLike {
  code?: string;
  message?: string;
  details?: string;
  hint?: string;
  status?: number;
}
