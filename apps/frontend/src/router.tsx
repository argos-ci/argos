import { useEffect } from "react";
import { CombinedGraphQLErrors } from "@apollo/client";
import { invariant } from "@argos/util/invariant";
import * as Sentry from "@sentry/react";
import {
  createBrowserRouter,
  Navigate,
  Outlet,
  useParams,
  useRouteError,
} from "react-router";

import { Layout } from "@/containers/Layout";
import {
  desktopRouteHandle,
  ResponsiveViewport,
  responsiveRouteHandle,
} from "@/containers/ResponsiveViewport";

import { AuthenticationError, logout } from "./containers/Auth";
import { ErrorPage } from "./pages/ErrorPage";
import { NotFound } from "./pages/NotFound";
import { RequireTeamSignIn } from "./pages/RequireTeamSignIn";
import { Loader } from "./ui/Loader";
import { TooltipProvider } from "./ui/Tooltip";
import {
  checkHasJustReloaded,
  checkIsReloadableError,
  getReloadURL,
} from "./util/reload";
import { getRequiredTeamSignIn } from "./util/team-auth-method";

function ViewportRoot() {
  return (
    <>
      <ResponsiveViewport />
      <Outlet />
    </>
  );
}

function Root() {
  return (
    // Base UI reads tooltip delays from a provider rather than from each
    // tooltip, and one shared provider is also what gives them their warm-up:
    // once any tooltip has opened, the next opens immediately.
    <TooltipProvider>
      <ResponsiveViewport />
      <Outlet />
    </TooltipProvider>
  );
}

function RootErrorBoundary() {
  const error = useRouteError();
  // An error that comes back right after a reload is reported instead.
  const shouldReload =
    checkIsReloadableError(error) &&
    !checkHasJustReloaded(new URL(window.location.href), Date.now());
  const requiredSignIn = getRequiredTeamSignIn(error);
  const isSignInRequired = requiredSignIn !== null;
  const isAuthError =
    error instanceof AuthenticationError ||
    (CombinedGraphQLErrors.is(error) &&
      error.errors.some(
        (error) => error.extensions?.code === "UNAUTHENTICATED",
      ));

  useEffect(() => {
    if (process.env.NODE_ENV === "development") {
      console.error(error);
    }

    if (isSignInRequired) {
      return;
    }

    if (shouldReload) {
      window.location.replace(getReloadURL(window.location.href, Date.now()));
      return;
    }

    // Ignore auth errors and logout.
    if (isAuthError) {
      logout();
      return;
    }

    Sentry.captureException(error, { level: "fatal" });
  }, [error, shouldReload, isSignInRequired, isAuthError]);

  if (shouldReload) {
    return null;
  }

  // We display nothing while we are logging out the user.
  if (isAuthError) {
    return null;
  }

  if (requiredSignIn) {
    return (
      <RequireTeamSignIn
        authMethod={requiredSignIn.authMethod}
        teamSlug={requiredSignIn.teamSlug}
        redirect={window.location.pathname}
      />
    );
  }

  return <ErrorPage />;
}

function HydrateFallback() {
  return (
    <div className="text-primary flex h-full flex-1 items-center justify-center">
      <Loader className="size-16" />
    </div>
  );
}

function RedirectToTeamInvite() {
  const params = useParams<{ inviteSecret: string }>();
  const secret = params.inviteSecret;
  invariant(secret, "no invite secret");
  return <Navigate to={`/teams/invite/${secret}`} replace={true} />;
}

