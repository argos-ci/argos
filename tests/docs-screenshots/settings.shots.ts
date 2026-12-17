import { expect, type Locator, type Page } from "@playwright/test";

import argosConfig from "../../apps/backend/src/config";
import { TeamScimToken } from "../../apps/backend/src/database/models";
import { hashToken } from "../../apps/backend/src/database/services/crypto";
import { resetDatabase } from "./database";
import {
  around,
  card,
  hideBehindDialog,
  isolate,
  replaceTexts,
  rest,
  test,
} from "./fixtures";
import { seedSettings, type SettingsSeed } from "./settings.seed";

const WINDOW = { width: 1280, height: 1000 };
const PROJECT_SETTINGS_URL = "/acme/storefront/settings";

let seed: SettingsSeed;

test.beforeAll(async () => {
  await resetDatabase();
  seed = await seedSettings();
});

/** Images of cards as they are when a page opens. */
for (const { file, path, cards } of [
  {
    file: "email management 2ddc061d8706486091f2cff3c1784d19.png",
    path: "/ada/settings",
    cards: ["Emails"],
  },
  {
    file: "configure summary checks db8f96ec82fc779a58d5e273c492cf02.png",
    path: `${PROJECT_SETTINGS_URL}/git`,
    cards: ["Summary checks"],
  },
  {
    file: "project-baseline-builds-settings.png",
    path: `${PROJECT_SETTINGS_URL}/baseline-builds`,
    cards: ["Default base branch", "Auto-approved branches"],
  },
  {
    file: "project-diff-sensitivity-settings.png",
    path: `${PROJECT_SETTINGS_URL}/diff-sensitivity`,
    cards: ["Diff sensitivity"],
  },
  {
    file: "domains-settings.png",
    path: `${PROJECT_SETTINGS_URL}/deployments`,
    cards: ["Domains"],
  },
  {
    file: "prod branch a2b2abdf5548dd86026f7fd3a8e8c0e1.png",
    path: `${PROJECT_SETTINGS_URL}/deployments`,
    cards: ["Production deployment branch"],
  },
  {
    file: "spend management section 9076213ed403afcd2136d0f06cc85c8b.jpg",
    path: "/acme/settings/billing",
    cards: ["Spend Management"],
  },
  {
    file: "github light settings f92cce07ed0ba7ddcd67bdaf4d189c51.jpg",
    path: "/acme/settings/integrations",
    cards: ["GitHub without content access"],
  },
  {
    file: "enable github sso 0543329dbe51da6773d39f061606e923.png",
    path: "/acme/settings/authentication",
    cards: ["GitHub Single Sign-On"],
  },
  {
    file: "github sso enabled 3b6b2bfec185891f6a3ca6909e1f721a.png",
    path: "/acme-labs/settings/authentication",
    cards: ["GitHub Single Sign-On"],
  },
  {
    file: "saml settings 4a875c027de3b7cc49da61c3b7cbfcbd.png",
    path: "/acme/settings/authentication",
    cards: ["SAML Single Sign-On"],
  },
  {
    file: "audit-log.png",
    path: "/acme/settings/audit-log",
    cards: ["Audit log"],
  },
]) {
  test(file, async ({ open, save }) => {
    const page = await open(seed.ada, WINDOW);
    await page.goto(path);
    await save(
      page,
      await around(
        page,
        cards.map((title) => card(page, title)),
      ),
    );
  });
}

/** Images of a whole settings page. */
for (const { file, path, heading, height } of [
  {
    file: "hobby-plan-card.png",
    path: "/ada/settings/billing",
    heading: "Plan",
    height: 720,
  },
  {
    file: "team-pro-trial-plan-card.png",
    path: "/acme-mobile/settings/billing",
    heading: "Plan",
    height: 720,
  },
  {
    file: "personal settings tokens d3d1a5de5368576c1caf5660d0041e07.png",
    path: "/ada/settings/api-keys",
    heading: "Personal API keys",
    height: 620,
  },
]) {
  test(file, async ({ open, save }) => {
    const page = await open(seed.ada, { width: 1280, height });
    await page.goto(path);
    await expect(
      page.getByRole("heading", { name: heading, exact: true }).first(),
    ).toBeVisible();
    await save(page);
  });
}

