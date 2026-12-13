import { h, icon, api, listTime, clock, dayKey, dayLabel, duration, fileSize, fullDate, number, plural, webUrl, file } from "./util.js";
import { store, chatName, nameOf, phoneOf, iconFor, summary, isMe } from "./store.js";
import { avatar, personAvatar, ticks, tile } from "./message.js";
import { rich, snippet } from "./text.js";
import { personRow } from "./overlay.js";
import { settingsView } from "./settings.js";

const link = (chat, message) => `#${chat}${message ? `/${message}` : ""}`;

function preview(message, chat) {
  const author = chat.kind === "group" && message.kind !== "system" && !message.me ? `${nameOf(message.p)}: ` : "";
  const symbol = iconFor(message);
  return h("span", { class: "row-preview" }, ticks(message), author, symbol && icon(symbol), h("span", {}, summary(message)));
}

export function chatRow(chat, active) {
  return h("a", { class: `chat-row ${active ? "active" : ""}`, href: link(chat.id), data: { chat: chat.id }, "aria-current": active ? "true" : null }, avatar(chat),
    h("span", { class: "row-copy" }, h("span", { class: "row-top" }, h("strong", {}, chatName(chat)), h("time", {}, listTime(chat.last_ts))), preview(chat.last, chat)));
}

function resultRow(message, query, withChat = true) {
  const chat = store.byId.get(message.chat);
  if (!chat) return null;
  const author = message.me ? "You" : chat.kind === "group" ? nameOf(message.p) : "";
  const body = summary(message);
  // Matches inside poll options, file names or links are not part of the visible text.
  const matched = body.toLowerCase().includes(query.toLowerCase()) ? body : [body, ...(message.poll || []).map((o) => o.name), ...(message.media || []).map((m) => m.name || ""), message.link?.title || "", message.loc?.name || ""].join(" ");
  const symbol = iconFor(message);
  return h("a", { class: "result-row", href: link(chat.id, message.id) },
    h("span", { class: "row-top" }, h("strong", {}, withChat ? chatName(chat) : author || chatName(chat)), h("time", {}, listTime(message.t))),
    h("span", { class: "result-text" }, withChat && author ? `${author}: ` : "", symbol && icon(symbol), query ? snippet(matched, query) : body));
}

/** Append pages to `root` as its end scrolls into view. */
function endless(root, scroller, load) {
  const sentinel = h("div", { class: "edge" }, "Loading…");
  root.append(sentinel);
  let offset = 0;
  let busy = false;
  const observer = new IntersectionObserver(async ([entry]) => {
    if (!entry.isIntersecting || busy) return;
    busy = true;
    try {
      const { nodes, next } = await load(offset);
      sentinel.before(...nodes.filter(Boolean));
      offset = next;
      if (next == null) { observer.disconnect(); sentinel.remove(); }
      else { observer.unobserve(sentinel); observer.observe(sentinel); }
    } catch (error) {
      observer.disconnect();
      if (error.name !== "AbortError") sentinel.replaceChildren(error.message);
    } finally {
      busy = false;
    }
  }, { root: scroller, rootMargin: "400px" });
  observer.observe(sentinel);
  return () => observer.disconnect();
}

const nothing = (text) => h("p", { class: "nothing" }, text);

/** Left panel: chats, calls, starred messages and settings. */
export class ListPanel {
  constructor(root) {
    this.root = root;
    this.view = "chats";
    this.filter = "all";
    this.query = "";
    this.active = null;
    this.show("chats");
  }

  show(view) {
    this.view = view;
    this.query = "";
    this.cleanup();
    const titles = { chats: "Chats", calls: "Calls", starred: "Starred messages", archived: "Archived", locked: "Locked chats", settings: "Settings" };
    const nested = view === "archived" || view === "locked";
    this.list = h("div", { class: "list", id: "list" });
    this.input = h("input", { type: "search", placeholder: "Search chats and messages", ariaLabel: "Search chats and messages", autocomplete: "off",
      oninput: () => { this.query = this.input.value.trim(); clearTimeout(this.timer); this.timer = setTimeout(() => this.draw(), 150); } });
    this.filters = h("div", { class: "filters", role: "group", ariaLabel: "Filter chats" });
    this.root.setAttribute("aria-label", titles[view]);
    this.root.replaceChildren(...[
      h("header", { class: "bar" }, nested && h("button", { class: "icon-button", type: "button", ariaLabel: "Back to all chats", onclick: () => this.show("chats") }, icon("back")), h("h1", {}, titles[view])),
      view === "chats" && h("label", { class: "search-box" }, icon("search"), this.input),
      view === "chats" && this.filters, this.list].filter(Boolean));
    this.draw();
  }

