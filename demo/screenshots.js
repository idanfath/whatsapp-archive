// Retake the README screenshots. Start demo/serve.py first, then: node demo/screenshots.js
const fs = require("fs");
const path = require("path");
const { chromium } = require("@playwright/test");

const open = (page, name) => page.locator(".chat-row", { hasText: name }).first().click();
const shots = {
  async chat(page) {
    await open(page, "Bromo sunrise");
  },
  async search(page) {
    await open(page, "Maya");
    await page.keyboard.press("/");
    await page.keyboard.type("bromo");
    await page.locator(".result-row").first().waitFor();
  },
  async info(page) {
    await open(page, "Bromo sunrise");
    await page.locator(".chat-title").click();
    await page.locator("#side-panel .identity").waitFor();
  },
  async recovered(page) {
    await page.getByRole("button", { name: "Settings" }).click();
    await page.evaluate(async () => {
      const { messages } = await (await fetch("/p/personal/api/search?q=confession")).json();
      location.hash = `#${messages[0].chat}/${messages[0].id}`;
    });
    await page.getByText("Deleted later").waitFor();
  },
};

/** Put screenshots side by side with rounded corners and a hairline border, as WebP. */
function frame({ images, radius, gap }) {
  const load = (data) => new Promise((resolve) => { const image = new Image(); image.onload = () => resolve(image); image.src = `data:image/png;base64,${data}`; });
  return Promise.all(images.map(load)).then((loaded) => {
    const canvas = document.createElement("canvas");
    canvas.width = loaded.reduce((sum, image) => sum + image.width, gap * (loaded.length - 1));
    canvas.height = loaded[0].height;
    const context = canvas.getContext("2d");
    let x = 0;
    for (const image of loaded) {
      context.save();
      context.beginPath();
      context.roundRect(x + 1, 1, image.width - 2, image.height - 2, radius);
      context.clip();
      context.drawImage(image, x, 0);
      context.restore();
      context.strokeStyle = "rgba(128, 128, 128, .45)";
      context.lineWidth = 2;
      context.stroke();
      x += image.width + gap;
    }
    return canvas.toDataURL("image/webp", 0.9).split(",")[1];
  });
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL });
  const shoot = async (colorScheme, viewport, steps) => {
    const context = await browser.newContext({ baseURL: "http://127.0.0.1:8766", colorScheme, viewport, deviceScaleFactor: 2 });
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date("2026-12-13T20:00:00"));
    await page.goto("/?profile=personal");
    await page.locator(".chat-row").first().waitFor();
    await steps(page);
    await page.mouse.move(0, 0);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(2500); // the highlight on a message that was jumped to fades
    const image = (await page.screenshot()).toString("base64");
    await context.close();
    return image;
  };
  const canvas = await browser.newPage();
  const save = async (name, images, radius, gap = 0) =>
    fs.writeFileSync(path.join(__dirname, "../docs", `${name}.webp`), Buffer.from(await canvas.evaluate(frame, { images, radius, gap }), "base64"));
  const desktop = { width: 1280, height: 900 }, phone = { width: 390, height: 800 };
  for (const theme of ["light", "dark"]) {
    for (const [name, steps] of Object.entries(shots)) await save(`${name}-${theme}`, [await shoot(theme, desktop, steps)], 24);
    await save(`phone-${theme}`, [await shoot(theme, phone, async () => {}), await shoot(theme, phone, shots.chat)], 56, 80);
  }
  await browser.close();
})();