test.describe("new team", () => {
  // Ada already had a trial, so her next team goes through the checkout.
  for (const [file, member] of [
    ["create-team-checkout.png", "ada"],
    ["create-team-trial.png", "grace"],
  ] as const) {
    test(file, async ({ open, save }) => {
      const page = await open(seed[member], WINDOW);
      await page.goto("/teams/new");
      const name = page.getByLabel("Team Name");
      await name.fill("Acme");
      await save(
        page,
        await around(
          page,
          [
            page.getByRole("heading", { name: "Create a Team" }),
            name,
            page.getByRole("button", { name: "Continue" }),
          ],
          20,
        ),
      );
    });
  }
});

test("set email as primary 8aa94036efe6d5e3efd5a3c1b77f6504.png", async ({
  open,
  save,
}) => {
  const page = await open(seed.ada, WINDOW);
  await page.goto("/ada/settings");
  const emails = card(page, "Emails");
  await emails.locator("button:has(.lucide-ellipsis-vertical)").last().click();
  await page.mouse.move(1, 1);
  await save(page, await around(page, [emails, getMenu(page)]));
});

test("authentication 005df39b1abdc82a91a54c5c055a9dcd.png", async ({
  open,
  save,
}) => {
  const page = await open(seed.hedy, WINDOW);
  await page.goto("/hedy/settings/authentication");
  await save(page, await around(page, [card(page, "Authentication")]));
});

test("auto ignore fce4000798bcef00801460c36c56dbad.png", async ({
  open,
  save,
}) => {
  const page = await open(seed.ada, WINDOW);
  await page.goto(`${PROJECT_SETTINGS_URL}/flaky-detection`);
  const autoIgnore = card(page, "Automatically ignore flaky changes");
  await autoIgnore.getByRole("switch").first().setChecked(true);
  await rest(page);
  await save(page, await around(page, [autoIgnore]));
});

test("auth setting 35a93c077ad9f57c75638510db260243.png", async ({
  open,
  save,
}) => {
  const page = await open(seed.ada, WINDOW);
  await page.goto(`${PROJECT_SETTINGS_URL}/deployments`);
  const authentication = card(page, "Deployment authentication");
  await getSelect(authentication).click();
  await isolate(page, authentication);
  await save(page, await around(page, [authentication, getMenu(page)]));
});

test("transfer-project-select-team.png", async ({ open, save }) => {
  const page = await open(seed.ada, { width: 1280, height: 800 });
  await page.goto("/ada/portfolio/settings");
  await card(page, "Transfer Project")
    .getByRole("button", { name: /Transfer/ })
    .click();
  const dialog = page.getByRole("dialog");
  await getSelect(dialog).click();
  await page.mouse.move(1, 1);
  await hideBehindDialog(page);
  await save(page, await around(page, [dialog, getMenu(page)], 24));
});

test("gitlab configuration argos 6715b7d493508d93af13bd1d4cb58563.png", async ({
  open,
  save,
}) => {
  const page = await open(seed.ada, WINDOW);
  await page.goto("/acme/settings/integrations");
  const gitlab = card(page, "GitLab");
  const token = gitlab.getByRole("textbox").first();
  await token.fill("glpat-XXXX");
  await token.blur();
  await save(page, await around(page, [gitlab]));
});

