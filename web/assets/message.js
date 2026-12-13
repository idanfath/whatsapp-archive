import { h, icon, clock, duration, spoken, fileSize, fullDate, phoneNumber, plural, webUrl, file } from "./util.js";
import { nameOf, colorOf, iconFor, summary, systemText, deletedText, callTitle, store } from "./store.js";
import { rich, isJumbo } from "./text.js";
import { voice } from "./player.js";
import { openLightbox, openPopup, personRow } from "./overlay.js";

const LONG_TEXT = 900;

export function avatar(chat, size = "") {
  const tone = colorOf(chat.person || chat.id);
  if (chat.photo) return h("img", { class: `avatar ${size}`, src: file("avatar", chat.id), alt: "" });
  return h("span", { class: `avatar ${size} ${tone}` }, silhouette(chat.kind === "group"));
}
export const personAvatar = (person, size = "") => h("span", { class: `avatar ${size} ${colorOf(person)}` }, silhouette(false));
function silhouette(group) {
  const svg = icon("person");
  svg.classList.add("filled");
  svg.firstChild.setAttribute("d", group
    ? "M9 6a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM3 18c0-3 2.700-4.700 6-4.700s6 1.700 6 4.700zM16 7a2.500 2.500 0 1 1-.5 5 5 5 0 0 0 0-4.900zM16.500 13.400c2.700.1 4.800 1.700 4.800 4.600h-4.500c0-2-.5-3.500-1.600-4.500z"
    : "M12 5.500a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7zM5 19c0-3.200 3.100-5 7-5s7 1.800 7 5z");
  return svg;
}

export function ticks(message) {
  if (!message.me || ["deleted", "system", "call"].includes(message.kind) || !message.status) return null;
  const label = { pending: "Not sent", sent: "Sent", delivered: "Delivered", read: "Read", played: "Played" }[message.status];
  const mark = message.status === "pending" ? icon("clock") : icon(message.status === "sent" ? "tick" : "ticks");
  return h("span", { class: `ticks ${["read", "played"].includes(message.status) ? "read" : ""}`, title: label }, mark);
}

function missing(media, label) {
  return h("div", { class: "missing" }, icon(iconFor({ kind: media.kind })), h("span", {}, label, h("small", {}, media.once ? "View once, so it wasn't kept" : media.ok ? "Can't be shown here" : "Not in this backup")));
}

/** A photo or video tile. `fill` crops it into an album or gallery cell. */
export function tile(media, gallery, { fill = false, extra = 0 } = {}) {
  const moving = media.kind !== "image";
  const label = media.kind === "image" ? "Photo" : media.kind === "gif" ? "GIF" : "Video";
  const source = !media.ok || (moving && media.thumb) ? (media.thumb ? file("thumb", media.id) : null) : moving ? null : file("media", media.id);
  const content = [];
  if (source) {
    content.push(h("img", { src: source, alt: label, loading: "lazy", decoding: "async", class: media.ok ? "" : "faded",
      onerror: (event) => event.target.replaceWith(h("span", { class: "tile-empty" }, icon("image"))) }));
  } else if (media.ok) content.push(h("video", { src: `${file("media", media.id)}#t=0.1`, preload: "metadata", muted: true }));
  else content.push(h("span", { class: "tile-empty" }, icon(iconFor(media))));
  if (media.ok && moving) content.push(h("span", { class: "play-badge" }, icon("play")));
  if (media.dur) content.push(h("span", { class: "tile-label" }, icon("video"), duration(media.dur)));
  if (!media.ok && !fill) content.push(h("span", { class: "tile-label lost" }, "Preview only"));
  if (extra) content.push(h("span", { class: "tile-more" }, `+${extra}`));
  const ratio = media.w && media.h ? Math.min(Math.max(media.w / media.h, 0.6), 2) : 1;
  return h("button", { class: `tile ${fill ? "fill" : ""} ${media.kind === "note" && !fill ? "round" : ""}`, type: "button",
    ariaLabel: `Open ${label.toLowerCase()}`, css: fill ? {} : { "--ratio": media.kind === "note" ? 1 : ratio }, onclick: () => openLightbox(gallery, media.id) }, content);
}

function quoteBlock(quote, context) {
  const author = quote.me ? store.me : quote.p;
  const visual = quote.thumb ? h("img", { src: file("quote", quote.thumb), alt: "", loading: "lazy" }) : null;
  const kindIcon = iconFor({ kind: quote.kind });
  return h("button", { class: `quote ${colorOf(quote.me ? 0 : author)}`, type: "button", disabled: !quote.id, title: quote.id ? "Go to message" : "The original message isn't in this backup",
    onclick: () => context.jump(quote.id) },
    h("span", { class: "quote-copy" }, h("strong", {}, quote.me ? "You" : nameOf(author)),
      h("span", {}, kindIcon && icon(kindIcon), summary({ ...quote, mentions: context.mentions }))), visual);
}

