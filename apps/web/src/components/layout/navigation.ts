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
    href: `/analysis/${id}/summary`,
    label: "Summary",
    icon: "LayoutList",
    description: "Coverage, snapshots and next steps",
  },
  {
    href: `/analysis/${id}/editor`,
    label: "Landmark Editor",
    icon: "Crosshair",
    description: "Detect, place and correct landmarks",
  },
  {
    href: `/analysis/${id}/harmony`,
    label: "Harmony",
    icon: "Ruler",
    description: "Front and side proportion metrics",
  },
  {
    href: `/analysis/${id}/angularity`,
    label: "Angularity",
    icon: "Triangle",
    description: "Bone structure and jaw geometry",
  },
  {
    href: `/analysis/${id}/dimorphism`,
    label: "Dimorphism",
    icon: "Scale",
    description: "Sex-typical shape descriptors",
  },
  {
    href: `/analysis/${id}/features`,
    label: "Features",
    icon: "ScanFace",
    description: "Skin, features and soft tissue ratings",
  },
  {
    href: `/analysis/${id}/scoring`,
    label: "Scoring",
    icon: "SlidersHorizontal",
    description: "PSL model, regions and profiles",
  },
  {
    href: `/analysis/${id}/ai`,
    label: "AI Analysis",
    icon: "Sparkles",
    description: "Interpretation and recommendations",
  },
];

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
