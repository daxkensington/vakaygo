import { expect, test } from "@playwright/test";

// The privacy box is fixed to the bottom of the screen. On phones it used to sit on the last button of a page with
// nothing left to scroll, so "Create Account" could not be pressed until the visitor had answered the box.
test.use({ viewport: { width: 360, height: 640 } });

for (const { path, button } of [
  { path: "/auth/signup?role=operator", button: "Create Account" },
  { path: "/auth/signin", button: "Email me a sign-in link" },
  { path: "/auth/setup-link?token=a.1.b&next=%2Foperator", button: "Continue to my setup" },
]) {
  test(`"${button}" can be pressed while the privacy box is open on a small phone`, async ({ page }) => {
    await page.goto(path);
    await expect(page.locator("#cookie-preferences")).toBeVisible();
    // A trial click checks that the button scrolls clear of the box and would receive the press, without pressing it.
    await page.getByRole("button", { name: button }).click({ trial: true, timeout: 8_000 });
  });
}
