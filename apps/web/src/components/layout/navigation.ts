/** Navigation model. Single source of truth for the sidebar, command palette and mobile nav. */
export interface NavItem {
  href: string;
  label: string;
  icon: string;
  description: string;
  badge?: string;
}

export const WORKSPACE_NAV: NavItem[] = [
  { href: "/", label: "Dashboard", icon: "LayoutDashboard", description: "Library overview and recent activity" },
  { href: "/history", label: "History", icon: "History", description: "Every stored analysis snapshot" },
  { href: "/compare", label: "Compare", icon: "GitCompareArrows", description: "Side-by-side analysis comparison" },
  { href: "/facegpt", label: "FaceGPT", icon: "MessageSquare", description: "Context-aware assistant" },
];

export const analysisNav = (id: string): NavItem[] => [
  {
    href: `/analysis/${id}`,
    label: "Results",
    icon: "Gauge",
    description: "Scores, face overlay and every measurement",
  },
  {
    href: `/analysis/${id}/editor`,
    label: "Landmarks",
    icon: "Crosshair",
    description: "Detect, place and correct landmarks",
  },
  {
    href: `/analysis/${id}/features`,
    label: "Features",
    icon: "ScanFace",
    description: "Skin, features and soft tissue ratings",
  },
  {
    href: `/analysis/${id}/plan`,
    label: "Plan",
    icon: "ListChecks",
    description: "What is worth working on, and what it is worth",
  },
  { href: `/analysis/${id}/report`, label: "Report", icon: "FileText", description: "A printable report" },
];

export const analysisSecondaryNav = (id: string): NavItem[] => [
  {
    href: `/analysis/${id}/summary`,
    label: "Summary",
    icon: "LayoutList",
    description: "Coverage, snapshots and next steps",
  },
  {
    href: `/analysis/${id}/scoring`,
    label: "Scoring",
    icon: "SlidersHorizontal",
    description: "PSL model, regions and profiles",
  },
  {
    href: `/analysis/${id}/simulate`,
    label: "Simulate",
    icon: "FlaskConical",
    description: "Try values and watch the score respond",
  },
  {
    href: `/analysis/${id}/ai`,
    label: "AI assistant",
    icon: "Sparkles",
    description: "Optional interpretation and recommendations",
  },
];

export const isNavItemActive = (item: NavItem, pathname: string, siblings: readonly NavItem[] = []): boolean => {
  if (pathname === item.href) return true;
  if (item.href === "/") return false;
  const deeper = siblings.some(
    (other) =>
      other.href.length > item.href.length && (pathname === other.href || pathname.startsWith(`${other.href}/`)),
  );
  return pathname.startsWith(`${item.href}/`) && !deeper;
};

export const CONFIG_NAV: NavItem[] = [
  { href: "/profiles", label: "Scoring Profiles", icon: "SlidersVertical", description: "Weights, curves and scales" },
  {
    href: "/library",
    label: "Metric Library",
    icon: "Library",
    description: "Custom metrics, reference lines, prompts",
  },
  { href: "/rate", label: "Rate faces", icon: "UsersRound", description: "Pick the better face in pairs" },
  { href: "/account", label: "Account", icon: "UserRound", description: "Sign in to use the cloud" },
  { href: "/settings", label: "Settings", icon: "Settings", description: "AI providers, privacy and data" },
];

export const ALL_NAV = [...WORKSPACE_NAV, ...CONFIG_NAV];