  cleanup() {
    clearTimeout(this.timer);
    this.controller?.abort();
    this.stop?.();
    this.controller = new AbortController();
    this.stop = null;
  }

  setActive(id) {
    this.active = id;
    for (const row of this.list.querySelectorAll(".chat-row[data-chat]")) {
      const active = Number(row.dataset.chat) === id;
      row.classList.toggle("active", active);
      if (active) row.setAttribute("aria-current", "true");
      else row.removeAttribute("aria-current");
    }
  }

  draw() {
    this.cleanup();
    this.list.scrollTop = 0;
    this.list.replaceChildren();
    if (this.view === "calls") return this.drawCalls();
    if (this.view === "starred") return this.drawStarred(this.list);
    if (this.view === "settings") return this.list.append(...settingsView());
    if (this.query) return this.drawSearch();
    const inView = { archived: (c) => c.archived && !c.locked, locked: (c) => c.locked, chats: (c) => !c.archived && !c.locked }[this.view];
    let chats = store.chats.filter(inView);
    if (this.view === "chats") {
      const kinds = { all: () => true, people: (c) => c.kind === "direct", groups: (c) => c.kind === "group", favorites: (c) => c.favorite };
      const labels = { all: "All", people: "People", groups: "Groups", favorites: "Favourites" };
      this.filters.replaceChildren(...Object.keys(kinds).filter((key) => key !== "favorites" || chats.some(kinds.favorites)).map((key) =>
        h("button", { class: "chip", type: "button", "aria-pressed": String(key === this.filter), onclick: () => { this.filter = key; this.draw(); } }, labels[key])));
      if (this.filter === "all") {
        for (const [view, label, symbol] of [["locked", "Locked chats", "lock"], ["archived", "Archived", "archive"]]) {
          const count = store.chats.filter(view === "locked" ? (c) => c.locked : (c) => c.archived && !c.locked).length;
          if (count) this.list.append(h("button", { class: "folder-row", type: "button", onclick: () => this.show(view) }, icon(symbol), h("span", {}, label), h("small", {}, number(count))));
        }
      }
      chats = chats.filter(kinds[this.filter]);
    }
    this.list.append(...chats.map((chat) => chatRow(chat, chat.id === this.active)));
    if (!chats.length) this.list.append(nothing("No chats here."));
  }

  drawSearch() {
    const { query } = this;
    const needle = query.toLowerCase();
    const digits = query.replace(/\D/g, "");
    this.filters.replaceChildren();
    const chats = store.chats.filter((chat) => !chat.locked && (chatName(chat).toLowerCase().includes(needle) ||
      (digits.length >= 4 && chat.kind === "direct" && (store.people[chat.person]?.[1] || "").includes(digits.replace(/^0/, "")))));
    if (chats.length) this.list.append(h("h2", {}, "Chats"), ...chats.slice(0, 30).map((chat) => chatRow(chat, chat.id === this.active)));
    const heading = h("h2", {}, "Messages");
    const results = h("div", {});
    this.list.append(heading, results);
    const { signal } = this.controller;
    this.stop = endless(results, this.list, async (offset) => {
      const page = await api("search", { q: query, offset }, signal);
      if (!offset && !page.messages.length) {
        heading.hidden = chats.length > 0;
        return { nodes: chats.length ? [] : [nothing(`No chats or messages match “${query}”.`)], next: null };
      }
      return { nodes: page.messages.map((message) => resultRow(message, query)), next: page.next };
    });
  }

  drawStarred(root) {
    const { signal } = this.controller;
    this.stop = endless(root, this.list, async (offset) => {
      const page = await api("starred", { offset }, signal);
      return { nodes: !offset && !page.messages.length ? [nothing("No starred messages in this backup.")] : page.messages.map((message) => resultRow(message, "")), next: page.next };
    });
  }

  drawCalls() {
    const { signal } = this.controller;
    let day = null;
    this.stop = endless(this.list, this.list, async (offset) => {
      const page = await api("calls", { offset }, signal);
      const nodes = page.calls.flatMap((call) => {
        const heading = dayKey(call.t) !== day ? [h("h2", {}, dayLabel(call.t))] : [];
        day = dayKey(call.t);
        return [...heading, callRow(call)];
      });
      return { nodes: nodes.length ? nodes : [nothing("No calls in this backup.")], next: page.next };
    });
  }
}

