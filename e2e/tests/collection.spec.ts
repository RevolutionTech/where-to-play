import { expect, test } from "@playwright/test";
import { signIn } from "../sign-in";

test("a signed-out user sees a collection and is asked to sign in for its games", async ({
  page,
}) => {
  await page.goto("/places/the-game-parlour");

  await expect(page.getByRole("heading", { name: "The Game Parlour", level: 1 })).toBeVisible();
  await expect(page.getByText("6 games", { exact: true })).toBeVisible();
  await expect(page.getByText("Last synced on 28 December 2026")).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in to see the games" })).toBeVisible();
  await expect(page.getByTestId("collection-game-13")).toHaveCount(0);
});

test("a signed-in user searches the games of a collection", async ({ page }) => {
  await signIn(page);
  await page.goto("/places/the-game-parlour");
  await expect(page.getByTestId("collection-game-230802")).toBeVisible();

  // An alternate name of Catan.
  await page.getByRole("searchbox", { name: "Search this collection" }).fill("settlers");

  await expect(page.getByText("1 result", { exact: true })).toBeVisible();
  await expect(page.getByTestId("collection-game-13")).toContainText("Catan (1995)");
  await expect(page.getByTestId("collection-game-230802")).toHaveCount(0);

  const formUrl = await page.getByRole("link", { name: "Tell us" }).getAttribute("href");
  expect(Object.fromEntries(new URL(formUrl ?? "").searchParams)).toEqual({
    usp: "pp_url",
    "entry.1368117812": "The Game Parlour",
    "entry.930792668": "E2E User",
    "entry.257574145": "e2e@example.com",
  });
});

test("the places page leads to the page of a collection", async ({ page }) => {
  await page.goto("/places");

  await page.getByTestId("collection-kublacon").getByRole("link", { name: "KublaCon" }).click();

  await expect(page).toHaveURL("/places/kublacon");
  await expect(page.getByRole("heading", { name: "KublaCon", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Visit website" })).toHaveAttribute(
    "href",
    "https://www.kublacon.com",
  );
});
