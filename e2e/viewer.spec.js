const { test, expect } = require("@playwright/test");

let errors;
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("dialog", (dialog) => { errors.push(`dialog: ${dialog.message()}`); dialog.dismiss(); });
  await page.goto("/");
  await page.locator(".chat-row").first().waitFor();
});
test.afterEach(() => expect(errors).toEqual([]));

const open = (page, name) => page.locator(".chat-row", { hasText: name }).first().click();

test("chats are newest first and locked chats are tucked away", async ({ page }) => {
  await expect(page.locator(".chat-row strong")).toHaveText(["Book club", "Alice", "+62833"]);
  await page.getByRole("button", { name: /Locked chats/ }).click();
  await expect(page.locator(".chat-row strong")).toHaveText(["Locked Friend"]);
});

test("scrolling up loads the whole chat and keeps the page small", async ({ page }) => {
  await open(page, "Book club");
  await expect(page.getByText("Chapter 499", { exact: true }).last()).toBeInViewport();
  const top = page.locator(".system", { hasText: "Alice added +62822" });
  await expect(async () => {
    await page.locator(".scroller").evaluate((element) => { element.scrollTop = 0; });
    await expect(top).toBeVisible({ timeout: 100 });
  }).toPass();
  expect(await page.locator(".row").count()).toBeLessThanOrEqual(400);
  // Message text is never treated as HTML.
  await expect(page.getByText("Look <img src=x onerror=alert(1)>")).toBeVisible();
  await page.getByRole("button", { name: "Go to the newest message" }).click();
  await expect(page.locator(".messages").getByText("Chapter 499", { exact: true })).toBeInViewport();
});

test("loading older messages does not move what you are reading", async ({ page }) => {
  await open(page, "Book club");
  await expect(page.locator(".messages").getByText("Chapter 499", { exact: true })).toBeVisible();
  const drift = await page.evaluate(async () => {
    const scroller = document.querySelector(".scroller");
    scroller.scrollTop = 600;
    const row = [...document.querySelectorAll(".row")].find((item) => item.getBoundingClientRect().top > 100);
    const before = row.getBoundingClientRect().top;
    const count = document.querySelectorAll(".row").length;
    while (document.querySelectorAll(".row").length === count) await new Promise((resolve) => setTimeout(resolve, 20));
    return Math.abs(row.getBoundingClientRect().top - before);
  });
  expect(drift).toBeLessThan(2);
});

test("global search jumps to the message", async ({ page }) => {
  await page.keyboard.press("/");
  await page.keyboard.type("chapter 120");
  await page.locator(".result-row", { hasText: "Chapter 120" }).click();
  await expect(page.locator(".messages").getByText("Chapter 120", { exact: true })).toBeInViewport();
});

test("search inside a chat, replies, polls and photos", async ({ page }) => {
  await open(page, "Book club");
  await page.getByRole("button", { name: "Search in this chat" }).click();
  await page.keyboard.type("nice one");
  await page.locator(".results .result-row").click();
  const reply = page.locator(".row", { hasText: "Nice one @Alice" });
  await expect(reply).toBeInViewport();
  await reply.locator(".quote").click();
  await expect(page.locator(".album")).toBeInViewport();
  await page.getByRole("button", { name: "View votes" }).click();
  await expect(page.locator("#popup")).toContainText("Cafe2 votes");
  await page.keyboard.press("Escape");
  await page.locator(".album .tile").first().click();
  await expect(page.locator("#lightbox img")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("button", { name: "Next" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(page.locator("#lightbox")).toBeHidden();
});

test("formatting, read ticks, calls, starred and group info", async ({ page }) => {
  await open(page, "Alice");
  await expect(page.locator(".bubble strong", { hasText: "bold" })).toBeVisible();
  await expect(page.locator(".ticks.read").last()).toBeVisible();
  await expect(page.locator(".bubble", { hasText: "Missed voice call" })).toBeVisible();
  await page.getByRole("button", { name: "Calls" }).click();
  await expect(page.locator(".call-row")).toHaveCount(3);
  await page.getByRole("button", { name: "Starred" }).click();
  await expect(page.locator(".result-row")).toHaveCount(1);
  await page.getByRole("button", { name: "Chats", exact: true }).click();
  await open(page, "Book club");
  await page.locator(".chat-title").click();
  await expect(page.locator("#side-panel")).toContainText("3 members");
  await expect(page.locator("#side-panel .badge")).toHaveText("Admin");
});

test("link previews only open web addresses", async ({ page }) => {
  await open(page, "Alice");
  await expect(page.locator(".link-card")).toHaveCount(1);
  await expect(page.locator(".link-card")).toHaveAttribute("href", "https://www.example.com/a");
  await expect(page.locator('a[href^="javascript:"]')).toHaveCount(0);
});

test("on a phone the list and chat are separate screens", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await open(page, "Alice");
  await expect(page.locator("#list-panel")).toBeHidden();
  await page.goBack();
  await expect(page.locator("#list-panel")).toBeVisible();
  await expect(page.locator("#chat-panel")).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test("theme choice is remembered", async ({ page }) => {
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Dark" }).click();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "System" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("switching accounts in settings changes the whole archive and is remembered", async ({ page }) => {
  await open(page, "Alice");
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.locator("#list-panel")).toContainText("Old phone");
  await expect(page.locator("#list-panel")).toContainText("3 no longer in newer backups");
  await page.getByRole("button", { name: /^second/ }).click();
  await expect(page.locator(".chat-row", { hasText: "62833" })).toBeVisible();
  await expect(page.locator(".chat-row", { hasText: "Book club" })).toHaveCount(0);
  await page.goto("/");
  await expect(page).toHaveURL(/profile=second/);
  await page.goto("/?profile=main");
  await expect(page.locator(".chat-row", { hasText: "Book club" })).toBeVisible();
});

test("a message deleted later is shown from the older backup", async ({ page }) => {
  await page.keyboard.press("/");
  await page.keyboard.type("wrong group");
  await page.locator(".result-row", { hasText: "Wrong group, sorry" }).click();
  await expect(page.locator(".bubble", { hasText: "Wrong group, sorry" })).toContainText("Deleted later");
});
