import { h, icon, api, dayKey, dayLabel, plural } from "./util.js";
import { store, chatName, phoneOf } from "./store.js";
import { avatar, renderMessage, sameRun } from "./message.js";

const PAGE = 80;
const MAX_IN_PAGE = 400;

/** The open chat: keeps a sliding window of messages in the page and loads more at both ends. */
export class Conversation {
  constructor(root, { onInfo, onSearch, onBack, jump }) {
    Object.assign(this, { root, onInfo, onSearch, onBack, goTo: jump });
    this.chat = null;
    this.version = 0;
    this.empty();
  }

  empty() {
    this.version += 1;
    this.chat = null;
    this.root.replaceChildren(h("div", { class: "chat-empty" }, icon("chat"), h("h1", {}, "Your WhatsApp archive"),
      h("p", {}, `${plural(store.chats.length, "chat")}, stored only on this computer.`)));
  }

  async open(chat, target = null) {
    const version = ++this.version;
    if (this.chat !== chat) {
      this.chat = chat;
      this.items = [];
      this.nodes = new Map();
      this.frame();
    } else if (target && this.nodes.has(target)) {
      return this.reveal(target);
    } else if (!target && this.items.length && !this.newer) {
      this.scroller.scrollTop = this.scroller.scrollHeight;
      return;
    }
    this.loading = true;
    try {
      const page = await api("messages", { chat: chat.id, around: target, limit: PAGE });
      if (version !== this.version) return;
      this.items = page.messages;
      this.older = page.older;
      this.newer = page.newer;
      this.nodes = new Map();
      this.draw();
      if (target) this.reveal(target);
      else this.scroller.scrollTop = this.scroller.scrollHeight;
    } catch (error) {
      if (version !== this.version) return;
      this.list.replaceChildren(h("div", { class: "failure" }, h("p", {}, error.message),
        h("button", { class: "button", type: "button", onclick: () => { const current = this.chat; this.chat = null; this.open(current, target); } }, "Try again")));
    } finally {
      if (version === this.version) {
        this.loading = false;
        this.onScroll();
      }
    }
  }

  frame() {
    const { chat } = this;
    const subtitle = chat.kind === "direct" ? (store.people[chat.person]?.[0] ? phoneOf(chat.person) : "") : chat.kind === "group" ? "Group" : "Channel";
    this.list = h("div", { class: "messages" });
    this.scroller = h("div", { class: "scroller", tabIndex: 0, role: "log", ariaLabel: `Messages in ${chatName(chat)}`, onscroll: () => this.onScroll() }, this.list);
    this.toBottom = h("button", { class: "to-bottom", type: "button", ariaLabel: "Go to the newest message", hidden: true, onclick: () => this.open(chat) }, icon("down"));
    this.root.replaceChildren(
      h("header", { class: "bar chat-bar" },
        h("button", { class: "icon-button back", type: "button", ariaLabel: "Back to chats", onclick: this.onBack }, icon("back")),
        h("button", { class: "chat-title", type: "button", title: "Chat info", onclick: () => this.onInfo(chat) }, avatar(chat), h("span", {}, h("strong", {}, chatName(chat)), subtitle && h("small", {}, subtitle))),
        h("button", { class: "icon-button", type: "button", title: "Search in this chat", ariaLabel: "Search in this chat", onclick: () => this.onSearch(chat) }, icon("search"))),
      h("div", { class: "wallpaper" }, this.scroller, this.toBottom));
  }

  gallery = () => this.items.flatMap((message) => ["image", "video", "gif", "note", "album"].includes(message.kind)
    ? (message.media || []).map((media) => ({ media, t: message.t, p: message.p, me: message.me, message: message.id })) : []);

  node(message) {
    let node = this.nodes.get(message.id);
    if (!node) {
      node = renderMessage(message, { group: this.chat.kind === "group", gallery: this.gallery, jump: (id) => this.jump(id) });
      this.nodes.set(message.id, node);
    }
    return node;
  }

  draw() {
    const days = [];
    let previous = null;
    for (const [index, message] of this.items.entries()) {
      const key = dayKey(message.t);
      const newDay = days.at(-1)?.key !== key;
      if (newDay) days.push({ key, nodes: [h("div", { class: "day" }, h("span", {}, dayLabel(message.t)))] });
      const node = this.node(message);
      const next = this.items[index + 1];
      node.classList.toggle("first", newDay || !sameRun(previous, message));
      node.classList.toggle("last", !next || dayKey(next.t) !== key || !sameRun(message, next));
      days.at(-1).nodes.push(node);
      previous = message;
    }
    this.list.replaceChildren(
      ...(this.older ? [h("div", { class: "edge" }, "Loading older messages…")] : []),
      ...days.map(({ nodes }) => h("section", {}, nodes)),
      ...(this.newer ? [h("div", { class: "edge" }, "Loading newer messages…")] : []));
  }

  async extend(direction) {
    const version = this.version;
    const older = direction === "older";
    this.loading = true;
    try {
      const edge = older ? this.items[0].id : this.items.at(-1).id;
      const page = await api("messages", { chat: this.chat.id, [older ? "before" : "after"]: edge, limit: PAGE });
      if (version !== this.version) return;
      const anchor = older ? this.items[0] : this.items.at(-1);
      const offset = this.nodes.get(anchor.id).getBoundingClientRect().top;
      this.items = older ? [...page.messages, ...this.items] : [...this.items, ...page.messages];
      this[direction] = page[direction];
      const extra = this.items.length - MAX_IN_PAGE;
      if (extra > 0) {
        const dropped = older ? this.items.splice(-extra) : this.items.splice(0, extra);
        for (const message of dropped) this.nodes.delete(message.id);
        this[older ? "newer" : "older"] = true;
      }
      this.draw();
      this.scroller.scrollTop += this.nodes.get(anchor.id).getBoundingClientRect().top - offset;
    } catch (error) {
      if (version !== this.version) return;
      // Leave the edge in place as a retry button instead of requesting in a loop.
      this.failed = true;
      const edge = this.list.querySelector(older ? ".edge:first-child" : ".edge:last-child");
      edge?.replaceChildren(h("button", { class: "button", type: "button", onclick: () => { this.failed = false; this.extend(direction); } }, "Couldn't load. Try again"));
      return;
    } finally {
      if (version === this.version) this.loading = false;
    }
    this.failed = false;
    this.onScroll();
  }

  onScroll() {
    if (!this.chat || !this.items.length) return;
    const { scrollTop, scrollHeight, clientHeight } = this.scroller;
    const below = scrollHeight - scrollTop - clientHeight;
    this.toBottom.hidden = !this.newer && below < 400;
    if (this.loading || this.failed) return;
    if (this.older && scrollTop < 1200) this.extend("older");
    else if (this.newer && below < 1200) this.extend("newer");
  }

  /** Scroll to a message that is already drawn and flash it. */
  reveal(id) {
    const node = this.nodes.get(id) || this.nodes.get(this.items.find((message) => message.id >= id)?.id);
    if (!node) return;
    node.scrollIntoView({ block: "center" });
    node.classList.remove("flash");
    requestAnimationFrame(() => node.classList.add("flash"));
    node.addEventListener("animationend", () => node.classList.remove("flash"), { once: true });
  }

  /** A reply can quote a message from another chat. */
  jump(id) {
    this.goTo(id, id >= this.chat.first && id <= this.chat.final ? this.chat : null);
  }
}