function callRow(call) {
  const chat = store.byId.get(call.chat);
  const missed = call.result === "missed";
  const outcome = { missed: "Missed", declined: "Declined", unanswered: "No answer", answered: call.me ? "Outgoing" : "Incoming" }[call.result];
  const others = [...new Set(call.with || [])].filter((person) => !isMe(person));
  const title = chat ? chatName(chat) : others.length > 1 ? others.map(nameOf).join(", ") : nameOf(call.p);
  const locked = chat?.locked;
  const content = [chat ? avatar(chat) : personAvatar(call.p), h("span", { class: "row-copy" },
    h("strong", { class: missed ? "missed" : "" }, title), h("span", { class: "row-preview" }, icon(call.me ? "outgoing" : "incoming", missed ? "missed" : "ok"), h("span", {}, `${outcome}${call.dur ? ` · ${duration(call.dur)}` : ""}`))),
    h("span", { class: "call-side" }, h("time", {}, clock(call.t)), icon(call.video ? "video" : "phone"))];
  return chat && !locked ? h("a", { class: "chat-row call-row", href: link(chat.id) }, content) : h("div", { class: "chat-row call-row" }, content);
}

/** Right panel: chat info, shared media, and search inside a chat. */
export class SidePanel {
  constructor(root, { onClose, jump }) {
    Object.assign(this, { root, onClose, jump });
  }

  get open() { return !this.root.hidden; }

  close() {
    this.reset();
    this.root.hidden = true;
    this.root.replaceChildren();
    this.onClose();
  }

  reset() {
    this.stop?.();
    this.controller?.abort();
    this.controller = new AbortController();
    clearTimeout(this.timer);
  }

  frame(title, content, back) {
    this.reset();
    this.body = h("div", { class: "side-body" }, content);
    this.root.setAttribute("aria-label", title);
    this.root.replaceChildren(h("header", { class: "bar" }, h("button", { class: "icon-button", type: "button", ariaLabel: back ? "Back" : "Close", onclick: back || (() => this.close()) }, icon(back ? "back" : "close")), h("h1", {}, title)), this.body);
    this.root.hidden = false;
  }

  async info(chat) {
    this.frame(chat.kind === "group" ? "Group info" : chat.kind === "channel" ? "Channel info" : "Contact info", []);
    const { signal } = this.controller;
    let info;
    try { info = await api("info", { chat: chat.id }, signal); }
    catch (error) { if (error.name !== "AbortError") this.body.replaceChildren(nothing(error.message)); return; }
    const named = chat.kind === "direct" && store.people[chat.person]?.[0];
    const admins = info.members.filter(([, rank]) => rank > 0);
    const others = info.members.filter(([, rank]) => !rank).sort(([a], [b]) => sortable(a).localeCompare(sortable(b)));
    const common = info.common.map((id) => store.byId.get(id)).filter((c) => c && !c.locked);
    const row = (label, count, tab) => h("button", { class: "fact-row", type: "button", disabled: !count, onclick: () => this.shared(chat, tab) }, h("span", {}, label), h("small", {}, number(count)), icon("right"));
    this.body.replaceChildren(...[
      h("div", { class: "identity" }, avatar(chat, "huge"), h("h2", {}, chatName(chat)), h("p", {}, named ? phoneOf(chat.person) : chat.kind === "group" ? `Group · ${plural(info.members.length, "member")}` : "")),
      info.description && h("section", {}, h("h3", {}, "Description"), h("p", { class: "description" }, rich(info.description))),
      h("section", {}, row("Media", info.media, "media"), row("Documents", info.docs, "docs"), row("Links", info.links, "links")),
      h("section", { class: "facts" }, h("p", {}, plural(chat.count, "message")), info.created && h("p", {}, `Created ${fullDate(info.created)}`), h("p", {}, `${fullDate(info.first)} to ${fullDate(chat.last_ts)}`)),
      info.members.length > 0 && h("section", {}, h("h3", {}, plural(info.members.length, "member")), [...admins, ...others].map(([person, rank]) => personRow(person, rank ? h("span", { class: "badge" }, "Admin") : null))),
      common.length > 0 && h("section", {}, h("h3", {}, `${plural(common.length, "group")} in common`), common.map((group) => h("a", { class: "person-row", href: link(group.id) }, avatar(group), h("span", {}, h("strong", {}, chatName(group))))))].filter(Boolean));
  }

