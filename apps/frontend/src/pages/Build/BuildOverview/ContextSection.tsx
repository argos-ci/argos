import { clsx } from "clsx";
import { useAtom } from "jotai";
import { MonitorSmartphoneIcon, SunMoonIcon } from "lucide-react";

import { useIsPhoneLayout } from "@/containers/Build/PhoneLayout";
import { atomWithViewerPreference } from "@/containers/Build/viewerPreference";
import { DocumentType, graphql } from "@/gql";
import { BuildType } from "@/gql/graphql";
import { Details, Summary } from "@/ui/Details";
import { Link } from "@/ui/Link";
import { Panel, PanelHeader, PanelTitle } from "@/ui/Panel";
import { StackedItems } from "@/ui/StackedItems";
import { Truncable } from "@/ui/Truncable";
import { capitalize } from "@/util/string";

import { BuildContextDetails } from "../BuildInfos";
import { getBuildURL, useBuildParams, type BuildParams } from "../BuildParams";
import { BranchLink } from "../GitLink";
import {
  AutomationLibraryIcon,
  getAutomationLibraryLabel,
} from "../metadata/automationLibrary/AutomationLibraryIcon";
import { BrowserIcon } from "../metadata/browser/BrowserIcon";
import { getBrowserLabel } from "../metadata/browser/browserLabels";
import {
  colorSchemeIcons,
  getViewportIconKind,
  isColorScheme,
  viewportIcons,
} from "../metadata/metadataIcons";
import { contextGridClassName, contextLabelClassName } from "./shared";

const _BuildFragment = graphql(`
  fragment ContextSection_Build on Build {
    ...BuildInfos_Build
    type
    storybook
    branch
    baseBranch
    baseBuild {
      id
      number
    }
    impactAnalysis {
      buildBrowsers
      buildViewports
      buildColorSchemes
      buildAutomationLibraries
    }
  }
`);

type Build = DocumentType<typeof _BuildFragment>;

// Applied to each icon when several are stacked: a rounded badge with a ring
// the color of the surface behind it, so overlapping icons stay legible.
const STACKED_ICON_CLASSNAME =
  "bg-app size-4 shrink-0 rounded-full ring-[0.5px] ring-(--background-color-app)";

/** Icon component for a color scheme name (`light` / `dark`). */
function getColorSchemeIcon(colorScheme: string) {
  return isColorScheme(colorScheme)
    ? colorSchemeIcons[colorScheme]
    : SunMoonIcon;
}

/** Pick the singular or plural label depending on how many items there are. */
function pluralize(count: number, singular: string, plural: string) {
  return count > 1 ? plural : singular;
}

/**
 * The icon(s) in front of a row's value. A single value shows its icon; several
 * values show their icons stacked and overlapping, like the filter chips.
 */
function RowIcon(props: {
  count: number;
  render: (iconClassName: string) => React.ReactNode;
}) {
  const { count, render } = props;
  if (count > 1) {
    return <StackedItems>{render(STACKED_ICON_CLASSNAME)}</StackedItems>;
  }
  return render("size-4 shrink-0");
}

/**
 * One row of the definition list. All rows share the parent grid (via
 * `display: contents`), so the icon and value columns line up across every
 * row — including the icon-less ones (viewport, branch, baseline).
 */