function pollBlock(message) {
  const voters = new Set(message.poll.flatMap((option) => option.by ?? []));
  const most = Math.max(1, ...message.poll.map((option) => option.by?.length || 0));
  return h("div", { class: "poll" }, message.poll.map((option) => {
    const count = option.by?.length || 0;
    return h("div", { class: "poll-option" }, h("span", {}, option.name), h("span", { class: "poll-count" }, count),
      h("span", { class: "poll-bar" }, h("i", { css: { width: `${(count / most) * 100}%` } })));
  }), voters.size ? h("button", { class: "bubble-action", type: "button", onclick: () => openPopup(message.text || "Poll", message.poll.map((option) => [
    h("h3", {}, option.name, h("small", {}, plural(option.by?.length || 0, "vote"))), (option.by || []).map((person) => personRow(person)),
  ])) }, "View votes") : h("p", { class: "note" }, "No votes in this backup"));
}

function locationBlock({ lat, lng, name, address }) {
  return h("a", { class: "card", href: `https://www.google.com/maps?q=${lat},${lng}`, target: "_blank", rel: "noopener noreferrer" },
    h("span", { class: "card-icon" }, icon("pin")), h("span", {}, h("strong", {}, name || "Location"), h("small", {}, address || `${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}`)));
}

function cardBlock(card) {
  return h("div", { class: "card" }, personAvatar(card.p ?? 0), h("span", {}, h("strong", {}, card.name), (card.phones || []).map((phone) => h("small", {}, /^\d+$/.test(phone) ? phoneNumber(phone) : phone))));
}

function documentBlock(media) {
  const type = (media.name?.split(".").length > 1 ? media.name.split(".").pop() : media.mime?.split("/").pop() || "file").slice(0, 5).toUpperCase();
  const details = [media.pages && plural(media.pages, "page"), type, fileSize(media.size)].filter(Boolean).join(" · ");
  const content = [h("span", { class: "file-type", data: { type: type.toLowerCase() } }, type.slice(0, 4)),
    h("span", {}, h("strong", {}, media.name || "Document"), h("small", {}, media.ok ? details : `${details} · Not in this backup`))];
  return media.ok ? h("a", { class: "card", href: file("media", media.id), target: "_blank", rel: "noopener" }, content, icon("download")) : h("div", { class: "card lost" }, content);
}

function linkBlock(link) {
  const url = webUrl(link.url);
  if (!url) return null;
  return h("a", { class: "link-card", href: url.href, target: "_blank", rel: "noopener noreferrer" },
    link.thumb && h("img", { src: file("thumb", link.thumb), alt: "", loading: "lazy" }), h("span", {}, h("strong", {}, link.title), link.about && h("span", {}, link.about), h("small", {}, url.hostname.replace(/^www\./, ""))));
}

function albumBlock(message, gallery) {
  const items = message.media || [];
  if (!items.length) return missing({ kind: "image" }, message.album ? `Album with ${plural(message.album, "item")}` : "Album");
  const shown = items.slice(0, 4);
  return h("div", { class: `album n${shown.length}` }, shown.map((media, index) => tile(media, gallery, { fill: true, extra: index === 3 ? items.length - 4 : 0 })));
}

function mediaBlock(message, gallery) {
  if (message.kind === "album") return albumBlock(message, gallery);
  const media = message.media?.[0];
  if (!media) return null;
  if (media.kind === "document") return documentBlock(media);
  if (media.kind === "audio") return media.ok ? voice(media) : missing(media, `${media.wave ? "Voice message" : "Audio"}${media.dur ? ` · ${duration(media.dur)}` : ""}`);
  if (media.kind === "sticker") {
    const source = media.ok && media.mime !== "application/was" ? file("media", media.id) : media.thumb ? file("thumb", media.id) : null;
    return source ? h("img", { class: "sticker", src: source, alt: "Sticker", loading: "lazy" }) : missing(media, "Sticker");
  }
  if (!media.ok && !media.thumb) return missing(media, { image: "Photo", gif: "GIF", note: "Video message" }[media.kind] || "Video");
  return tile(media, gallery);
}

function reactionsBlock(message) {
  if (!message.reactions) return null;
  const emoji = [...new Set(message.reactions.map(([symbol]) => symbol))];
  return h("button", { class: "reactions", type: "button", ariaLabel: `${plural(message.reactions.length, "reaction")}: ${emoji.join(" ")}`,
    onclick: () => openPopup(plural(message.reactions.length, "reaction"), message.reactions.map(([symbol, person]) => personRow(person, h("span", { class: "big-emoji" }, symbol)))) },
    emoji.slice(0, 4).join(""), message.reactions.length > 1 && h("span", {}, message.reactions.length));
}

