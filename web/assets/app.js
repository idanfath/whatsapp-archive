const INDEX_URL = "/content/archive_index.json";
const BATCH_SIZE = 300;

const state = {
  index: null,
  source: null,
  tab: "chats",
  query: "",
  activeChat: null,
  messages: [],
  messageStart: 0,
  messageEnd: 0,
  searchStart: 0,
  searchEnd: 0,
  loadedSource: null,
  loadedChatJid: null,
  calls: [],
  callsStart: 0,
  callsLoadedFor: null,
  busy: false,
  viewGeneration: 0,
};

const sourceSelect = document.querySelector("#source-select");
const sidebarList = document.querySelector("#sidebar-list");
const searchInput = document.querySelector("#sidebar-search");
const viewport = document.querySelector("#message-viewport");
const title = document.querySelector("#main-title");
const meta = document.querySelector("#main-meta");
const status = document.querySelector("#status");

function escapeText(value) {
  return value == null ? "" : String(value);
}

function contentUrl(path) {
  return "/content/" + String(path || "").split("/").map(encodeURIComponent).join("/");
}

function apiUrl(path, params) {
  const query = new URLSearchParams(params);
  return `${path}?${query.toString()}`;
}

function setStatus(message = "") {
  status.textContent = message;
}

function sourceList() {
  return state.index?.sources || [];
}

function selectedSource() {
  return sourceList().find((source) => source.id === state.source) || sourceList()[0];
}

function formatCount(count) {
  return new Intl.NumberFormat().format(count || 0);
}

function formatDate(timestamp) {
  if (timestamp == null) return "Unknown date";
  return new Date(timestamp * 1000).toLocaleDateString(undefined, {
    weekday: "short", day: "numeric", month: "short", year: "numeric",
  });
}