  shared(chat, tab) {
    const tabs = { media: "Media", docs: "Documents", links: "Links" };
    const content = h("div", { class: `shared ${tab}` });
    this.frame(chatName(chat), [h("div", { class: "filters" }, Object.entries(tabs).map(([key, label]) => h("button", { class: "chip", type: "button", "aria-pressed": String(key === tab), onclick: () => this.shared(chat, key) }, label))), content], () => this.info(chat));
    const { signal } = this.controller;
    const loaded = [];
    let month = null;
    this.stop = endless(content, this.body, async (offset) => {
      const page = await api("media", { chat: chat.id, tab, offset }, signal);
      const entries = page.items || page.messages;
      if (!entries.length) return { nodes: offset ? [] : [nothing("Nothing here.")], next: null };
      const nodes = entries.flatMap((entry) => {
        const label = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric" }).format(new Date(entry.t * 1000));
        const heading = label !== month ? [h("h3", {}, label)] : [];
        month = label;
        if (tab === "links") return [...heading, linkRow(entry)];
        if (tab === "docs") return [...heading, h("div", { class: "doc-row" }, h("a", { class: "person-row", href: entry.ok ? file("media", entry.id) : link(chat.id, entry.message), target: entry.ok ? "_blank" : null }, icon("file"),
          h("span", {}, h("strong", {}, entry.name || "Document"), h("small", {}, `${[fileSize(entry.size), fullDate(entry.t)].filter(Boolean).join(" · ")}`))))];
        loaded.push({ media: entry, t: entry.t, p: entry.p, me: entry.me, message: entry.message, jump: (id) => this.jump(id, chat) });
        return [...heading, tile(entry, () => loaded, { fill: true })];
      });
      return { nodes, next: page.next };
    });
  }

  search(chat) {
    const results = h("div", { class: "results" });
    const input = h("input", { type: "search", placeholder: "Search", ariaLabel: `Search in ${chatName(chat)}`, autocomplete: "off",
      oninput: () => { clearTimeout(this.timer); this.timer = setTimeout(run, 150); } });
    const iso = (seconds) => new Intl.DateTimeFormat("en-CA").format(new Date(seconds * 1000));
    const date = h("input", { type: "date", class: "date-input", tabIndex: -1, ariaLabel: "Go to date", max: iso(chat.last_ts), onchange: async () => {
      if (!date.value) return;
      const { id } = await api("day", { chat: chat.id, ts: Math.floor(new Date(`${date.value}T00:00`).getTime() / 1000) });
      this.jump(id, chat);
    } });
    const hint = () => nothing(`Search messages in ${chatName(chat)}, or use the calendar to go to a date.`);
    const run = () => {
      this.stop?.();
      this.controller.abort();
      this.controller = new AbortController();
      const query = input.value.trim();
      results.replaceChildren();
      if (!query) return results.append(hint());
      const { signal } = this.controller;
      this.stop = endless(results, this.body, async (offset) => {
        const page = await api("search", { q: query, chat: chat.id, offset }, signal);
        return { nodes: !offset && !page.messages.length ? [nothing(`No messages match “${query}”.`)] : page.messages.map((message) => resultRow(message, query, false)), next: page.next };
      });
    };
    results.append(hint());
    this.frame("Search messages", [h("div", { class: "side-search" }, h("span", { class: "date-picker" },
      h("button", { class: "icon-button", type: "button", title: "Go to date", ariaLabel: "Go to date", onclick: () => { try { date.showPicker(); } catch { date.focus(); } } }, icon("calendar")), date),
      h("label", { class: "search-box" }, icon("search"), input)), results]);
    input.focus();
  }
}

const sortable = (person) => (isMe(person) ? "  " : store.people[person]?.[0] ? ` ${store.people[person][0]}` : `~${store.people[person]?.[1]}`);

function linkRow(message) {
  const url = /https?:\/\/[^\s<>"]+/i.exec(message.text || "")?.[0] || message.link?.url;
  const safe = webUrl(url);
  return h("div", { class: "link-row" }, h(safe ? "a" : "span", safe ? { href: safe.href, target: "_blank", rel: "noopener noreferrer" } : {}, h("strong", {}, message.link?.title || url), h("small", {}, url)),
    h("a", { class: "text-link", href: link(message.chat, message.id) }, `${message.me ? "You" : nameOf(message.p)}, ${fullDate(message.t)}`));
}