export const router: ReturnType<typeof createBrowserRouter> =
  createBrowserRouter([
    {
      // Outside `Root`, which mounts the viewport switch for the rest of the
      // app: these pages need one of their own.
      element: <ViewportRoot />,
      handle: responsiveRouteHandle,
      children: [
        {
          ErrorBoundary: RootErrorBoundary,
          path: `/auth/:provider/callback`,
          HydrateFallback,
          lazy: () => import("./pages/AuthCallback"),
        },
        {
          ErrorBoundary: RootErrorBoundary,
          path: `/auth/cli`,
          HydrateFallback,
          lazy: () => import("./pages/AuthCLI"),
        },
        {
          ErrorBoundary: RootErrorBoundary,
          path: `/auth/cli/success`,
          HydrateFallback,
          lazy: () => import("./pages/AuthCLISuccess"),
        },
        {
          ErrorBoundary: RootErrorBoundary,
          path: `/oauth/authorize`,
          HydrateFallback,
          lazy: () => import("./pages/OAuthAuthorize"),
        },
      ],
    },
    {
      path: "/",
      element: <Root />,
      ErrorBoundary: RootErrorBoundary,
      children: [
        {
          path: "/:accountSlug/:projectName/builds/:buildNumber",
          HydrateFallback,
          handle: responsiveRouteHandle,
          lazy: () => import("./pages/Build"),
        },
        {
          path: "/:accountSlug/:projectName/builds/:buildNumber/:diffId",
          HydrateFallback,
          handle: responsiveRouteHandle,
          lazy: () => import("./pages/Build"),
        },
        {
          // Outside the app layout, and deliberately short: this URL is pasted
          // into pull requests and chat messages, and read by people who have
          // never signed in.
          path: "/m/:shareToken",
          HydrateFallback,
          handle: responsiveRouteHandle,
          lazy: () => import("./pages/MediaShare"),
        },
        {
          path: "/verify",
          HydrateFallback,
          handle: responsiveRouteHandle,
          lazy: () => import("./pages/VerifyEmail"),
        },
        {
          // Under `~/`, like the welcome page: it can never collide with an
          // account slug. Opened from an email by people with no account.
          path: "/~/automation-emails/:token",
          HydrateFallback,
          handle: responsiveRouteHandle,
          lazy: () => import("./pages/AutomationEmails"),
        },
        {
          path: "/account/delete",
          HydrateFallback,
          handle: responsiveRouteHandle,
          lazy: () => import("./pages/ConfirmAccountDeletion"),
        },
        {
          // Outside the app layout: the first screen after signup owns the whole
          // viewport, with no nav to click away into. Under `~/` so the path can
          // never collide with an account slug.
          path: "/~/welcome",
          HydrateFallback,
          handle: responsiveRouteHandle,
          lazy: () => import("./pages/Welcome"),
        },
        {
          path: "/",
          HydrateFallback,
          handle: responsiveRouteHandle,
          lazy: () => import("./pages/Home"),
        },
        {
          path: "/",
          // Every page of the app layout is laid out for phones.
          handle: responsiveRouteHandle,
          element: (
            <Layout>
              <Outlet />
            </Layout>
          ),
          children: [
            {
              path: "new",
              HydrateFallback,
              lazy: () => import("./pages/NewProject"),
            },
            {
              path: "login",
              HydrateFallback,
              lazy: () => import("./pages/Login"),
            },
            {
              path: "signup",
              HydrateFallback,
              lazy: () => import("./pages/Signup"),
            },
            {
              path: "invite/:inviteSecret",
              Component: RedirectToTeamInvite,
            },
            {
              path: "teams/invite/:inviteSecret",
              HydrateFallback,
              lazy: () => import("./pages/TeamsInvite"),
            },
            {
              path: "invites/:inviteSecret",
              HydrateFallback,
              lazy: () => import("./pages/Invite"),
            },
            {
              path: "teams/new",
              HydrateFallback,
              lazy: () => import("./pages/NewTeam"),
            },
            {
              path: "teams",
              HydrateFallback,
              lazy: () => import("./pages/Teams"),
            },
            {
              // Kept so bookmarks to the former staff directory keep working.
              path: "teams/all",
              element: <Navigate to="/staff/teams" replace={true} />,
            },
            {
              path: "staff",
              HydrateFallback,
              lazy: () => import("./pages/Staff"),
              children: [
                {
                  index: true,
                  element: <Navigate to="teams" replace={true} />,
                },
                {
                  path: "teams",
                  HydrateFallback,
                  lazy: () => import("./pages/Staff/Teams"),
                },
                {
                  path: "teams/:teamSlug",
                  HydrateFallback,
                  lazy: () => import("./pages/Staff/Team"),
                },
                {
                  path: "trials",
                  HydrateFallback,
                  lazy: () => import("./pages/Staff/Trials"),
                },
                {
                  path: "enterprise",
                  HydrateFallback,
                  lazy: () => import("./pages/Staff/Enterprise"),
                },
                {
                  path: "cancellations",
                  HydrateFallback,
                  lazy: () => import("./pages/Staff/Cancellations"),
                },
                {
                  path: "revenue",
                  HydrateFallback,
                  lazy: () => import("./pages/Staff/Revenue"),
                },
                {
                  path: "acquisition",
                  HydrateFallback,
                  lazy: () => import("./pages/Staff/Acquisition"),
                },
                {
                  path: "test-usage",
                  HydrateFallback,
                  lazy: () => import("./pages/Staff/TestUsage"),
                },
              ],
            },
            {
              path: ":accountSlug/:projectName",
              lazy: () => import("./pages/Project"),
              HydrateFallback,
              children: [
                {
                  index: true,
                  HydrateFallback,
                  lazy: () => import("./pages/Project/Builds"),
                },
                {
                  path: "reference",
                  HydrateFallback,
                  lazy: () => import("./pages/Project/Reference"),
                },
                {
                  path: "builds",
                  element: <Navigate to=".." replace={true} />,
                },
                {
                  path: "ignored",
                  HydrateFallback,
                  lazy: () => import("./pages/Project/IgnoredChanges"),
                },
                {
                  path: "test-insights",
                  HydrateFallback,
                  lazy: () => import("./pages/Project/TestInsights"),
                },
                {
                  path: "test-insights/:testCaseId",
                  HydrateFallback,
                  lazy: () => import("./pages/Project/TestCase"),
                },
                {
                  path: "deployments",
                  HydrateFallback,
                  lazy: () => import("./pages/Project/Deployments"),
                },
                {
                  id: "test",
                  path: "tests/:testId",
                  // Not laid out for phones yet: it shares the build page's
                  // diff viewer, and keeps the desktop width like it.
                  handle: desktopRouteHandle,
                  HydrateFallback,
                  lazy: () => import("./pages/Test"),
                },
                {
                  path: "tests",
                  HydrateFallback,
                  lazy: () => import("./pages/Project/Tests"),
                },
                {
                  path: "settings/*",
                  HydrateFallback,
                  lazy: () => import("./pages/Project/Settings"),
                },
                {
                  path: "automations",
                  HydrateFallback,
                  children: [
                    {
                      index: true,
                      HydrateFallback,
                      lazy: () => import("./pages/Automation"),
                    },
                    {
                      path: "new",
                      HydrateFallback,
                      lazy: () => import("./pages/Automation/NewAutomation"),
                    },
                    {
                      path: ":automationId",
                      HydrateFallback,
                      lazy: () => import("./pages/Automation/EditAutomation"),
                    },
                  ],
                },
              ],
            },
            {
              id: "account",
              path: ":accountSlug",
              HydrateFallback,
              lazy: () => import("./pages/Account"),
              children: [
                {
                  index: true,
                  HydrateFallback,
                  lazy: () => import("./pages/Account/Projects"),
                },
                {
                  path: "new",
                  HydrateFallback,
                  lazy: () => import("./pages/Account/NewProject"),
                },
                {
                  path: "~/analytics",
                  HydrateFallback,
                  lazy: () => import("./pages/Account/Analytics"),
                },
                {
                  path: "~/tests",
                  HydrateFallback,
                  lazy: () => import("./pages/Account/Tests"),
                },
                {
                  path: "settings/*",
                  HydrateFallback,
                  lazy: () => import("./pages/Account/Settings"),
                },
              ],
            },
            {
              path: "*",
              HydrateFallback,
              element: <NotFound />,
            },
          ],
        },
      ],
    },
  ]);