function formatTime(item) {
  if (item.time) return item.time;
  if (item.timestamp == null) return "";
  return new Date(item.timestamp * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function clearQuery() {
  state.query = "";
  searchInput.value = "";
  state.searchStart = 0;
  state.searchEnd = 0;
}

function updateSearchContext() {
  if (state.tab === "calls") searchInput.placeholder = "Search calls";
  else if (state.activeChat) searchInput.placeholder = "Search this chat";
  else searchInput.placeholder = "Search chats";
}

function clearViewport() {
  viewport.replaceChildren();
}

function showError(message) {
  clearViewport();
  const element = document.createElement("div");
  element.className = "error";
  const heading = document.createElement("strong");
  heading.textContent = "Archive unavailable";
  const copy = document.createElement("span");
  copy.textContent = message;
  element.append(heading, copy);
  viewport.append(element);
}

function showChatEmpty() {
  title.textContent = "Choose a chat";
  meta.textContent = selectedSource()?.name || "";
  setStatus("");
  clearViewport();
  const welcome = document.createElement("div");
  welcome.className = "welcome";
  const mark = document.createElement("div");
  mark.className = "welcome-mark";
  mark.setAttribute("aria-hidden", "true");
  mark.innerHTML = '<svg viewBox="0 0 40 40"><path d="M7 9h26v19H16l-9 6V9Z"/><path d="M13 16h14M13 21h10"/></svg>';
  const eyebrow = document.createElement("div");
  eyebrow.className = "eyebrow";
  eyebrow.textContent = "Ready when you are";
  const heading = document.createElement("h2");
  heading.textContent = "Open a conversation";
  const copy = document.createElement("p");
  copy.textContent = "Choose a chat from the archive. Messages load only when you ask for them.";
  welcome.append(mark, eyebrow, heading, copy);
  viewport.append(welcome);
}

function renderSources() {
  sourceSelect.replaceChildren();
  for (const source of sourceList()) {
    const option = document.createElement("option");
    option.value = source.id;
    option.textContent = source.name;
    sourceSelect.append(option);
  }
  if (state.source) sourceSelect.value = state.source;
}

function makeListItem(label, secondary, count, active, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `chat-item${active ? " active" : ""}`;
  button.setAttribute("aria-current", active ? "true" : "false");
  const avatar = document.createElement("span");
  avatar.className = "list-avatar";
  avatar.setAttribute("aria-hidden", "true");
  avatar.textContent = String(label || "?")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toLocaleUpperCase() || "?";
  const copy = document.createElement("span");
  copy.className = "list-copy";
  const strong = document.createElement("strong");
  strong.textContent = label;
  const small = document.createElement("small");
  small.textContent = secondary;
  copy.append(strong, small);
  button.append(avatar, copy);
  if (count != null) {
    const countElement = document.createElement("span");
    countElement.className = "count";
    countElement.textContent = formatCount(count);
    button.append(countElement);
  }
  button.addEventListener("click", onClick);
  return button;
}

function messageMatches(message, needle) {
  return [
    message.text,
    message.caption,
    message.sender,
    message.sender_name,
    message.raw_data,
  ].filter(Boolean).join(" ").toLocaleLowerCase().includes(needle);
}

function currentMessages() {
  const needle = state.query.trim().toLocaleLowerCase();
  if (state.tab !== "chats" || !state.activeChat || !needle) return state.messages;
  return state.messages.filter((message) => messageMatches(message, needle));
}

function fullChatRange() {
  const length = state.messages.length;
  if (!length) return { start: 0, end: 0 };
  const start = state.messageStart;
  const end = state.messageEnd;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > length) {
    return { start: Math.max(0, length - BATCH_SIZE), end: length };
  }
  return { start, end };
}

function callMatches(call, needle) {
  return [call.participant_name, call.participant, call.raw_text, call.kind, call.status]
    .filter(Boolean).join(" ").toLocaleLowerCase().includes(needle);
}

function currentCalls() {
  const needle = state.query.trim().toLocaleLowerCase();
  return needle ? state.calls.filter((call) => callMatches(call, needle)) : state.calls;
}

function renderSidebar() {
  sidebarList.replaceChildren();
  const source = selectedSource();
  if (!source) return;
  const needle = state.query.trim().toLocaleLowerCase();
  if (state.tab === "chats") {
    // Once a chat is open, the same field searches its messages; keep the
    // navigation list stable so the selected chat remains visible.
    const chatNeedle = state.activeChat ? "" : needle;
    const chats = source.chats.filter((chat) =>
      !chatNeedle || `${chat.name} ${chat.jid}`.toLocaleLowerCase().includes(chatNeedle),
    );
    if (!chats.length) {
      const empty = document.createElement("div");
      empty.className = "list-empty";
      empty.textContent = "No matching chats.";
      sidebarList.append(empty);
      return;
    }
    for (const chat of chats) {
      sidebarList.append(makeListItem(
        chat.name,
        `${chat.kind} · ${chat.jid}`,
        chat.message_count,
        state.activeChat?.jid === chat.jid,
        () => selectChat(chat),
      ));
    }
    return;
  }

  if (!state.callsLoadedFor) {
    const note = document.createElement("div");
    note.className = "list-note";
    note.textContent = "Loading calls…";
    sidebarList.append(note);
    return;
  }
  const calls = currentCalls().slice().reverse().slice(0, 500);
  if (!calls.length) {
    const empty = document.createElement("div");
    empty.className = "list-empty";
    empty.textContent = "No matching calls.";
    sidebarList.append(empty);
    return;
  }
  for (const call of calls) {
    sidebarList.append(makeListItem(
      call.participant_name || call.participant || "Unknown participant",
      `${call.kind} · ${call.status} · ${formatDate(call.timestamp)}`,
      null,
      false,
      () => focusCall(call.id),
    ));
  }
}

function appendDate(parent, timestamp, lastDate) {
  const date = formatDate(timestamp);
  if (date === lastDate.value) return;
  lastDate.value = date;
  const divider = document.createElement("div");
  divider.className = "date-divider";
  divider.textContent = date;
  parent.append(divider);
}

function removeDuplicateBoundaryDivider(previousTimestamp) {
  const first = viewport.firstElementChild;
  if (first?.classList.contains("date-divider") && first.textContent === formatDate(previousTimestamp)) {
    first.remove();
  }
}

function textElement(text, className = "message-body") {
  const element = document.createElement("div");
  element.className = className;
  element.textContent = escapeText(text);
  return element;
}

function renderAttachment(attachment) {
  if (!attachment) return null;
  const wrapper = document.createElement("div");
  wrapper.className = "attachment";
  if (attachment.kind === "contact") {
    const cards = attachment.cards?.length
      ? attachment.cards
      : (attachment.urls?.length ? attachment.urls.map((url, index) => ({ path: attachment.paths?.[index], url, exists: true })) : []);
    if (!cards.length) {
      wrapper.classList.add("missing");
      wrapper.textContent = "Contact card unavailable in this archive";
      return wrapper;
    }
    for (const card of cards) {
      if (card.exists === false) {
        const unavailable = document.createElement("span");
        unavailable.className = "contact-unavailable";
        unavailable.textContent = `Contact card unavailable · ${String(card.path || "card").split("/").pop()}`;
        wrapper.append(unavailable);
        continue;
      }
      const link = document.createElement("a");
      link.className = "contact-link";
      link.href = contentUrl(card.url || card.path);
      link.target = "_blank";
      link.rel = "noreferrer";
      link.textContent = `Open contact card · ${String(card.path || "card").split("/").pop()}`;
      wrapper.append(link);
    }
    return wrapper;
  }
  if (attachment.missing || !attachment.path) {
    wrapper.classList.add("missing");
    wrapper.textContent = "Media unavailable in this archive";
    return wrapper;
  }
  const path = contentUrl(attachment.url || attachment.path);
  if (attachment.kind === "image" || attachment.kind === "sticker") {
    const image = document.createElement("img");
    image.loading = "lazy";
    image.alt = attachment.kind === "sticker" ? "Sticker" : "Image";
    const thumbnail = attachment.thumbnail_url || attachment.thumbnail;
    const thumbnailPath = thumbnail ? contentUrl(thumbnail) : null;
    let showingThumbnail = Boolean(thumbnailPath && thumbnailPath !== path);
    image.dataset.fullSrc = path;
    if (showingThumbnail) {
      image.dataset.thumbnail = thumbnailPath;
      image.src = thumbnailPath;
      image.addEventListener("load", () => {
        if (showingThumbnail) {
          showingThumbnail = false;
          image.src = path;
        }
      });
      image.addEventListener("error", () => {
        if (showingThumbnail) {
          showingThumbnail = false;
          image.src = path;
        } else {
          wrapper.classList.add("missing");
        }
      });
    } else {
      image.src = path;
    }
    wrapper.append(image);
  } else if (attachment.kind === "video") {
    const video = document.createElement("video");
    video.controls = true;
    video.preload = "metadata";
    video.src = path;
    const poster = attachment.thumbnail_url || attachment.thumbnail;
    if (poster) video.poster = contentUrl(poster);
    wrapper.append(video);
  } else if (attachment.kind === "audio") {
    const audio = document.createElement("audio");
    audio.controls = true;
    audio.preload = "metadata";
    audio.src = path;
    wrapper.append(audio);
  } else {
    const documentBox = document.createElement("div");
    documentBox.className = "document";
    const mark = document.createElement("span");
    mark.className = "file-mark";
    mark.textContent = (attachment.path.split(".").pop() || "FILE").slice(0, 5).toUpperCase();
    const link = document.createElement("a");
    link.href = path;
    link.target = "_blank";
    link.rel = "noreferrer";
    link.textContent = attachment.path.split("/").pop();
    documentBox.append(mark, link);
    wrapper.append(documentBox);
  }
  return wrapper;
}

function renderReactions(reactions) {
  if (!reactions?.length) return null;
  const wrapper = document.createElement("div");
  wrapper.className = "reactions";
  for (const reaction of reactions) {
    const item = document.createElement("span");
    item.className = "reaction";
    item.title = reaction.name || reaction.id;
    item.textContent = `${reaction.emoji || "·"} ${reaction.name || reaction.id}`;
    wrapper.append(item);
  }
  return wrapper;
}

function renderMessage(message) {
  if (message.kind === "system") {
    const event = document.createElement("div");
    event.className = "message system-event";
    event.dataset.messageId = message.id;
    event.append(textElement(message.text || `System event (type ${message.raw_type ?? "unknown"})`));
    const time = document.createElement("span");
    time.className = "message-time";
    time.textContent = formatTime(message);
    event.append(time);
    return event;
  }

  const bubble = document.createElement("article");
  bubble.className = `message ${message.from_me ? "outgoing" : "incoming"}`;
  bubble.dataset.messageId = message.id;
  if (state.activeChat?.kind === "group" && !message.from_me) {
    const author = document.createElement("div");
    author.className = "message-author";
    author.textContent = message.sender_name || message.sender || "Unknown sender";
    bubble.append(author);
  }

  if (message.quote) {
    const quote = document.createElement("button");
    quote.type = "button";
    quote.className = "message-quote";
    quote.title = message.quote.target_id ? "Jump to quoted message" : "Quoted message is not available";
    const label = document.createElement("strong");
    label.textContent = "Quoted message";
    const quoted = document.createElement("span");
    quoted.textContent = message.quote.quoted_text || "Original message unavailable";
    quote.append(label, quoted);
    if (message.quote.target_id) quote.addEventListener("click", () => jumpToMessage(message.quote.target_id));
    bubble.append(quote);
  }

  if (message.kind === "deleted") {
    bubble.append(textElement(message.from_me ? "You deleted this message" : "This message was deleted", "deleted"));
  } else {
    const attachment = renderAttachment(message.attachment);
    if (attachment) bubble.append(attachment);
    if (message.text) bubble.append(textElement(message.text));
    if (!message.text && !attachment) {
      bubble.append(textElement(`Unsupported message type ${message.raw_type ?? "unknown"}`, "message-raw"));
    }
  }
  const time = document.createElement("span");
  time.className = "message-time";
  time.textContent = formatTime(message);
  bubble.append(time);
  const reactions = renderReactions(message.reactions);
  if (reactions) bubble.append(reactions);
  return bubble;
}

function renderChatRange(start, end, reset = true, items = state.messages, range = "full") {
  if (reset) clearViewport();
  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "list-empty";
    empty.textContent = state.query ? "No matching messages." : "This chat has no messages.";
    viewport.append(empty);
    if (range === "search") {
      state.searchStart = 0;
      state.searchEnd = 0;
    } else {
      state.messageStart = 0;
      state.messageEnd = 0;
    }
    return;
  }
  const fragment = document.createDocumentFragment();
  const lastDate = { value: "" };
  for (const message of items.slice(start, end)) {
    appendDate(fragment, message.timestamp, lastDate);
    fragment.append(renderMessage(message));
  }
  viewport.append(fragment);
  if (range === "search") {
    state.searchStart = start;
    state.searchEnd = end;
  } else {
    state.messageStart = start;
    state.messageEnd = end;
  }
}

