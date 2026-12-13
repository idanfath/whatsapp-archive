import { h } from "./util.js";
import { nameOf } from "./store.js";

const TOKENS = /```([\s\S]+?)```|`([^`\n]+)`|(https?:\/\/[^\s<>"]+|www\.[^\s<>"]+\.[^\s<>"]+)|@(\d{6,})/g;
const STYLES = [["*", "strong"], ["_", "em"], ["~", "s"]];

function plain(text, query) {
  if (!query) return [text];
  const parts = [];
  const haystack = text.toLowerCase();
  const needle = query.toLowerCase();
  let at = 0;
  for (let hit = haystack.indexOf(needle); hit >= 0; hit = haystack.indexOf(needle, at)) {
    parts.push(text.slice(at, hit), h("mark", {}, text.slice(hit, hit + needle.length)));
    at = hit + needle.length;
  }
  return [...parts, text.slice(at)];
}

/** *bold*, _italic_ and ~struck~, where the marks touch the words and sit at word edges. */
function styled(text, query) {
  let best = null;
  for (const [mark, tag] of STYLES) {
    const match = new RegExp(`(^|[^\\p{L}\\p{N}])[${mark}](\\S(?:[^\\n]*?\\S)?)[${mark}](?![\\p{L}\\p{N}])`, "u").exec(text);
    if (match && (!best || match.index + match[1].length < best.start)) best = { start: match.index + match[1].length, match, tag };
  }
  if (!best) return plain(text, query);
  const inner = best.match[2];
  return [
    ...plain(text.slice(0, best.start), query),
    h(best.tag, {}, styled(inner, query)),
    ...styled(text.slice(best.start + inner.length + 2), query),
  ];
}

function inline(text, options) {
  const parts = [];
  let at = 0;
  for (const match of text.matchAll(TOKENS)) {
    parts.push(...styled(text.slice(at, match.index), options.query));
    at = match.index + match[0].length;
    if (match[1] || match[2]) parts.push(h("code", {}, match[1] || match[2]));
    else if (match[3]) {
      const url = match[3].replace(/[.,!?;:'")\]]+$/, "");
      at -= match[3].length - url.length;
      parts.push(h("a", { href: url.startsWith("http") ? url : `https://${url}`, target: "_blank", rel: "noopener noreferrer" }, plain(url, options.query)));
    } else {
      const person = options.mentions?.[match[4]];
      parts.push(person ? h("button", { class: "mention", type: "button", data: { person } }, `@${nameOf(person)}`) : match[0]);
    }
  }
  return [...parts, ...styled(text.slice(at), options.query)];
}

/** WhatsApp formatting as DOM nodes. */
export function rich(text, options = {}) {
  if (text.includes("```")) return inline(text, options);
  const lines = text.split("\n");
  return lines.flatMap((line, index) => {
    const end = index < lines.length - 1 ? ["\n"] : [];
    if (line.startsWith("> ")) return [h("blockquote", {}, inline(line.slice(2), options))];
    const bullet = /^[*-] (?=\S)/.exec(line);
    if (bullet) return ["•  ", ...inline(line.slice(2), options), ...end];
    return [...inline(line, options), ...end];
  });
}

const EMOJI = /^(?:(?:\p{Regional_Indicator}{2}|\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})?(?:‍\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})?)*)\s*){1,3}$/u;
export const isJumbo = (text) => text.length < 40 && EMOJI.test(text);

/** Cut a long text around the first match so the match stays visible. */
export function snippet(text, query) {
  const compact = text.replace(/\s+/g, " ");
  const at = compact.toLowerCase().indexOf(query.toLowerCase());
  return plain(at > 40 ? `…${compact.slice(at - 30, at + 200)}` : compact.slice(0, 240), query);
}
