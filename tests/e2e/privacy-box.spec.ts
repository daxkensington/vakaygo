import { expect, test } from "@playwright/test";

// The privacy box is fixed to the bottom of the screen. On phones it used to sit on the last button of a page with
// nothing left to scroll, so "Create Account" could not be pressed until the visitor had answered the box.
test.use({ viewport: { width: 360, height: 640 } });

// The page behind the button in our emails has one button. It has to be in sight at once, not under the box.
for (const path of ["/auth/setup-link?token=a.1.b&next=%2Foperator", "/auth/continue?token=a.1.b", "/auth/signin?method=email"]) {
  test(`the only button of ${path.split("?")[0]} is in sight above the privacy box without scrolling`, async ({ page }) => {
    await page.goto(path);
    const box = page.locator("#cookie-preferences");
    await expect(box).toBeVisible();
    const button = page.getByRole("button", { name: /^(Continue to my setup|Continue to my account|Email me a sign-in link)$/ });
    await expect.poll(async () => (await button.boundingBox())!.y + (await button.boundingBox())!.height - (await box.boundingBox())!.y).toBeLessThanOrEqual(0);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });
}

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