function loadOlderChat() {
  const items = currentMessages();
  const searching = Boolean(state.query.trim());
  const rangeStart = searching ? state.searchStart : state.messageStart;
  if (rangeStart <= 0 || state.busy || !items.length) return;
  state.busy = true;
  const previousHeight = viewport.scrollHeight;
  const previousTop = viewport.scrollTop;
  const oldStart = rangeStart;
  const newStart = Math.max(0, oldStart - BATCH_SIZE);
  const older = items.slice(newStart, oldStart);
  const oldFirst = items[oldStart];
  if (older.length && oldFirst && formatDate(older.at(-1).timestamp) === formatDate(oldFirst.timestamp)) {
    removeDuplicateBoundaryDivider(oldFirst.timestamp);
  }
  const fragment = document.createDocumentFragment();
  const lastDate = { value: "" };
  for (const message of older) {
    appendDate(fragment, message.timestamp, lastDate);
    fragment.append(renderMessage(message));
  }
  viewport.prepend(fragment);
  if (searching) state.searchStart = newStart;
  else state.messageStart = newStart;
  viewport.scrollTop = previousTop + (viewport.scrollHeight - previousHeight);
  state.busy = false;
}

function jumpToMessage(messageId) {
  const index = state.messages.findIndex((message) => message.id === messageId);
  if (index < 0) return;
  clearQuery();
  const start = Math.max(0, Math.min(index - 100, state.messages.length - BATCH_SIZE));
  renderChatRange(start, Math.min(state.messages.length, start + BATCH_SIZE));
  requestAnimationFrame(() => document.querySelector(`[data-message-id="${CSS.escape(messageId)}"]`)?.scrollIntoView({ block: "center" }));
}

