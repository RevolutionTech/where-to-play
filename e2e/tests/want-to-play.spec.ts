import { expect, test } from "@playwright/test";
import { signIn } from "../sign-in";

test("a signed-in user links an account, sees the games that they want to play, and unlinks", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/places/the-game-parlour");
  await expect(page.getByTestId("collection-game-822")).toBeVisible();

  await page.getByRole("switch", { name: "Want to Play" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "BoardGameGeek username" }).fill("nobody-here");
  await dialog.getByRole("button", { name: "Link account" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "BoardGameGeek has no user with this username.",
  );

  await dialog.getByRole("textbox", { name: "BoardGameGeek username" }).fill("e2e-player");
  await dialog.getByRole("button", { name: "Link account" }).click();

  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL("/places/the-game-parlour?wantToPlay=true");
  await expect(page.getByText("2 results", { exact: true })).toBeVisible();
  await expect(page.getByTestId("collection-game-13")).toBeVisible();
  await expect(page.getByTestId("collection-game-230802")).toBeVisible();
  await expect(page.getByTestId("collection-game-822")).toHaveCount(0);

  await page.getByRole("button", { name: "Account" }).click();
  await page.getByRole("menuitem", { name: "BoardGameGeek account" }).click();
  await expect(dialog).toContainText("e2e-player");
  await expect(dialog).toContainText("3 games");
  await dialog.getByRole("button", { name: "Unlink" }).click();
  await expect(dialog.getByRole("textbox", { name: "BoardGameGeek username" })).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();

  await expect(dialog).toBeHidden();
  // The page must still take clicks after a dialog that the account menu opened.
  await page.getByRole("switch", { name: "Want to Play" }).click();
  await expect(page).toHaveURL("/places/the-game-parlour");
  await expect(page.getByTestId("collection-game-822")).toBeVisible();
});
