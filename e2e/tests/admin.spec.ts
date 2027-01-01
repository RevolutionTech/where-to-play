import { expect, test } from "@playwright/test";
import { signIn, signInAsAdmin } from "../sign-in";

const privateShelf = "collection-sample-private-shelf";

test("the admin sees the private collection with its badge", async ({ page }) => {
  await signInAsAdmin(page);

  await page.goto("/places");

  await expect(page.getByTestId(privateShelf)).toContainText("Sample Private Shelf");
  await expect(page.getByTestId(privateShelf)).toContainText("Private");
  await page.goto("/games/13");
  await expect(page.getByTestId(privateShelf)).toContainText("Private");
});

test("another signed-in user does not see the private collection", async ({ page }) => {
  await signIn(page);
  const me = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/me");

  await page.goto("/places");

  expect((await me).status()).toBe(200);
  await expect(page.getByTestId("collection-kublacon")).toBeVisible();
  await expect(page.getByTestId(privateShelf)).toHaveCount(0);
});
