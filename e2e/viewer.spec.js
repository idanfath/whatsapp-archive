const { test, expect } = require("@playwright/test");

async function expectScrollable(locator) {
  const dimensions = await locator.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
    return {
      clientHeight: element.clientHeight,
      scrollHeight: element.scrollHeight,
      scrollTop: element.scrollTop,
    };
  });
  expect(dimensions.scrollHeight).toBeGreaterThan(dimensions.clientHeight);
  expect(dimensions.scrollTop).toBeGreaterThan(0);
}

test("chat, calls, and message panes scroll independently", async ({ page, request }) => {
  await page.goto("/", { waitUntil: "networkidle" });
  await page.keyboard.press("/");
  await expect(page.locator("#sidebar-search")).toBeFocused();
  await page.locator("#sidebar-search").fill("fixture");
  await page.keyboard.press("Escape");
  await expect(page.locator("#sidebar-search")).toHaveValue("");
  const index = await (await request.get("/content/archive_index.json")).json();
  const groupChat = index.sources[0].chats.find((chat) => chat.kind === "group");
  const sidebar = page.locator("#sidebar-list");

  for (const tab of ["chats", "calls"]) {
    await page.locator(`[data-tab='${tab}']`).click();
    if (tab === "calls") await expect(page.locator("#main-title")).toHaveText("Calls");
    await sidebar.evaluate((element) => {
      element.replaceChildren(...Array.from({ length: 80 }, (_, index) => {
        const row = document.createElement("div");
        row.textContent = `Fixture row ${index}`;
        row.style.padding = "12px";
        return row;
      }));
    });
    await expectScrollable(sidebar);
  }

  await page.locator("[data-tab='chats']").click();
  await page.locator("#sidebar-list .chat-item").filter({ hasText: groupChat.name }).click();
  await expect(page.locator("#message-viewport .message")).toHaveCount(300);
  await expectScrollable(page.locator("#message-viewport"));
});

test("viewer follow-up behavior stays bounded and reusable", async ({ page, request }) => {
  const consoleErrors = [];
  page.on("pageerror", (error) => consoleErrors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });

  let chatRequests = 0;
  page.on("request", (requestEvent) => {
    if (new URL(requestEvent.url()).pathname === "/api/chat") chatRequests += 1;
  });

  const imageRequests = [];
  page.on("request", (requestEvent) => {
    const pathname = decodeURIComponent(new URL(requestEvent.url()).pathname);
    if (pathname.endsWith("/photo.png")) imageRequests.push(pathname);
  });
  await page.goto("/", { waitUntil: "networkidle" });
  const index = await (await request.get("/content/archive_index.json")).json();
  expect(index.sources).toHaveLength(2);
  const firstSource = index.sources[0];
  const secondSource = index.sources[1];
  const groupIndex = firstSource.chats.findIndex((chat) => chat.kind === "group");
  const directIndex = firstSource.chats.findIndex((chat) => chat.kind === "direct");

  const chatItems = page.locator("#sidebar-list .chat-item");
  await expect(chatItems).toHaveCount(firstSource.chats.length);

  // A delayed stale group response must not replace the newer direct-chat view.
  const delayedJid = firstSource.chats[groupIndex].jid;
  await page.route("**/api/chat**", async (route) => {
    const jid = new URL(route.request().url()).searchParams.get("jid");
    if (jid === delayedJid) await new Promise((resolve) => setTimeout(resolve, 180));
    await route.continue();
  });
  await chatItems.nth(groupIndex).click();
  await page.waitForTimeout(20);
  await page.locator("#sidebar-list .chat-item").nth(directIndex).click();
  await expect(page.locator("#main-title")).toHaveText(firstSource.chats[directIndex].name);
  await expect(page.locator("#message-viewport .message")).toHaveCount(2);

  // Search is scoped to the selected chat.
  await page.locator("#sidebar-search").fill("Incoming");
  await expect(page.locator("#message-viewport .message")).toHaveCount(1);
  await page.locator("#sidebar-search").fill("");

  // Load the large generated fixture chat and record its single API request.
  await page.locator("#sidebar-list .chat-item").nth(groupIndex).click();
  await expect(page.locator("#message-viewport .message")).toHaveCount(300);
  const groupRequests = chatRequests;

  // Search must not replace the full-chat range before Calls -> Chats restore.
  await page.locator("#sidebar-search").fill("fixture message 320");
  await expect(page.locator("#message-viewport .message")).toHaveCount(1);
  await page.locator("[data-tab='calls']").click();
  await expect(page.locator("#main-title")).toHaveText("Calls");
  await page.locator("[data-tab='chats']").click();
  await expect(page.locator("#main-title")).toHaveText(firstSource.chats[groupIndex].name);
  await expect(page.locator("#sidebar-search")).toHaveValue("");
  await expect(page.locator("#message-viewport .message")).toHaveCount(300);
  expect(chatRequests).toBe(groupRequests);

  // Clicking the same loaded chat after search also restores the full range.
  await page.locator("#sidebar-search").fill("fixture message 320");
  await expect(page.locator("#message-viewport .message")).toHaveCount(1);
  await page.locator("#sidebar-list .chat-item").nth(groupIndex).click();
  await expect(page.locator("#sidebar-search")).toHaveValue("");
  await expect(page.locator("#message-viewport .message")).toHaveCount(300);
  expect(chatRequests).toBe(groupRequests);

  // Search, incremental prepend, and date-boundary behavior.
  await page.locator("#sidebar-search").fill("fixture message 320");
  await expect(page.locator("#message-viewport .message")).toHaveCount(1);
  await page.locator("#sidebar-search").fill("");
  const viewport = page.locator("#message-viewport");
  await viewport.evaluate((element) => {
    element.scrollTop = 0;
    element.dispatchEvent(new Event("scroll"));
  });
  await expect.poll(() => page.locator("#message-viewport .message").count()).toBeGreaterThan(300);
  const dateLabels = await page.locator("#message-viewport .date-divider").allTextContents();
  expect(dateLabels.every((date, index) => index === 0 || date !== dateLabels[index - 1])).toBeTruthy();

  // The valid image starts at its thumbnail, then promotes to full media.
  const image = page.locator("img[data-thumbnail]");
  await expect(image).toHaveCount(1);
  await image.scrollIntoViewIfNeeded();
  await expect.poll(() => imageRequests.length).toBeGreaterThanOrEqual(2);
  expect(imageRequests[0]).toMatch(/\/thumbnails\/photo\.png$/);
  expect(imageRequests.at(-1)).toMatch(/\/Media\/WhatsApp Images\/photo\.png$/);
  await expect(image).toHaveAttribute("src", /\/WhatsApp%20Images\/photo\.png$/);

  // Video posters are present in the rendered DOM.
  await expect(page.locator("video[poster]")).toHaveCount(1);

  // Mixed vCards render one working link and one unavailable card.
  await expect(page.locator(".contact-link")).toHaveCount(1);
  await expect(page.locator(".contact-unavailable")).toHaveCount(1);

  // Source switching reloads Calls and resets Chats selection correctly.
  await page.locator("[data-tab='calls']").click();
  await expect(page.locator("#main-meta")).toHaveText("1 records");
  await page.locator("#source-select").selectOption({ label: secondSource.name });
  await expect(page.locator("#main-meta")).toHaveText("2 records");
  await page.locator("[data-tab='chats']").click();
  await expect(page.locator("#main-title")).toHaveText("Choose a chat");

  expect(consoleErrors).toEqual([]);
});
