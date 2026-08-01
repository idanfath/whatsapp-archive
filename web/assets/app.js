const INDEX_URL = "/content/archive_index.json";
const BATCH_SIZE = 300;

const state = {
  index: null,
  source: null,
  tab: "chats",
  globalQuery: "",
  globalResults: [],
  globalNextOffset: null,
  globalLoading: false,
  globalError: "",
  activeGlobalMessageId: null,
  globalSearchGeneration: 0,
  localQuery: "",
  localMatches: [],
  activeMatch: -1,
  callQuery: "",
  activeChat: null,
  messages: [],
  messageStart: 0,
  messageEnd: 0,
  loadedSource: null,
  loadedChatJid: null,
  calls: [],
  callsStart: 0,
  callsLoadedFor: null,
  chatScrollAnchor: null,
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
const localControls = document.querySelector("#local-search-controls");
const localInput = document.querySelector("#local-search");
const localCount = document.querySelector("#local-search-count");
const localPrevious = document.querySelector("#local-search-prev");
const localNext = document.querySelector("#local-search-next");
const localClear = document.querySelector("#local-search-clear");
let globalSearchTimer = null;
let globalSearchController = null;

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

function clearGlobalSearch() {
  clearTimeout(globalSearchTimer);
  globalSearchController?.abort();
  state.globalSearchGeneration += 1;
  state.globalQuery = "";
  state.globalResults = [];
  state.globalNextOffset = null;
  state.globalLoading = false;
  state.globalError = "";
  state.activeGlobalMessageId = null;
  if (state.tab === "chats") searchInput.value = "";
}

function clearCallSearch() {
  state.callQuery = "";
  if (state.tab === "calls") searchInput.value = "";
}

function updateSearchContext() {
  searchInput.placeholder = state.tab === "calls" ? "Search calls" : "Search all messages";
  searchInput.value = state.tab === "calls" ? state.callQuery : state.globalQuery;
  localControls.hidden = state.tab !== "chats" || !state.activeChat;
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
  const needle = state.callQuery.trim().toLocaleLowerCase();
  return needle ? state.calls.filter((call) => callMatches(call, needle)) : state.calls;
}

function appendHighlighted(element, value, query) {
  const text = escapeText(value);
  const needle = query.trim();
  if (!needle) {
    element.textContent = text;
    return;
  }
  const haystack = text.toLocaleLowerCase();
  const loweredNeedle = needle.toLocaleLowerCase();
  let cursor = 0;
  while (cursor < text.length) {
    const match = haystack.indexOf(loweredNeedle, cursor);
    if (match < 0) {
      element.append(document.createTextNode(text.slice(cursor)));
      break;
    }
    if (match > cursor) element.append(document.createTextNode(text.slice(cursor, match)));
    const mark = document.createElement("mark");
    mark.textContent = text.slice(match, match + needle.length);
    element.append(mark);
    cursor = match + needle.length;
  }
  if (!text) element.textContent = "";
}

function renderGlobalResult(result) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `search-result${state.activeGlobalMessageId === result.message_id ? " active" : ""}`;
  button.setAttribute("role", "listitem");
  const heading = document.createElement("span");
  heading.className = "search-result-heading";
  const chat = document.createElement("strong");
  chat.textContent = result.chat_name;
  const time = document.createElement("time");
  time.textContent = result.timestamp == null ? "" : formatDate(result.timestamp);
  heading.append(chat, time);
  const detail = document.createElement("small");
  appendHighlighted(detail, [result.sender_name || result.sender, formatTime(result)].filter(Boolean).join(" · "), state.globalQuery);
  const preview = document.createElement("span");
  preview.className = "search-result-preview";
  appendHighlighted(preview, result.preview || "Message", state.globalQuery);
  button.append(heading, detail, preview);
  button.addEventListener("click", () => openGlobalResult(result));
  return button;
}