function body(message, context, meta) {
  const text = (content, className = "text") => h("div", { class: className }, content, meta);
  if (message.kind === "deleted") return [text([icon("ban"), deletedText(message)], "text quiet")];
  if (message.kind === "waiting") return [text([icon("clock"), "This message never arrived on the backed-up phone"], "text quiet")];
  if (message.kind === "unknown") return [text("This type of message can't be shown here", "text quiet")];
  if (message.kind === "status" && !message.text) return [text("Mentioned this group in a status", "text quiet")];
  if (message.kind === "call") {
    const call = message.call || {};
    const detail = { answered: call.dur ? spoken(call.dur) : "Answered", unanswered: "No answer", declined: "Declined", missed: "Not answered" }[call.result] || "";
    return [h("div", { class: "card call-card" }, h("span", { class: `card-icon ${call.result === "missed" ? "missed" : ""}` }, icon(call.video ? "video" : "phone")),
      h("span", {}, h("strong", {}, callTitle(call)), h("small", {}, detail))), meta];
  }
  const parts = [mediaBlock(message, context.gallery)];
  if (message.loc) parts.push(locationBlock(message.loc));
  for (const card of message.cards || []) parts.push(cardBlock(card));
  if (message.link) parts.push(linkBlock(message.link));
  if (message.text) {
    const long = message.text.length > LONG_TEXT;
    const options = { mentions: message.mentions };
    const content = h("span", {}, rich(long ? `${message.text.slice(0, LONG_TEXT - 130)}…` : message.text, options));
    const more = long && h("button", { class: "read-more", type: "button", onclick: () => { content.replaceChildren(...rich(message.text, options)); more.remove(); } }, "Read more");
    const className = `text ${message.poll ? "poll-title" : ""} ${message.kind === "text" && !message.quote && isJumbo(message.text) ? "jumbo" : ""}`;
    if (message.poll) parts.push(h("div", { class: className }, content));
    else parts.push(text([content, more ? " " : null, more], className));
  }
  if (message.event?.start) parts.push(h("p", { class: "note" }, `${fullDate(message.event.start)}, ${clock(message.event.start)}`));
  if (message.poll) parts.push(pollBlock(message));
  if (!message.text || message.poll) parts.push(meta);
  return parts;
}

/** Render one message. `context` supplies jump(), gallery and whether the chat is a group. */
export function renderMessage(message, context) {
  if (message.kind === "system") return h("div", { class: "row system", data: { id: message.id } }, h("span", {}, systemText(message)));
  const media = message.media?.[0];
  const visual = ["image", "video", "gif", "album"].includes(message.kind) && (message.kind === "album" ? message.media : media?.ok || media?.thumb);
  const bare = (message.kind === "sticker" && (media?.thumb || (media?.ok && media.mime !== "application/was"))) || (message.kind === "note" && (media?.ok || media?.thumb));
  const meta = h("span", { class: "meta" }, message.pinned && icon("pushpin"), message.star && icon("starred"), message.edited && "Edited ", message.recalled && h("span", { title: "Deleted for everyone later. Kept from an older backup." }, "Deleted later "), clock(message.t), ticks(message));
  const author = context.group && !message.me && h("button", { class: `author ${colorOf(message.p)}`, type: "button", data: { person: message.p } }, nameOf(message.p),
    store.people[message.p]?.[0] && !store.people[message.p][2] ? h("small", {}, phoneNumber(store.people[message.p][1])) : null);
  const bubble = h("div", { class: ["bubble", visual && "visual", visual && !message.text && "overlay-meta", bare && "bare", message.reactions && "reacted"].filter(Boolean).join(" ") },
    author, message.fwd && h("div", { class: "forwarded" }, icon("forward"), message.fwd === 2 ? "Forwarded many times" : "Forwarded"),
    message.quote && quoteBlock(message.quote, { ...context, mentions: message.mentions }), body(message, context, meta), reactionsBlock(message));
  return h("div", { class: `row ${message.me ? "out" : "in"}`, data: { id: message.id } },
    context.group && !message.me && h("button", { class: "row-avatar", type: "button", tabIndex: -1, ariaHidden: "true", data: { person: message.p } }, personAvatar(message.p, "small")), bubble);
}

/** Messages from one person within the same day form a run: one name, one tail. */
export const sameRun = (a, b) => a && b && a.kind !== "system" && b.kind !== "system" && !!a.me === !!b.me && (a.me || a.p === b.p) && b.t - a.t < 600;
