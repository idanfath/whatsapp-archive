export const $ = (selector, root = document) => root.querySelector(selector);

/** Build an element. Strings become text nodes, so message content can never be parsed as HTML. */
export function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key.startsWith("on")) element.addEventListener(key.slice(2), value);
    else if (key === "class") element.className = value;
    else if (key === "data") Object.assign(element.dataset, value);
    else if (key === "css") for (const [name, v] of Object.entries(value)) element.style.setProperty(name, v);
    else if (key in element && !["list", "role", "width", "height"].includes(key)) element[key] = value;
    else element.setAttribute(key, value === true ? "" : value);
  }
  element.append(...children.flat(Infinity).filter((child) => child != null && child !== false));
  return element;
}

const PATHS = {
  chat: "M4 5h16v12H9l-5 4zM8 9.500h8M8 13h5",
  phone: "M6 3.500h3l1.600 4.300-2 1.600a12 12 0 0 0 6 6l1.600-2 4.300 1.600v3c0 1.100-.9 2-2 2C10.500 20 4 13.500 4 5.500c0-1.100.9-2 2-2z",
  video: "M4 7h11v10H4zM15 11l5-3v8l-5-3",
  star: "m12 4 2.400 5 5.600.8-4 3.900.9 5.500-4.900-2.600-4.900 2.600.9-5.500-4-3.900 5.600-.8z",
  moon: "M19.500 14.500A8 8 0 0 1 9.500 4.500a8 8 0 1 0 10 10z",
  sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2.500v2M12 19.500v2M2.500 12h2M19.500 12h2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M5.300 18.700l1.400-1.400M17.300 6.700l1.400-1.400",
  search: "M10.500 4.500a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM15 15l5 5",
  back: "M20 12H5M11 6l-6 6 6 6",
  close: "M6 6l12 12M18 6 6 18",
  down: "m6 9 6 6 6-6",
  left: "m15 5-7 7 7 7",
  right: "m9 5 7 7-7 7",
  archive: "M4 5h16v4H4zM5.500 9v10h13V9M10 13h4",
  lock: "M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3",
  calendar: "M4.500 6h15v14h-15zM4.500 10h15M8.500 3.500V7M15.500 3.500V7",
  image: "M4 5h16v14H4zM4 16l5-5 4 4 2.500-2.500L20 17M15 9h.1",
  mic: "M12 3.500a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0v-5a3 3 0 0 0-3-3zM6 11a6 6 0 0 0 12 0M12 17v3.500",
  file: "M6 3.500h8l4 4v13H6zM14 3.500v4h4",
  sticker: "M5 5h14v9l-5 5H5zM19 14h-5v5",
  pin: "M12 21s6.500-6.500 6.500-11.500a6.500 6.500 0 0 0-13 0C5.500 14.500 12 21 12 21zM12 7.500a2 2 0 1 0 0 4 2 2 0 0 0 0-4z",
  pushpin: "M9 4h6l-1 6 3 3H7l3-3zM12 13v7",
  person: "M12 4.500a3.800 3.800 0 1 0 0 7.500 3.800 3.800 0 0 0 0-7.500zM4.500 20c.5-4 3.500-6 7.500-6s7 2 7.500 6",
  poll: "M5 20V11M12 20V4M19 20v-6",
  ban: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM6.500 6.500l11 11",
  forward: "m13 6 6 6-6 6M19 12H9c-3 0-5 2-5 5",
  download: "M12 4v11M7 10.500l5 5 5-5M5 20h14",
  once: "M12 4a8 8 0 1 0 8 8M12 4a8 8 0 0 1 8 8M11 9.500l1.500-1v7",
  incoming: "M17 7 7 17M7 9v8h8",
  outgoing: "M7 17 17 7M9 7h8v8",
  link: "M10 14a4 4 0 0 0 6 .4l2.500-2.500a4 4 0 0 0-5.700-5.700L11.500 7.500M14 10a4 4 0 0 0-6-.4l-2.500 2.500a4 4 0 0 0 5.700 5.700l1.300-1.300",
  clock: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 7.500V12l3 2",
  check: "m5 12.500 4.500 4.500L19 7.500",
  settings: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM10.300 3.500h3.400l.5 2.500 1.800 1 2.400-.8 1.700 2.900-1.900 1.700v2.400l1.900 1.700-1.700 2.900-2.400-.8-1.800 1-.5 2.500h-3.400l-.5-2.500-1.800-1-2.400.8-1.700-2.900 1.900-1.700v-2.400L3.900 9.100l1.700-2.900 2.400.8 1.800-1z",
  retry: "M19 12a7 7 0 1 1-2-5M19 4v4h-4",
};
const FILLED = { play: "M8 5.500v13l10.500-6.500z", pause: "M7 5.500h3.500v13H7zM13.500 5.500H17v13h-3.500z", starred: PATHS.star };