function DefinitionRow(props: {
  label: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  const isPhone = useIsPhoneLayout();
  return (
    <div className="contents">
      <span className={clsx(contextLabelClassName, isPhone && "self-start")}>
        {props.label}
      </span>
      <div className="flex min-w-0 items-center gap-1.5">
        {props.icon ? (
          <span className="flex items-center">{props.icon}</span>
        ) : null}
        {isPhone ? (
          // A phone has no tooltip to hold what an ellipsis cuts: a long
          // branch name goes to the next line instead.
          <div className="text-default min-w-0 font-medium wrap-anywhere">
            {props.children}
          </div>
        ) : (
          <Truncable className="text-default min-w-0 font-medium">
            {props.children}
          </Truncable>
        )}
      </div>
    </div>
  );
}

function CompareToField(props: {
  repoUrl: string | null;
  baseBranch?: string | null;
  baseBuild?: { number: number } | null;
  baseBuildUrl: string | null;
}) {
  const { repoUrl, baseBranch, baseBuild, baseBuildUrl } = props;

  if (!baseBranch && !baseBuild) {
    return <span className="text-low">No baseline yet</span>;
  }

  return (
    <>
      {baseBranch ? <BranchLink repoUrl={repoUrl} branch={baseBranch} /> : null}
      {baseBranch && baseBuild ? <span className="text-low"> · </span> : null}
      {baseBuild ? (
        baseBuildUrl ? (
          <Link href={baseBuildUrl}>#{baseBuild.number}</Link>
        ) : (
          <span className="text-low">#{baseBuild.number}</span>
        )
      ) : null}
    </>
  );
}

export const DETAILS_OPEN_KEY = "preferences.buildDetailsOpen";

const detailsOpenAtom = atomWithViewerPreference<boolean>(
  DETAILS_OPEN_KEY,
  false,
);

function MoreDetails(props: {
  build: Build;
  repoUrl: string | null;
  params: BuildParams;
}) {
  const [open, setOpen] = useAtom(detailsOpenAtom);
  return (
    <Details
      className="mt-3 px-4 text-xs"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <Summary>More details</Summary>
      {open ? (
        <div className="pt-1">
          <BuildContextDetails {...props} />
        </div>
      ) : null}
    </Details>
  );
}

/**
 * Card of the build's technical context: framework, browser, viewports, color
 * schemes, and the branches it ran on and compared against.
 */
export function ContextSection(props: {
  build: Build;
  repoUrl: string | null;
}) {
  const { build, repoUrl } = props;
  const { branch, baseBranch, baseBuild, impactAnalysis: analysis } = build;
  const params = useBuildParams();
  const isPhone = useIsPhoneLayout();
  const browsers = analysis?.buildBrowsers ?? [];
  const viewports = analysis?.buildViewports ?? [];
  const colorSchemes = analysis?.buildColorSchemes ?? [];
  const automationLibraries = analysis?.buildAutomationLibraries ?? [];
  const detectedFrameworks =
    automationLibraries.length > 0
      ? automationLibraries
      : build.storybook
        ? ["storybook"]
        : [];
  // Collapse package names that resolve to the same tool (e.g. `vitest` and
  // `@vitest/browser-playwright` both → "Vitest", or `playwright` and
  // `@playwright/test`), keeping the first name for each label so its icon and
  // label stay in sync.
  const seenFrameworkLabels = new Set<string>();
  const frameworks = detectedFrameworks.filter((name) => {
    const label = getAutomationLibraryLabel(name);
    if (seenFrameworkLabels.has(label)) {
      return false;
    }
    seenFrameworkLabels.add(label);
    return true;
  });
  const baseBuildUrl =
    params && baseBuild
      ? getBuildURL({ ...params, buildNumber: baseBuild.number, diffId: null })
      : null;
  // A single viewport shows its width-specific icon; several fall back to the
  // generic viewport icon rather than stacking device icons.
  const ViewportIcon =
    viewports.length === 1
      ? viewportIcons[getViewportIconKind(parseInt(viewports[0]!, 10) || 0)]
      : MonitorSmartphoneIcon;
  return (
    <Panel>
      <PanelHeader>
        <PanelTitle>Context</PanelTitle>
      </PanelHeader>
      <div className={clsx(contextGridClassName, "items-center px-4")}>
        {frameworks.length > 0 ? (
          <DefinitionRow
            label={pluralize(frameworks.length, "Framework", "Frameworks")}
            icon={
              <RowIcon
                count={frameworks.length}
                render={(className) =>
                  frameworks.map((name) => (
                    <AutomationLibraryIcon
                      key={name}
                      name={name}
                      className={clsx("text-low object-contain", className)}
                    />
                  ))
                }
              />
            }
          >
            {frameworks.map(getAutomationLibraryLabel).join(", ")}
          </DefinitionRow>
        ) : null}
        {browsers.length > 0 ? (
          <DefinitionRow
            label={pluralize(browsers.length, "Browser", "Browsers")}
            icon={
              <RowIcon
                count={browsers.length}
                render={(className) =>
                  browsers.map((name) => (
                    <BrowserIcon
                      key={name}
                      browser={{ name }}
                      className={clsx("object-contain", className)}
                    />
                  ))
                }
              />
            }
          >
            {browsers.map(getBrowserLabel).join(", ")}
          </DefinitionRow>
        ) : null}
        {viewports.length > 0 ? (
          <DefinitionRow
            label={pluralize(viewports.length, "Viewport", "Viewports")}
            icon={<ViewportIcon className="text-low size-4 shrink-0" />}
          >
            {viewports.join(", ")}
          </DefinitionRow>
        ) : null}
        {colorSchemes.length > 0 ? (
          <DefinitionRow
            label={pluralize(
              colorSchemes.length,
              "Color scheme",
              "Color schemes",
            )}
            icon={
              <RowIcon
                count={colorSchemes.length}
                render={(className) =>
                  colorSchemes.map((colorScheme) => {
                    const Icon = getColorSchemeIcon(colorScheme);
                    return (
                      <Icon
                        key={colorScheme}
                        className={clsx("text-low", className)}
                      />
                    );
                  })
                }
              />
            }
          >
            {colorSchemes.map(capitalize).join(", ")}
          </DefinitionRow>
        ) : null}
        {branch ? (
          <DefinitionRow label="Branch">
            <BranchLink repoUrl={repoUrl} branch={branch} />
          </DefinitionRow>
        ) : null}
        {build.type === BuildType.Orphan || baseBranch || baseBuild ? (
          <DefinitionRow label="Compared to">
            <CompareToField
              repoUrl={repoUrl}
              baseBranch={baseBranch}
              baseBuild={baseBuild}
              baseBuildUrl={baseBuildUrl}
            />
          </DefinitionRow>
        ) : null}
      </div>
      {/* A phone has the details in the review's own sheet. */}
      {params && !isPhone ? (
        <MoreDetails build={build} repoUrl={repoUrl} params={params} />
      ) : null}
    </Panel>
  );
}