async function selectChat(chat, token = ++state.viewGeneration) {
  state.activeChat = chat;
  clearQuery();
  updateSearchContext();
  title.textContent = chat.name;
  meta.textContent = `${chat.kind} · ${chat.jid} · ${formatCount(chat.message_count)} messages`;

  if (state.loadedSource === state.source && state.loadedChatJid === chat.jid) {
    const range = fullChatRange();
    renderChatRange(range.start, range.end, true, state.messages, "full");
    viewport.scrollTop = range.start === 0 ? 0 : viewport.scrollHeight;
    setStatus(range.start ? `Showing loaded messages. Scroll upward for older messages.` : "");
    renderSidebar();
    return;
  }

  state.messages = [];
  state.messageStart = 0;
  state.messageEnd = 0;
  state.searchStart = 0;
  state.searchEnd = 0;
  state.loadedSource = null;
  state.loadedChatJid = null;
  setStatus("Loading selected chat…");
  renderSidebar();
  try {
    const response = await fetch(apiUrl("/api/chat", { source: state.source, jid: chat.jid }));
    if (token !== state.viewGeneration) return;
    if (!response.ok) throw new Error(`Chat request failed (${response.status})`);
    const data = await response.json();
    if (token !== state.viewGeneration) return;
    state.messages = data.messages || [];
    state.loadedSource = state.source;
    state.loadedChatJid = chat.jid;
    state.messageStart = Math.max(0, state.messages.length - BATCH_SIZE);
    renderChatRange(state.messageStart, state.messages.length, true, state.messages, "full");
    viewport.scrollTop = viewport.scrollHeight;
    setStatus(state.messageStart ? `Showing newest ${BATCH_SIZE} messages. Scroll upward for older messages.` : "");
  } catch (error) {
    if (token !== state.viewGeneration) return;
    showError(error.message || "Could not load chat.");
    setStatus("");
  }
}