function renderSidebar() {
  sidebarList.replaceChildren();
  const source = selectedSource();
  if (!source) return;
  if (state.tab === "chats") {
    const query = state.globalQuery.trim();
    if (query) {
      if (query.length < 3) {
        const guidance = document.createElement("div");
        guidance.className = "list-empty search-guidance";
        guidance.textContent = `Type ${3 - query.length} more character${query.length === 2 ? "" : "s"} to search the archive.`;
        sidebarList.append(guidance);
        return;
      }
      if (state.globalLoading && !state.globalResults.length) {
        const loading = document.createElement("div");
        loading.className = "list-note";
        loading.textContent = "Searching messages…";
        sidebarList.append(loading);
        return;
      }
      if (state.globalError) {
        const error = document.createElement("div");
        error.className = "list-empty search-error";
        error.textContent = state.globalError;
        sidebarList.append(error);
        return;
      }
      if (!state.globalResults.length) {
        const empty = document.createElement("div");
        empty.className = "list-empty";
        empty.textContent = "No matching messages.";
        sidebarList.append(empty);
        return;
      }
      for (const result of state.globalResults) sidebarList.append(renderGlobalResult(result));
      if (state.globalNextOffset != null) {
        const loadMore = document.createElement("button");
        loadMore.type = "button";
        loadMore.className = "load-results";
        loadMore.textContent = state.globalLoading ? "Loading…" : "Load older results";
        loadMore.disabled = state.globalLoading;
        loadMore.addEventListener("click", () => runGlobalSearch({ append: true }));
        sidebarList.append(loadMore);
      }
      return;
    }
    for (const chat of source.chats) {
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

function textElement(text, className = "message-body", query = state.localQuery) {
  const element = document.createElement("div");
  element.className = className;
  appendHighlighted(element, text, query);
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
  const selectedMessage = state.activeMatch >= 0
    ? state.messages[state.localMatches[state.activeMatch]]?.id
    : null;
  if (message.kind === "system") {
    const event = document.createElement("div");
    event.className = `message system-event${message.id === selectedMessage ? " search-current" : ""}`;
    event.dataset.messageId = message.id;
    event.append(textElement(message.text || `System event (type ${message.raw_type ?? "unknown"})`));
    const time = document.createElement("span");
    time.className = "message-time";
    time.textContent = formatTime(message);
    event.append(time);
    return event;
  }

  const bubble = document.createElement("article");
  bubble.className = `message ${message.from_me ? "outgoing" : "incoming"}${message.id === selectedMessage ? " search-current" : ""}`;
  bubble.dataset.messageId = message.id;
  if (state.activeChat?.kind === "group" && !message.from_me) {
    const author = document.createElement("div");
    author.className = "message-author";
    appendHighlighted(author, message.sender_name || message.sender || "Unknown sender", state.localQuery);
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
    appendHighlighted(quoted, message.quote.quoted_text || "Original message unavailable", state.localQuery);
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

function renderChatRange(start, end, reset = true) {
  if (reset) clearViewport();
  if (!state.messages.length) {
    const empty = document.createElement("div");
    empty.className = "list-empty";
    empty.textContent = "This chat has no messages.";
    viewport.append(empty);
    state.messageStart = 0;
    state.messageEnd = 0;
    return;
  }
  const fragment = document.createDocumentFragment();
  const lastDate = { value: "" };
  for (const message of state.messages.slice(start, end)) {
    appendDate(fragment, message.timestamp, lastDate);
    fragment.append(renderMessage(message));
  }
  viewport.append(fragment);
  state.messageStart = start;
  state.messageEnd = end;
}

function loadOlderChat() {
  const rangeStart = state.messageStart;
  if (rangeStart <= 0 || state.busy || !state.messages.length) return;
  state.busy = true;
  const previousHeight = viewport.scrollHeight;
  const previousTop = viewport.scrollTop;
  const oldStart = rangeStart;
  const newStart = Math.max(0, oldStart - BATCH_SIZE);
  const older = state.messages.slice(newStart, oldStart);
  const oldFirst = state.messages[oldStart];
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
  state.messageStart = newStart;
  viewport.scrollTop = previousTop + (viewport.scrollHeight - previousHeight);
  state.busy = false;
}

function visibleMessageAnchor() {
  const viewportTop = viewport.getBoundingClientRect().top;
  const rows = [...viewport.querySelectorAll("[data-message-id]")];
  const row = rows.find((item) => item.getBoundingClientRect().bottom >= viewportTop + 1) || rows.at(-1);
  if (!row) return null;
  return {
    id: row.dataset.messageId,
    offset: row.getBoundingClientRect().top - viewportTop,
  };
}

function restoreMessageAnchor(anchor) {
  if (!anchor) return;
  requestAnimationFrame(() => {
    const row = viewport.querySelector(`[data-message-id="${CSS.escape(anchor.id)}"]`);
    if (!row) return;
    viewport.scrollTop += row.getBoundingClientRect().top - viewport.getBoundingClientRect().top - anchor.offset;
  });
}

function topVisibleMessageIndex() {
  const anchor = visibleMessageAnchor();
  const index = anchor ? state.messages.findIndex((message) => message.id === anchor.id) : -1;
  return index >= 0 ? index : state.messageStart;
}

function updateLocalControls() {
  localControls.hidden = state.tab !== "chats" || !state.activeChat;
  const total = state.localMatches.length;
  localCount.textContent = total && state.activeMatch >= 0 ? `${state.activeMatch + 1} / ${total}` : `0 / ${total}`;
  localPrevious.disabled = state.activeMatch <= 0;
  localNext.disabled = state.activeMatch < 0 || state.activeMatch >= total - 1;
  localClear.disabled = !state.localQuery;
}

function showLocalMatch(position, { scroll = true } = {}) {
  if (!state.localMatches.length) {
    state.activeMatch = -1;
    const anchor = visibleMessageAnchor();
    const range = fullChatRange();
    renderChatRange(range.start, range.end);
    restoreMessageAnchor(anchor);
    updateLocalControls();
    return;
  }
  state.activeMatch = Math.max(0, Math.min(position, state.localMatches.length - 1));
  const targetIndex = state.localMatches[state.activeMatch];
  const target = state.messages[targetIndex];
  let { start, end } = fullChatRange();
  if (targetIndex < start || targetIndex >= end) {
    start = Math.max(0, Math.min(targetIndex - Math.floor(BATCH_SIZE / 2), state.messages.length - BATCH_SIZE));
    end = Math.min(state.messages.length, start + BATCH_SIZE);
  }
  renderChatRange(start, end);
  updateLocalControls();
  if (scroll) {
    requestAnimationFrame(() => {
      viewport.querySelector(`[data-message-id="${CSS.escape(target.id)}"]`)?.scrollIntoView({ block: "center" });
    });
  }
}

function applyLocalSearch({ preferredMessageId = null } = {}) {
  const query = state.localQuery.trim();
  const anchorIndex = topVisibleMessageIndex();
  state.localMatches = query
    ? state.messages.map((message, index) => messageMatches(message, query.toLocaleLowerCase()) ? index : -1).filter((index) => index >= 0)
    : [];
  if (!query) {
    state.activeMatch = -1;
    showLocalMatch(-1, { scroll: false });
    return;
  }
  let position = preferredMessageId
    ? state.localMatches.findIndex((index) => state.messages[index].id === preferredMessageId)
    : -1;
  if (position < 0) {
    position = state.localMatches.findLastIndex((index) => index <= anchorIndex);
    if (position < 0 && state.localMatches.length) position = 0;
  }
  showLocalMatch(position);
}

function seedLocalSearch(query, messageId) {
  state.localQuery = query;
  localInput.value = query;
  applyLocalSearch({ preferredMessageId: messageId });
  setStatus("");
}

function clearLocalSearch({ preservePosition = true } = {}) {
  const anchor = preservePosition ? visibleMessageAnchor() : null;
  state.localQuery = "";
  state.localMatches = [];
  state.activeMatch = -1;
  localInput.value = "";
  if (state.messages.length && state.tab === "chats") {
    const range = fullChatRange();
    renderChatRange(range.start, range.end);
    restoreMessageAnchor(anchor);
  }
  updateLocalControls();
}

async function runGlobalSearch({ append = false } = {}) {
  const query = state.globalQuery.trim();
  if (query.length < 3) return;
  const generation = state.globalSearchGeneration;
  const offset = append ? state.globalNextOffset : 0;
  if (append && offset == null) return;
  globalSearchController?.abort();
  globalSearchController = new AbortController();
  state.globalLoading = true;
  state.globalError = "";
  renderSidebar();
  try {
    const response = await fetch(apiUrl("/api/search", { source: state.source, q: query, limit: 100, offset }), {
      signal: globalSearchController.signal,
    });
    if (generation !== state.globalSearchGeneration || query !== state.globalQuery.trim()) return;
    if (!response.ok) throw new Error(response.status === 503 ? "Search index unavailable. Run the indexer again." : `Search failed (${response.status}).`);
    const data = await response.json();
    state.globalResults = append ? [...state.globalResults, ...(data.results || [])] : (data.results || []);
    state.globalNextOffset = data.next_offset;
  } catch (error) {
    if (error.name !== "AbortError" && generation === state.globalSearchGeneration) {
      state.globalError = error.message || "Could not search the archive.";
    }
  } finally {
    if (generation === state.globalSearchGeneration) {
      state.globalLoading = false;
      renderSidebar();
    }
  }
}

function scheduleGlobalSearch() {
  clearTimeout(globalSearchTimer);
  globalSearchController?.abort();
  state.globalSearchGeneration += 1;
  state.globalResults = [];
  state.globalNextOffset = null;
  state.globalError = "";
  state.globalLoading = false;
  state.activeGlobalMessageId = null;
  renderSidebar();
  if (state.globalQuery.trim().length >= 3) {
    const generation = state.globalSearchGeneration;
    globalSearchTimer = setTimeout(() => {
      if (generation === state.globalSearchGeneration) runGlobalSearch();
    }, 250);
  }
}

function openGlobalResult(result) {
  const chat = selectedSource()?.chats.find((item) => item.jid === result.jid);
  if (!chat) return;
  state.activeGlobalMessageId = result.message_id;
  renderSidebar();
  selectChat(chat, { searchQuery: state.globalQuery.trim(), messageId: result.message_id });
}

function jumpToMessage(messageId) {
  const index = state.messages.findIndex((message) => message.id === messageId);
  if (index < 0) return;
  clearLocalSearch({ preservePosition: false });
  const start = Math.max(0, Math.min(index - 100, state.messages.length - BATCH_SIZE));
  renderChatRange(start, Math.min(state.messages.length, start + BATCH_SIZE));
  requestAnimationFrame(() => document.querySelector(`[data-message-id="${CSS.escape(messageId)}"]`)?.scrollIntoView({ block: "center" }));
}

async function selectChat(chat, options = {}) {
  const token = ++state.viewGeneration;
  const changingChat = state.loadedSource !== state.source || state.loadedChatJid !== chat.jid;
  if (changingChat) state.chatScrollAnchor = null;
  state.activeChat = chat;
  if (!options.searchQuery) clearLocalSearch({ preservePosition: false });
  updateSearchContext();
  title.textContent = chat.name;
  meta.textContent = `${chat.kind} · ${chat.jid} · ${formatCount(chat.message_count)} messages`;

  if (!changingChat) {
    if (options.searchQuery) {
      seedLocalSearch(options.searchQuery, options.messageId);
      renderSidebar();
      return;
    }
    const range = fullChatRange();
    renderChatRange(range.start, range.end);
    viewport.scrollTop = range.start === 0 ? 0 : viewport.scrollHeight;
    setStatus(range.start ? `Showing loaded messages. Scroll upward for older messages.` : "");
    renderSidebar();
    return;
  }

  state.messages = [];
  state.messageStart = 0;
  state.messageEnd = 0;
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
    if (options.searchQuery) {
      seedLocalSearch(options.searchQuery, options.messageId);
    } else {
      renderChatRange(state.messageStart, state.messages.length);
      viewport.scrollTop = viewport.scrollHeight;
      setStatus(state.messageStart ? `Showing newest ${BATCH_SIZE} messages. Scroll upward for older messages.` : "");
    }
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
    empty.textContent = state.callQuery ? "No matching calls." : "No calls in this source.";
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
  updateSearchContext();
  renderSidebar();
  if (state.tab === "calls") {
    loadCalls();
  } else if (state.activeChat) {
    title.textContent = state.activeChat.name;
    meta.textContent = `${state.activeChat.kind} · ${state.activeChat.jid} · ${formatCount(state.activeChat.message_count)} messages`;
    updateLocalControls();
    if (state.loadedSource === state.source && state.loadedChatJid === state.activeChat.jid) {
      const range = fullChatRange();
      renderChatRange(range.start, range.end);
      if (state.localQuery && state.activeMatch >= 0) showLocalMatch(state.activeMatch);
      else restoreMessageAnchor(state.chatScrollAnchor);
    } else {
      selectChat(state.activeChat);
    }
  } else {
    showChatEmpty();
  }
}

function applyCallSearch() {
  if (!state.callsLoadedFor) return renderSidebar();
  const items = currentCalls();
  renderCallsRange(Math.max(0, items.length - BATCH_SIZE), items.length);
  viewport.scrollTop = viewport.scrollHeight;
  setStatus(state.callQuery ? `${formatCount(items.length)} matching calls` : (state.calls.length > BATCH_SIZE ? `Showing newest ${BATCH_SIZE} calls. Scroll upward for older records.` : ""));
  renderSidebar();
}

function switchTab(tab) {
  if (state.tab === tab) return;
  if (state.tab === "chats" && state.activeChat) state.chatScrollAnchor = visibleMessageAnchor();
  state.tab = tab;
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
  state.loadedSource = null;
  state.loadedChatJid = null;
  state.calls = [];
  state.callsLoadedFor = null;
  state.chatScrollAnchor = null;
  clearGlobalSearch();
  clearLocalSearch({ preservePosition: false });
  clearCallSearch();
  renderActiveView();
});

searchInput.addEventListener("input", () => {
  if (state.tab === "calls") {
    state.callQuery = searchInput.value;
    applyCallSearch();
  } else {
    state.globalQuery = searchInput.value;
    scheduleGlobalSearch();
  }
});

localInput.addEventListener("input", () => {
  state.localQuery = localInput.value;
  applyLocalSearch();
});
localInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    showLocalMatch(state.activeMatch + (event.shiftKey ? -1 : 1));
  } else if (event.key === "Escape" && state.localQuery) {
    event.preventDefault();
    clearLocalSearch();
  }
});
localPrevious.addEventListener("click", () => showLocalMatch(state.activeMatch - 1));
localNext.addEventListener("click", () => showLocalMatch(state.activeMatch + 1));
localClear.addEventListener("click", () => {
  clearLocalSearch();
  localInput.focus();
});

document.addEventListener("keydown", (event) => {
  const typing = ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName);
  if (event.key === "/" && !typing) {
    event.preventDefault();
    searchInput.focus();
  } else if (event.key === "Escape" && document.activeElement === searchInput && searchInput.value) {
    if (state.tab === "calls") {
      clearCallSearch();
      applyCallSearch();
    } else {
      clearGlobalSearch();
      renderSidebar();
    }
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
