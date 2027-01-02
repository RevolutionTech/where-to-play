import { expect, test } from "@playwright/test";

test("a user filters the places by country", async ({ page }) => {
  await page.goto("/places");
  await expect(page.getByTestId("collection-kublacon")).toBeVisible();

  await page.getByRole("combobox", { name: "Country" }).selectOption("Canada");

  await expect(page).toHaveURL("/places?country=Canada");
  await expect(page.getByTestId("collection-adventurers-guild")).toContainText(
    "Kitchener, ON, Canada",
  );
  await expect(page.getByTestId(/^collection-/)).toHaveCount(1);
});
