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
  await page.locator("#sidebar-search").fill("fi");
  await expect(page.locator(".search-guidance")).toContainText("1 more character");
  await page.keyboard.press("Escape");
  await expect(page.locator("#sidebar-search")).toHaveValue("");

  const index = await (await request.get("/content/archive_index.json")).json();
  const groupChat = index.sources[0].chats.find((chat) => chat.kind === "group");
  const sidebar = page.locator("#sidebar-list");

  for (const tab of ["chats", "calls"]) {
    await page.locator(`[data-tab='${tab}']`).click();
    if (tab === "calls") await expect(page.locator("#main-title")).toHaveText("Calls");
    await sidebar.evaluate((element) => {
      element.replaceChildren(...Array.from({ length: 80 }, (_, rowIndex) => {
        const row = document.createElement("div");
        row.textContent = `Fixture row ${rowIndex}`;
        row.style.padding = "12px";
        return row;
      }));
    });
    await expectScrollable(sidebar);
  }

  await page.locator("[data-tab='chats']").click();
  await page.locator("#sidebar-list .chat-item").filter({ hasText: groupChat.name }).click();
  await expect(page.locator("#local-search-controls")).toBeVisible();
  await expect(page.locator("#message-viewport .message")).toHaveCount(300);
  await expectScrollable(page.locator("#message-viewport"));
});