function renderCall(call) {
  const row = document.createElement("div");
  row.className = `call-row ${call.from_me ? "outgoing" : "incoming"}`;
  row.setAttribute("role", "listitem");
  const icon = document.createElement("div");
  icon.className = "call-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.textContent = call.from_me ? "↗" : "↙";
  const body = document.createElement("div");
  const callTitle = document.createElement("div");
  callTitle.className = "call-title";
  callTitle.textContent = call.participant_name || call.participant || "Unknown participant";
  const detail = document.createElement("div");
  detail.className = "call-detail";
  detail.textContent = `${call.from_me ? "Outgoing" : "Incoming"} ${call.kind} call · ${call.status}`;
  body.append(callTitle, detail);
  const time = document.createElement("div");
  time.className = "call-time";
  time.textContent = `${formatDate(call.timestamp)}\n${formatTime(call)}`;
  row.append(icon, body, time);
  row.dataset.callId = call.id;
  return row;
}

function renderCallsRange(start, end, reset = true) {
  const items = currentCalls();
  if (reset) clearViewport();
  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "list-empty";
    empty.textContent = state.query ? "No matching calls." : "No calls in this source.";
    viewport.append(empty);
    state.callsStart = 0;
    return;
  }
  const fragment = document.createDocumentFragment();
  const lastDate = { value: "" };
  for (const call of items.slice(start, end)) {
    appendDate(fragment, call.timestamp, lastDate);
    fragment.append(renderCall(call));
  }
  viewport.append(fragment);
  state.callsStart = start;
}

function loadOlderCalls() {
  const items = currentCalls();
  if (state.callsStart <= 0 || state.busy || !items.length) return;
  state.busy = true;
  const previousHeight = viewport.scrollHeight;
  const previousTop = viewport.scrollTop;
  const oldStart = state.callsStart;
  const newStart = Math.max(0, oldStart - BATCH_SIZE);
  const older = items.slice(newStart, oldStart);
  const oldFirst = items[oldStart];
  if (older.length && oldFirst && formatDate(older.at(-1).timestamp) === formatDate(oldFirst.timestamp)) {
    removeDuplicateBoundaryDivider(oldFirst.timestamp);
  }
  const fragment = document.createDocumentFragment();
  const lastDate = { value: "" };
  for (const call of older) {
    appendDate(fragment, call.timestamp, lastDate);
    fragment.append(renderCall(call));
  }
  viewport.prepend(fragment);
  state.callsStart = newStart;
  viewport.scrollTop = previousTop + (viewport.scrollHeight - previousHeight);
  state.busy = false;
}

function focusCall(callId) {
  const items = currentCalls();
  const index = items.findIndex((call) => call.id === callId);
  if (index < 0) return;
  const start = Math.max(0, Math.min(index - 80, items.length - BATCH_SIZE));
  renderCallsRange(start, Math.min(items.length, start + BATCH_SIZE));
  requestAnimationFrame(() => document.querySelector(`[data-call-id="${CSS.escape(callId)}"]`)?.scrollIntoView({ block: "center" }));
}

