import { expect } from "@playwright/test";

import { loggedTest } from "./logged-test";

loggedTest("tokens - create, rename and delete", async ({ page, auth }) => {
  // The section's former URL, still in sent emails.
  await page.goto(`/${auth.account.slug}/settings/tokens`);
  await expect(page).toHaveURL(`/${auth.account.slug}/settings/api-keys`);

  await page.getByRole("button", { name: "Create API key" }).click();
  const createDialog = page.getByRole("dialog", {
    name: "Create Personal API Key",
  });
  await createDialog.getByRole("textbox", { name: "Name" }).fill("CI token");
  await createDialog.getByRole("button", { name: "Create API key" }).click();

  const createdDialog = page.getByRole("dialog", {
    name: "Personal API Key Created",
  });
  await expect(createdDialog).toBeVisible();
  await createdDialog.getByRole("button", { name: "Close" }).click();
  await expect(createdDialog).toBeHidden();

  const row = page.getByRole("row").filter({ hasText: "CI token" });
  await expect(row).toBeVisible();

  await row.getByRole("button", { name: "CI token options" }).click();
  await page.getByRole("option", { name: "Rename" }).click();
  const editDialog = page.getByRole("dialog", {
    name: "Rename Personal API Key",
  });
  await editDialog.getByRole("textbox", { name: "Name" }).fill("Release token");
  await editDialog.getByRole("button", { name: "Save" }).click();
  await expect(editDialog).toBeHidden();

  const renamedRow = page.getByRole("row").filter({ hasText: "Release token" });
  await expect(renamedRow).toBeVisible();

  await renamedRow
    .getByRole("button", { name: "Release token options" })
    .click();
  await page.getByRole("option", { name: "Delete" }).click();
  const deleteDialog = page.getByRole("alertdialog", {
    name: "Delete Personal API Key",
  });
  await deleteDialog.getByRole("button", { name: "Delete" }).click();
  await expect(deleteDialog).toBeHidden();
  await expect(renamedRow).toBeHidden();
});
