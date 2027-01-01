import { expect, test } from "@playwright/test";
import { signIn } from "../sign-in";

test("a signed-in user's favorite place is first after a reload", async ({ page }) => {
  const hosts = new Set<string>();
  page.on("request", (request) => hosts.add(new URL(request.url()).hostname));
  await signIn(page);
  await page.goto("/games/13");
  const places = page.getByRole("listitem");
  await expect(places.first()).toContainText("KublaCon");

  const saved = page.waitForResponse((response) => response.request().method() === "PUT");
  await page.getByRole("button", { name: "Add The Game Parlour to favorites" }).click();
  expect((await saved).status()).toBe(204);
  await page.reload();

  await expect(places.first()).toContainText("The Game Parlour");
  await expect(
    page.getByRole("button", { name: "Add The Game Parlour to favorites" }),
  ).toHaveAttribute("aria-pressed", "true");
  // No request may reach a real Supabase or Google.
  expect([...hosts]).toEqual(["localhost"]);
});

test("a signed-in user adds and removes a favorite on the places page", async ({ page }) => {
  await signIn(page);
  await page.goto("/places");
  const places = page.getByRole("listitem");
  const star = page.getByRole("button", { name: "Add The Game Parlour to favorites" });
  await expect(places.first()).toContainText("Adventurers Guild");

  const added = page.waitForResponse((response) => response.request().method() === "PUT");
  await star.click();
  expect((await added).status()).toBe(204);
  await page.reload();

  await expect(places.first()).toContainText("The Game Parlour");
  await expect(star).toHaveAttribute("aria-pressed", "true");

  const removed = page.waitForResponse((response) => response.request().method() === "DELETE");
  await star.click();
  expect((await removed).status()).toBe(204);
  await page.reload();

  await expect(places.first()).toContainText("Adventurers Guild");
  await expect(star).toHaveAttribute("aria-pressed", "false");
});