async function loadCalls(token = ++state.viewGeneration) {
  if (state.callsLoadedFor === state.source) {
    title.textContent = "Calls";
    meta.textContent = `${formatCount(state.calls.length)} records`;
    renderCallsRange(Math.max(0, currentCalls().length - BATCH_SIZE), currentCalls().length);
    viewport.scrollTop = viewport.scrollHeight;
    setStatus(state.calls.length > BATCH_SIZE ? `Showing newest ${BATCH_SIZE} calls. Scroll upward for older records.` : "");
    renderSidebar();
    return;
  }
  setStatus("Loading calls…");
  try {
    const response = await fetch(apiUrl("/api/calls", { source: state.source }));
    if (token !== state.viewGeneration) return;
    if (!response.ok) throw new Error(`Calls request failed (${response.status})`);
    const data = await response.json();
    if (token !== state.viewGeneration) return;
    state.calls = data.calls || [];
    state.callsLoadedFor = state.source;
    title.textContent = "Calls";
    meta.textContent = `${formatCount(state.calls.length)} records`;
    renderCallsRange(Math.max(0, currentCalls().length - BATCH_SIZE), currentCalls().length);
    viewport.scrollTop = viewport.scrollHeight;
    setStatus(state.calls.length > BATCH_SIZE ? `Showing newest ${BATCH_SIZE} calls. Scroll upward for older records.` : "");
    renderSidebar();
  } catch (error) {
    if (token !== state.viewGeneration) return;
    showError(error.message || "Could not load calls.");
    setStatus("");
  }
}

function renderActiveView() {
  const token = ++state.viewGeneration;
  updateSearchContext();
  renderSidebar();
  if (state.tab === "calls") {
    loadCalls(token);
  } else if (state.activeChat) {
    selectChat(state.activeChat, token);
  } else {
    showChatEmpty();
  }
}

function applySearch() {
  if (state.tab === "chats" && state.activeChat && state.messages.length) {
    if (state.query.trim()) {
      const items = currentMessages();
      state.searchStart = Math.max(0, items.length - BATCH_SIZE);
      state.searchEnd = items.length;
      renderChatRange(state.searchStart, state.searchEnd, true, items, "search");
      viewport.scrollTop = viewport.scrollHeight;
      setStatus(`${formatCount(items.length)} matching messages`);
    } else {
      const range = fullChatRange();
      renderChatRange(range.start, range.end, true, state.messages, "full");
      viewport.scrollTop = viewport.scrollHeight;
      setStatus(state.messages.length > BATCH_SIZE ? `Showing newest ${BATCH_SIZE} messages. Scroll upward for older messages.` : "");
    }
  } else if (state.tab === "calls" && state.callsLoadedFor) {
    const items = currentCalls();
    renderCallsRange(Math.max(0, items.length - BATCH_SIZE), items.length);
    viewport.scrollTop = viewport.scrollHeight;
    setStatus(state.query ? `${formatCount(items.length)} matching calls` : (state.calls.length > BATCH_SIZE ? `Showing newest ${BATCH_SIZE} calls. Scroll upward for older records.` : ""));
    renderSidebar();
  } else {
    renderSidebar();
  }
}

function switchTab(tab) {
  if (state.tab === tab) return;
  state.tab = tab;
  clearQuery();
  document.querySelectorAll(".tab").forEach((button) => {
    const active = button.dataset.tab === tab;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
  });
  renderActiveView();
}

sourceSelect.addEventListener("change", () => {
  state.source = sourceSelect.value;
  state.activeChat = null;
  state.messages = [];
  state.messageStart = 0;
  state.messageEnd = 0;
  state.searchStart = 0;
  state.searchEnd = 0;
  state.loadedSource = null;
  state.loadedChatJid = null;
  state.calls = [];
  state.callsLoadedFor = null;
  clearQuery();
  renderActiveView();
});

searchInput.addEventListener("input", () => {
  state.query = searchInput.value;
  state.searchStart = 0;
  state.searchEnd = 0;
  applySearch();
});

document.addEventListener("keydown", (event) => {
  const typing = ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName);
  if (event.key === "/" && !typing) {
    event.preventDefault();
    searchInput.focus();
  } else if (event.key === "Escape" && document.activeElement === searchInput && searchInput.value) {
    clearQuery();
    applySearch();
  }
});

document.querySelectorAll(".tab").forEach((button) => button.addEventListener("click", () => switchTab(button.dataset.tab)));

viewport.addEventListener("scroll", () => {
  if (viewport.scrollTop > 100) return;
  if (state.tab === "chats") loadOlderChat();
  else loadOlderCalls();
});

async function boot() {
  try {
    const response = await fetch(INDEX_URL);
    if (!response.ok) throw new Error(`Index request failed (${response.status})`);
    state.index = await response.json();
    state.source = sourceList()[0]?.id || null;
    renderSources();
    updateSearchContext();
    renderSidebar();
  } catch (error) {
    showError(`${error.message || "Could not load archive index."} Run the indexer first.`);
  }
}

boot();
