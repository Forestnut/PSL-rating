/**
 * Every screen of the app. Pages load on demand, so the first visit downloads only the screen it opens.
 */
import { createBrowserRouter, Navigate, Outlet, useParams, type RouteObject } from "react-router";
import { AppProviders } from "@/components/layout/AppProviders";
import { AppShell } from "@/components/layout/AppShell";
import { cloudConfig } from "@/lib/supabase";
import { useAuthStore } from "@/store/auth";
import DashboardPage from "@/pages/Dashboard";
import WelcomePage from "@/pages/Welcome";
import RouteError from "@/pages/RouteError";
import NotFound from "@/pages/NotFound";

type PageModule = { default: React.ComponentType };
const page = (load: () => Promise<PageModule>): Pick<RouteObject, "lazy"> => ({
  lazy: async () => ({ Component: (await load()).default }),
});

const RootLayout = () => (
  <AppProviders>
    <Outlet />
  </AppProviders>
);

/** The harmony, angularity and dimorphism pages are tabs of the results screen now. */
const ToResults = ({ tab }: { tab: string }) => {
  const { id } = useParams();
  return <Navigate to={`/analysis/${id}?tab=${tab}`} replace />;
};

const WorkspaceLayout = () => (
  <AppShell>
    <Outlet />
  </AppShell>
);

/** `/` always opens the landing page for visitors who are not signed in; the app itself lives under `/app`. */
const HomeEntry = () => {
  const user = useAuthStore((s) => s.user);
  const initialized = useAuthStore((s) => s.initialized);
  // While a saved cloud session is being restored, do not flash the landing page at a signed-in person.
  if (cloudConfig.ok && !initialized) return null;
  if (!user) return <WelcomePage />;
  return (
    <AppShell>
      <DashboardPage />
    </AppShell>
  );
};

export const routes: RouteObject[] = [
  {
    element: <RootLayout />,
    children: [
      { index: true, element: <HomeEntry />, errorElement: <RouteError /> },
      { path: "welcome", ...page(() => import("@/pages/Welcome")), errorElement: <RouteError /> },
      { path: "share", ...page(() => import("@/pages/PublicShare")), errorElement: <RouteError /> },
      { path: "invite/:token", ...page(() => import("@/pages/Invite")), errorElement: <RouteError /> },
      { path: "preview/capture-16", ...page(() => import("@/pages/Capture16Preview")), errorElement: <RouteError /> },
      { path: "dev/capture-16", element: <Navigate to="/preview/capture-16" replace /> },
      {
        element: <WorkspaceLayout />,
        children: [
          {
            errorElement: <RouteError />,
            children: [
              { path: "app", ...page(() => import("@/pages/Dashboard")) },
              { path: "new", ...page(() => import("@/pages/NewAnalysis")) },
              { path: "library", ...page(() => import("@/pages/Library")) },
              { path: "history", ...page(() => import("@/pages/History")) },
              { path: "compare", ...page(() => import("@/pages/Compare")) },
              { path: "profiles", ...page(() => import("@/pages/Profiles")) },
              { path: "facegpt", ...page(() => import("@/pages/FaceGPT")) },
              { path: "ai", ...page(() => import("@/pages/FaceGPT")) },
              { path: "guides", ...page(() => import("@/pages/Guides")) },
              { path: "progress", ...page(() => import("@/pages/Progress")) },
              { path: "community", ...page(() => import("@/pages/Community")) },
              { path: "post/:postId", ...page(() => import("@/pages/PostDetail")) },
              { path: "forum/:threadId", ...page(() => import("@/pages/ForumThread")) },
              { path: "groups", ...page(() => import("@/pages/Groups")) },
              { path: "messages", ...page(() => import("@/pages/Messages")) },
              { path: "rate", ...page(() => import("@/pages/Rate")) },
              { path: "account", ...page(() => import("@/pages/Account")) },
              { path: "auth", ...page(() => import("@/pages/Account")) },
              { path: "admin", ...page(() => import("@/pages/Admin")) },
              { path: "settings", ...page(() => import("@/pages/Settings")) },
              { path: "privacy", ...page(() => import("@/pages/Privacy")) },
              { path: "terms", ...page(() => import("@/pages/Terms")) },
              {
                path: "analysis/:id",
                children: [
                  { index: true, ...page(() => import("@/pages/analysis/Results")) },
                  { path: "summary", ...page(() => import("@/pages/analysis/Overview")) },
                  { path: "editor", ...page(() => import("@/pages/analysis/Editor")) },
                  { path: "harmony", element: <ToResults tab="front" /> },
                  { path: "angularity", element: <ToResults tab="angularity" /> },
                  { path: "dimorphism", element: <ToResults tab="dimorphism" /> },
                  { path: "plan", ...page(() => import("@/pages/analysis/Plan")) },
                  { path: "simulate", ...page(() => import("@/pages/analysis/Simulate")) },
                  { path: "features", ...page(() => import("@/pages/analysis/Features")) },
                  { path: "scoring", ...page(() => import("@/pages/analysis/Scoring")) },
                  { path: "ai", ...page(() => import("@/pages/analysis/AI")) },
                  { path: "card", ...page(() => import("@/pages/analysis/ShareCard")) },
                  { path: "report", ...page(() => import("@/pages/analysis/Report")) },
                ],
              },
              { path: "preview/mesh-sandbox", ...page(() => import("@/pages/MeshSandboxPreview")) },
              { path: "dev/mesh-sandbox", element: <Navigate to="/preview/mesh-sandbox" replace /> },
            ],
          },
        ],
      },
      { path: "*", element: <NotFound /> },
    ],
  },
];

export const createRouter = () => createBrowserRouter(routes);