test("global results connect to context-preserving local navigation", async ({ page, request }) => {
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
  const firstSource = index.sources[0];
  const secondSource = index.sources[1];
  const groupChat = firstSource.chats.find((chat) => chat.kind === "group");
  const directChat = firstSource.chats.find((chat) => chat.kind === "direct");

  // A delayed stale chat response must not replace a newer selection.
  await page.route("**/api/chat**", async (route) => {
    const jid = new URL(route.request().url()).searchParams.get("jid");
    if (jid === groupChat.jid) await new Promise((resolve) => setTimeout(resolve, 180));
    await route.continue();
  });
  await page.locator("#sidebar-list .chat-item").filter({ hasText: groupChat.name }).click();
  await page.waitForTimeout(20);
  await page.locator("#sidebar-list .chat-item").filter({ hasText: directChat.name }).click();
  await expect(page.locator("#main-title")).toHaveText(directChat.name);
  await expect(page.locator("#message-viewport .message")).toHaveCount(2);

  // Local search preserves the full chat and highlights its selected result.
  await page.locator("#local-search").fill("Incoming");
  await expect(page.locator("#message-viewport .message")).toHaveCount(2);
  await expect(page.locator("#message-viewport mark")).toHaveText("Incoming");
  await expect(page.locator("#local-search-count")).toHaveText("1 / 1");
  await expect(page.locator("#local-search-prev")).toBeDisabled();
  await expect(page.locator("#local-search-next")).toBeDisabled();
  await page.locator("#local-search-clear").click();
  await expect(page.locator("#message-viewport mark")).toHaveCount(0);

  // A superseded global response cannot replace results for the latest query.
  const delayedSearch = async (route) => {
    const query = new URL(route.request().url()).searchParams.get("q");
    if (query === "fixture message") await new Promise((resolve) => setTimeout(resolve, 180));
    await route.continue();
  };
  await page.route("**/api/search**", delayedSearch);
  const firstSearch = page.waitForRequest((requestEvent) => new URL(requestEvent.url()).searchParams.get("q") === "fixture message");
  await page.locator("#sidebar-search").fill("fixture message");
  await firstSearch;
  await page.locator("#sidebar-search").fill("Incoming");
  await expect(page.locator("#sidebar-list .search-result")).toHaveCount(1);
  await expect(page.locator("#sidebar-list .search-result")).toContainText("Incoming");
  await page.unroute("**/api/search**", delayedSearch);

  // Global search returns individual newest-first messages with safe highlights and pagination.
  await page.locator("#sidebar-search").fill("fixture message");
  const results = page.locator("#sidebar-list .search-result");
  await expect(results).toHaveCount(100);
  await expect(results.first()).toContainText("fixture message 324");
  await expect(results.first().locator("mark")).toHaveText("fixture message");
  await page.locator(".load-results").click();
  await expect(results).toHaveCount(200);

  // Clicking a global hit opens its exact message and seeds in-chat navigation.
  await results.first().click();
  await expect(page.locator("#main-title")).toHaveText(groupChat.name);
  await expect(page.locator("#local-search")).toHaveValue("fixture message");
  await expect(page.locator("#local-search-count")).toHaveText("325 / 325");
  await expect(page.locator("#message-viewport .message")).toHaveCount(300);
  await expect(page.locator("#message-viewport .search-current")).toContainText("fixture message 324");
  await expect(page.locator("#local-search-next")).toBeDisabled();
  await expect(page.locator("#local-search-prev")).toBeEnabled();
  await page.locator("#local-search-prev").click();
  await expect(page.locator("#local-search-count")).toHaveText("324 / 325");
  await expect(page.locator("#message-viewport .search-current")).toContainText("fixture message 323");
  const seededChatRequests = chatRequests;
  await page.locator("[data-tab='calls']").click();
  await expect(page.locator("#local-search-controls")).toBeHidden();
  await page.locator("[data-tab='chats']").click();
  await expect(page.locator("#local-search")).toHaveValue("fixture message");
  await expect(page.locator("#message-viewport .search-current")).toContainText("fixture message 323");
  expect(chatRequests).toBe(seededChatRequests);

  // An off-window result rerenders surrounding context, then clear keeps that position.
  await page.locator("#local-search").fill("fixture message 0");
  await expect(page.locator("#local-search-count")).toHaveText("1 / 1");
  await expect(page.locator("#message-viewport .message")).toHaveCount(300);
  await expect(page.locator("#message-viewport .search-current")).toContainText("fixture message 0");
  const selectedId = await page.locator("#message-viewport .search-current").getAttribute("data-message-id");
  await page.locator("#local-search-clear").click();
  await expect(page.locator(`[data-message-id='${selectedId}']`)).toBeInViewport();

  // Media and contact behavior remains intact in the context window.
  const image = page.locator("img[data-thumbnail]");
  await expect(image).toHaveCount(1);
  await image.scrollIntoViewIfNeeded();
  await expect.poll(() => imageRequests.length).toBeGreaterThanOrEqual(2);
  expect(imageRequests[0]).toMatch(/\/thumbnails\/photo\.png$/);
  expect(imageRequests.at(-1)).toMatch(/\/Media\/WhatsApp Images\/photo\.png$/);
  await expect(page.locator("video[poster]")).toHaveCount(1);
  await expect(page.locator(".contact-link")).toHaveCount(1);
  await expect(page.locator(".contact-unavailable")).toHaveCount(1);

  // Calls keeps an independent filter; source changes clear both search scopes.
  const loadedGroupRequests = chatRequests;
  await page.locator("[data-tab='calls']").click();
  await expect(page.locator("#local-search-controls")).toBeHidden();
  await page.locator("#sidebar-search").fill("123");
  await expect(page.locator("#sidebar-list .chat-item")).toHaveCount(1);
  await page.locator("[data-tab='chats']").click();
  await expect(page.locator("#sidebar-search")).toHaveValue("fixture message");
  await expect(page.locator("#local-search")).toHaveValue("");
  expect(chatRequests).toBe(loadedGroupRequests);

  await page.locator("[data-tab='calls']").click();
  await page.locator("#source-select").selectOption({ label: secondSource.name });
  await expect(page.locator("#main-meta")).toHaveText("2 records");
  await expect(page.locator("#sidebar-search")).toHaveValue("");
  await page.locator("[data-tab='chats']").click();
  await expect(page.locator("#main-title")).toHaveText("Choose a chat");
  await expect(page.locator("#sidebar-search")).toHaveValue("");

  expect(consoleErrors).toEqual([]);
});