export function icon(name, className = "") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", name.startsWith("tick") ? "0 0 18 12" : "0 0 24 24");
  svg.setAttribute("class", `icon ${FILLED[name] ? "filled" : ""} ${className}`);
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", name === "tick" ? "m4 6.500 3.500 3.500L14 2.500" : name === "ticks" ? "m1 6.500 3.500 3.500L11 2.500M8.500 9l1 1L16 2.500" : FILLED[name] || PATHS[name]);
  svg.append(path);
  return svg;
}

/** Senders choose link addresses, so only http(s) ones may become links. */
export function webUrl(value) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url : null;
  } catch {
    return null;
  }
}

/** The open account. Every profile has its own archive, so its name is part of each address. */
export const profile = { name: "", version: "", all: [] };
const root = () => `/p/${encodeURIComponent(profile.name)}`;
/** Address of a stored file. The version keeps the browser from reusing files of an older import. */
export const file = (kind, id, download = false) => `${root()}/${kind}/${id}?v=${profile.version}${download ? "&download" : ""}`;
export function openProfile(name) {
  location.href = `/?profile=${encodeURIComponent(name)}`;
}

/** Choose the account from the address, then the last one used, then the first. */
export async function loadProfiles() {
  profile.all = (await request("/api/profiles")).profiles;
  const ready = profile.all.filter((item) => item.ready);
  const wanted = [new URLSearchParams(location.search).get("profile"), localStorage.getItem("profile")];
  const chosen = wanted.map((name) => ready.find((item) => item.name === name)).find(Boolean) || ready[0];
  if (!chosen) throw new Error(profile.all[0]?.problem || "No backups yet. Put one in content/<your name>/<backup name>/WhatsApp, then run: uv run engine/importer.py");
  profile.name = chosen.name;
  localStorage.setItem("profile", chosen.name);
  if (profile.all.length > 1) history.replaceState(null, "", `/?profile=${encodeURIComponent(chosen.name)}${location.hash}`);
}

export function api(name, params = {}, signal) {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value != null));
  return request(`${root()}/api/${name}?${query}`, signal);
}

async function request(address, signal) {
  let response;
  try {
    response = await fetch(address, { signal });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new Error("The archive server isn't running. Start it, then try again.");
  }
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Something went wrong.");
  return data;
}

const dateOf = (seconds) => new Date(seconds * 1000);
const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
const daysAgo = (seconds) => Math.round((startOfDay(new Date()) - startOfDay(dateOf(seconds))) / 864e5);
const timeFormat = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const longDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" });
const shortDate = new Intl.DateTimeFormat("en-GB");
const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "long" });

export const dayKey = (seconds) => startOfDay(dateOf(seconds));
export const clock = (seconds) => timeFormat.format(dateOf(seconds));
export const fullDate = (seconds) => longDate.format(dateOf(seconds));
export function dayLabel(seconds, format = fullDate) {
  const days = daysAgo(seconds);
  return days === 0 ? "Today" : days === 1 ? "Yesterday" : days > 1 && days < 7 ? weekday.format(dateOf(seconds)) : format(seconds);
}
export const listTime = (seconds) => (daysAgo(seconds) === 0 ? clock(seconds) : dayLabel(seconds, (s) => shortDate.format(dateOf(s))));
export const number = (value) => new Intl.NumberFormat("en-GB").format(value);
export const plural = (count, word) => `${number(count)} ${word}${count === 1 ? "" : "s"}`;

export function duration(seconds = 0) {
  const total = Math.round(seconds);
  const pad = (n) => String(n).padStart(2, "0");
  const hours = Math.floor(total / 3600);
  return hours ? `${hours}:${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}` : `${Math.floor(total / 60)}:${pad(total % 60)}`;
}
export function spoken(seconds) {
  if (seconds < 60) return `${seconds} sec`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} hr ${minutes % 60 ? `${minutes % 60} min` : ""}`.trim();
}
export function fileSize(bytes) {
  if (!bytes) return "";
  const unit = bytes >= 1e9 ? ["GB", 1e9] : bytes >= 1e6 ? ["MB", 1e6] : ["kB", 1e3];
  const value = bytes / unit[1];
  return `${value >= 10 ? Math.round(value) : value.toFixed(1)} ${unit[0]}`;
}
export function phoneNumber(digits) {
  if (!digits) return "Unknown number";
  if (!/^\d+$/.test(digits)) return digits;
  const match = /^(62|1|7|44|60|61|65|81|82|86|91)(\d{3})(\d{3,4})(\d*)$/.exec(digits);
  return match ? `+${match[1]} ${[match[2], match[3], match[4]].filter(Boolean).join("-")}` : `+${digits}`;
}
