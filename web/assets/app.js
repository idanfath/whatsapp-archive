import { $, h, icon, api } from "./util.js";
import { store, fill, isMe, nameOf, phoneOf } from "./store.js";
import { Conversation } from "./conversation.js";
import { ListPanel, SidePanel } from "./panels.js";
import { openPopup, closePopup } from "./overlay.js";
import { personAvatar } from "./message.js";

const app = $("#app");
let list, side, conversation;

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem("theme", theme);
  drawRail();
}

function drawRail() {
  const item = (view, label, symbol) => h("button", { class: "rail-button", type: "button", title: label, ariaLabel: label,
    "aria-current": (["archived", "locked"].includes(list.view) ? "chats" : list.view) === view ? "page" : null,
    onclick: () => { list.show(view); app.dataset.pane = "list"; drawRail(); } }, icon(symbol), h("span", {}, label));
  const dark = document.documentElement.dataset.theme === "dark";
  $("#rail").replaceChildren(item("chats", "Chats", "chat"), item("calls", "Calls", "phone"), item("starred", "Starred", "star"),
    h("button", { class: "rail-button theme", type: "button", title: dark ? "Use light theme" : "Use dark theme", ariaLabel: dark ? "Use light theme" : "Use dark theme",
      onclick: () => setTheme(dark ? "light" : "dark") }, icon(dark ? "sun" : "moon"), h("span", {}, dark ? "Light" : "Dark")));
}

/** Addresses look like #12 (a chat) or #12/3456 (a message in it). */
function go(chat, message) {
  const hash = `#${chat}${message ? `/${message}` : ""}`;
  if (location.hash === hash) route();
  else location.hash = hash;
}

function route() {
  const [, chatId, messageId] = /^#(\d+)(?:\/(\d+))?$/.exec(location.hash) || [];
  const chat = store.byId.get(Number(chatId));
  if (!chat) {
    conversation.empty();
    list.setActive(null);
    if (side.open) side.close();
    app.dataset.pane = "list";
    return;
  }
  const changed = conversation.chat !== chat;
  if (changed && side.open) side.close();
  if (innerWidth <= 1100 && side.open) side.close();
  app.dataset.pane = "chat";
  list.setActive(chat.id);
  conversation.open(chat, messageId ? Number(messageId) : null);
}

function jump(id, chat) {
  if (chat) return go(chat.id, id);
  const other = store.chats.find((item) => id >= item.first && id <= item.final);
  if (other) go(other.id, id);
}

function showPerson(person) {
  const chat = store.chats.find((item) => item.kind === "direct" && item.person === person);
  const named = store.people[person]?.[0];
  openPopup(nameOf(isMe(person) ? null : person), [h("div", { class: "identity" }, personAvatar(person, "huge"), h("p", {}, named || isMe(person) ? phoneOf(person) : "Not in your contacts")),
    chat && !chat.locked ? h("button", { class: "button wide", type: "button", onclick: () => { closePopup(); go(chat.id); } }, "Open chat") : h("p", { class: "nothing" }, "No direct chat with this person in the backup.")]);
}

document.addEventListener("click", (event) => {
  const row = event.target.closest("[data-person]");
  if (row) return showPerson(Number(row.dataset.person));
  const anchor = event.target.closest('a[href^="#"]');
  // Clicking the same result twice should scroll to it again.
  if (anchor && anchor.hash === location.hash && !event.ctrlKey && !event.metaKey) { event.preventDefault(); route(); }
});

document.addEventListener("keydown", (event) => {
  if (!conversation || $("dialog[open]")) return;
  const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName);
  const key = event.key.toLowerCase();
  if ((key === "/" && !typing) || ((event.ctrlKey || event.metaKey) && key === "k")) {
    event.preventDefault();
    if (list.view !== "chats") { list.show("chats"); drawRail(); }
    app.dataset.pane = "list";
    list.input.focus();
    list.input.select();
  } else if ((event.ctrlKey || event.metaKey) && key === "f" && conversation.chat) {
    event.preventDefault();
    app.dataset.pane = "side";
    side.search(conversation.chat);
  } else if (event.key === "Escape") {
    if (document.activeElement === list.input && list.input.value) { list.input.value = ""; list.query = ""; list.draw(); }
    else if (side.open) side.close();
  }
});

async function start() {
  try {
    fill(await api("bootstrap"));
  } catch (error) {
    $("#chat-panel").replaceChildren(h("div", { class: "failure" }, h("p", {}, error.message), h("button", { class: "button", type: "button", onclick: () => location.reload() }, "Try again")));
    return;
  }
  list = new ListPanel($("#list-panel"));
  side = new SidePanel($("#side-panel"), { jump, onClose: () => { app.dataset.pane = conversation.chat ? "chat" : "list"; } });
  conversation = new Conversation($("#chat-panel"), {
    jump,
    onInfo: (chat) => { app.dataset.pane = "side"; side.info(chat); },
    onSearch: (chat) => { app.dataset.pane = "side"; side.search(chat); },
    onBack: () => { location.hash = ""; },
  });
  drawRail();
  addEventListener("hashchange", route);
  route();
}

start();