test.describe("new project", () => {
  const getImport = (page: Page) =>
    page
      .getByText("Select a Git provider")
      .locator("xpath=ancestor::*[contains(@class,'border')][1]");

  test("new-project-page.png", async ({ open, save }) => {
    const page = await open(seed.ada, WINDOW);
    await page.goto("/acme/new");
    await save(
      page,
      await around(
        page,
        [
          page.getByRole("heading", { name: "Create a new Project" }),
          getImport(page),
          page.getByRole("button", { name: "Create project" }),
        ],
        20,
      ),
    );
  });

  test("argos create new project ab30905e08e499062fcc221cdb79f779.png", async ({
    open,
    save,
  }) => {
    const page = await open(seed.ada, WINDOW);
    await page.goto("/acme/new");
    const title = page.getByText("Import a Git repository", { exact: true });
    await save(page, await around(page, [title, getImport(page)], 20));
  });

  test("create project 97d56ce76dfd351b29e727076e01021c.jpg", async ({
    open,
    save,
  }) => {
    const page = await open(seed.ada, WINDOW);
    // An installation is read from GitHub, which knows none of the made-up team.
    await page.route("**/graphql", async (route) => {
      if (!route.request().postData()?.includes("ConnectRepository")) {
        await route.fallback();
        return;
      }
      const response = await route.fetch();
      const body = await response.json();
      for (const { data } of Array.isArray(body) ? body : [body]) {
        if (data?.account && "githubLightInstallation" in data.account) {
          data.account.githubLightInstallation = {
            __typename: "GithubInstallation",
            id: "1",
            ghInstallation: {
              __typename: "GhApiInstallation",
              id: "1",
              account: {
                __typename: "GhApiInstallationAccount",
                id: "1",
                login: "acme",
                name: "acme",
              },
            },
          };
        }
      }
      await route.fulfill({ response, json: body });
    });
    await page.goto("/acme/new");
    await expect(page.getByText("no content-access")).toBeVisible();
    const title = page.getByText("Import a Git repository", { exact: true });
    await save(page, await around(page, [title, getImport(page)], 20));
  });
});

test.describe("SCIM provisioning", () => {
  const SHOWN_TOKEN = "argos_scim_r8k2m4x7p1q9w3e6t5y0u2i8o4a6s1d3f7g9h";

  const openProvisioning = async (page: Page) => {
    await page.goto("/acme/settings/authentication");
    const provisioning = card(page, "SCIM Provisioning");
    await expect(provisioning).toBeVisible();
    await replaceTexts(page, {
      [argosConfig.get("api.baseUrl")]: "https://api.argos-ci.com",
      [argosConfig.get("server.url")]: "https://app.argos-ci.com",
    });
    return provisioning;
  };
  const seedToken = () =>
    TeamScimToken.query()
      .insert({
        teamId: seed.acme.team.id,
        tokenHash: hashToken(TeamScimToken.generateToken()),
        lastUsedAt: null,
      })
      .onConflict("teamId")
      .ignore();

  test.beforeEach(async () => {
    await TeamScimToken.query().delete();
  });

  test("scim-provisioning-card.png", async ({ open, save }) => {
    const page = await open(seed.ada, WINDOW);
    await save(page, await around(page, [await openProvisioning(page)]));
  });

  test("scim-provisioning-token.png", async ({ open, save }) => {
    await seedToken();
    const page = await open(seed.ada, WINDOW);
    await save(page, await around(page, [await openProvisioning(page)]));
  });

  test("scim-token-generated.png", async ({ open, save }) => {
    const page = await open(seed.ada, WINDOW);
    await openProvisioning(page);
    await page.getByRole("button", { name: "Generate token" }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Generate token" })
      .click();
    const dialog = page.getByRole("dialog", { name: "SCIM Token Generated" });
    const token = await dialog.locator("code").innerText();
    await replaceTexts(page, { [token]: SHOWN_TOKEN });
    await hideBehindDialog(page);
    await rest(page);
    await save(page, await around(page, [dialog], 24));
  });

  for (const [file, action] of [
    ["scim-regenerate-token.png", "Regenerate"],
    ["scim-revoke-token.png", "Revoke"],
  ] as const) {
    test(file, async ({ open, save }) => {
      await seedToken();
      const page = await open(seed.ada, WINDOW);
      await openProvisioning(page);
      await page.getByRole("button", { name: action, exact: true }).click();
      await hideBehindDialog(page);
      await save(page, await around(page, [page.getByRole("alertdialog")], 24));
    });
  }
});

test("saml login 9c431d652c0bef06bc59ca1366e15142.png", async ({
  open,
  save,
}) => {
  const page = await open(null, { width: 1280, height: 800 });
  await page.goto("/login");
  await page
    .getByRole("button", { name: /SAML/ })
    .or(page.getByRole("link", { name: /SAML/ }))
    .click();
  await save(page, { x: 390, y: 95, width: 500, height: 420 });
});

function getMenu(page: Page): Locator {
  return page.getByRole("listbox").or(page.getByRole("menu")).last();
}

function getSelect(container: Locator): Locator {
  return container
    .getByRole("combobox")
    .or(container.locator("button[aria-haspopup=listbox]"))
    .first();
}
