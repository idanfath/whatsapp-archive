import { h, icon, fullDate, number, phoneNumber, plural, profile, openProfile } from "./util.js";
import { store } from "./store.js";
import { personAvatar } from "./message.js";
import { currentTheme, setTheme } from "./theme-choice.js";

const account = (name, phone) => h("span", {}, h("strong", {}, name), phone && h("small", {}, phoneNumber(phone)));

/** Account, theme and backup details, shown in the left panel. */
export function settingsView() {
  const others = profile.all.filter((item) => item.name !== profile.name);
  const theme = (value, label) => h("button", { class: "chip", type: "button", "aria-pressed": String(currentTheme() === value),
    onclick: (event) => {
      setTheme(value);
      for (const chip of event.currentTarget.parentNode.children) chip.setAttribute("aria-pressed", String(chip === event.currentTarget));
    } }, label);
  return [
    h("h2", {}, others.length ? "Accounts" : "Account"),
    h("div", { class: "person-row current", "aria-current": "true" }, personAvatar(store.me), account(profile.name, store.people[store.me]?.[1]), icon("check")),
    others.map((item) => h("button", { class: "person-row", type: "button", disabled: !item.ready, onclick: () => openProfile(item.name) },
      personAvatar(0), item.ready ? account(item.name, item.phone) : h("span", {}, h("strong", {}, item.name), h("small", { class: "wrap" }, item.problem)))),
    h("h2", {}, "Theme"),
    h("div", { class: "filters", role: "group", ariaLabel: "Theme" }, theme("", "System"), theme("light", "Light"), theme("dark", "Dark")),
    h("h2", {}, "Backups in this account"),
    store.backups.map((backup, index) => h("div", { class: "person-row" }, h("span", {}, h("strong", {}, backup.name),
      h("small", {}, `Up to ${fullDate(backup.latest)} · ${plural(backup.messages, "message")}`),
      index > 0 && h("small", {}, backup.supplied ? `${number(backup.supplied)} no longer in newer backups` : "Everything is also in newer backups")))),
    h("p", { class: "help" }, "To add a backup, put its WhatsApp folder in ", h("code", {}, `content/${profile.name}/<any name>/`),
      ". For another account, use a new folder instead of ", h("code", {}, profile.name), ". Then run ", h("code", {}, "uv run engine/importer.py"), " and reload this page."),
  ].flat();
}
