import { phoneNumber, profile } from "./util.js";

/** Everything loaded once at start: people, chats, and who "you" are. */
export const store = { me: 0, version: "", backups: [], people: {}, chats: [], byId: new Map() };

export function fill(data) {
  Object.assign(store, data);
  profile.version = data.version;
  store.byId = new Map(store.chats.map((chat) => [chat.id, chat]));
}

export const isMe = (person) => person == null || person === store.me;
export function phoneOf(person) {
  return phoneNumber(store.people[person]?.[1]);
}
/** Names nobody saved (from shared cards) get a "~", as in WhatsApp. */
export function nameOf(person) {
  if (isMe(person)) return "You";
  const [name, phone, saved] = store.people[person] || [];
  return name ? (saved ? name : `~${name}`) : phoneNumber(phone);
}
export function chatName(chat) {
  if (chat.kind === "direct") return chat.person === store.me ? `${phoneOf(chat.person)} (You)` : nameOf(chat.person);
  return chat.name || (chat.kind === "group" ? "Unnamed group" : "Channel");
}
export const colorOf = (person) => `c${(person || 0) % 12}`;

const NOUNS = {
  image: "Photo", video: "Video", gif: "GIF", audio: "Voice message", note: "Video message", sticker: "Sticker",
  document: "Document", album: "Album", location: "Location", contact: "Contact", poll: "Poll", call: "Call",
  waiting: "Waiting for this message", status: "Status update", event: "Event", unknown: "Unsupported message",
};
const ICONS = {
  image: "image", video: "video", gif: "video", audio: "mic", note: "video", sticker: "sticker", document: "file", album: "image",
  location: "pin", contact: "person", poll: "poll", deleted: "ban", waiting: "clock", status: "clock", event: "calendar",
};
export const iconFor = (message) => (message.kind === "call" ? (message.call?.video ? "video" : "phone") : ICONS[message.kind]);

export function callTitle(call = {}) {
  const type = `${call.group ? "group " : ""}${call.video ? "video" : "voice"} call`;
  return call.result === "missed" ? `Missed ${type}` : type[0].toUpperCase() + type.slice(1);
}
export const systemText = (message) => (message.text || "").replace(/\{(\d+)\}/g, (_, id) => nameOf(Number(id)));
export function deletedText(message) {
  if (message.admin) return isMe(message.admin) ? "You deleted this message as admin" : `This message was deleted by admin ${nameOf(message.admin)}`;
  return message.me ? "You deleted this message" : "This message was deleted";
}
/** One line of plain text for chat rows, replies and search results. */
export function summary(message) {
  if (message.kind === "system") return systemText(message);
  if (message.kind === "deleted") return deletedText(message);
  if (message.kind === "call") return callTitle(message.call);
  const text = (message.text || "").replace(/@(\d{6,})/g, (all, digits) => (message.mentions?.[digits] ? `@${nameOf(message.mentions[digits])}` : all));
  if (text) return text.replace(/```|(^|[\s(])[*_~`](?=\S)|(?<=\S)[*_~`](?=$|[\s.,!?)])/gm, "$1");
  if (message.kind === "document") return message.media?.[0]?.name || "Document";
  if (message.kind === "contact") return message.cards?.length > 1 ? `${message.cards.length} contacts` : message.cards?.[0]?.name || "Contact";
  if (message.kind === "location") return message.loc?.name || "Location";
  if (message.kind === "audio" && message.media && !message.media[0].wave) return "Audio";
  return NOUNS[message.kind] || "Message";
}
