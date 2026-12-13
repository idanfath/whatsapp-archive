import { $, h, icon, clock, fullDate, file } from "./util.js";
import { nameOf, phoneOf, isMe, store } from "./store.js";
import { personAvatar } from "./message.js";
import { stopAudio } from "./player.js";

const lightbox = $("#lightbox");
const popup = $("#popup");
for (const dialog of [lightbox, popup]) {
  dialog.addEventListener("click", (event) => { if (event.target === dialog || event.target.classList.contains("stage")) dialog.close(); });
}
lightbox.addEventListener("close", () => lightbox.replaceChildren());

/** `gallery` returns [{media, t, p, me, message}] at the moment of opening. */
export function openLightbox(gallery, id) {
  const items = gallery().filter(({ media }) => media.ok || media.thumb);
  let index = items.findIndex(({ media }) => media.id === id);
  if (index < 0) return;
  stopAudio();
  const draw = () => {
    const { media, t, p, me, message, jump } = items[index];
    const playable = media.ok && media.kind !== "image";
    const view = playable
      ? h("video", { src: file("media", media.id), controls: media.kind !== "gif", autoplay: true, loop: media.kind === "gif", poster: media.thumb ? file("thumb", media.id) : "" })
      : h("img", { src: media.ok ? file("media", media.id) : file("thumb", media.id), alt: media.kind === "image" ? "Photo" : "Video preview", class: media.ok ? "" : "preview" });
    const step = (by) => { index += by; draw(); };
    lightbox.replaceChildren(...[
      h("header", {}, h("span", { class: "lightbox-title" }, h("strong", {}, me ? "You" : nameOf(p)), h("small", {}, `${fullDate(t)}, ${clock(t)}`)),
        jump && h("button", { class: "icon-button", type: "button", title: "Show in chat", ariaLabel: "Show in chat", onclick: () => { lightbox.close(); jump(message); } }, icon("chat")),
        media.ok && h("a", { class: "icon-button", href: file("media", media.id, true), title: "Download", ariaLabel: "Download" }, icon("download")),
        h("button", { class: "icon-button", type: "button", title: "Close", ariaLabel: "Close", onclick: () => lightbox.close() }, icon("close"))),
      h("div", { class: "stage" }, view),
      !media.ok && h("p", { class: "lightbox-note" }, "Only this small preview is in the backup"),
      h("button", { class: "step previous", type: "button", ariaLabel: "Previous", disabled: index === 0, onclick: () => step(-1) }, icon("left")),
      h("button", { class: "step next", type: "button", ariaLabel: "Next", disabled: index === items.length - 1, onclick: () => step(1) }, icon("right")),
    ].filter(Boolean));
  };
  lightbox.onkeydown = (event) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (by && items[index + by]) { event.preventDefault(); index += by; draw(); }
  };
  draw();
  lightbox.showModal();
}

export function personRow(person, trailing) {
  const named = !isMe(person) && store.people[person]?.[0];
  return h("button", { class: "person-row", type: "button", data: { person: person ?? store.me } }, personAvatar(person ?? store.me),
    h("span", {}, h("strong", {}, nameOf(person)), named && h("small", {}, phoneOf(person))), trailing);
}

export function openPopup(title, content) {
  popup.setAttribute("aria-label", title);
  popup.replaceChildren(h("header", {}, h("h2", {}, title), h("button", { class: "icon-button", type: "button", ariaLabel: "Close", onclick: () => popup.close() }, icon("close"))),
    h("div", { class: "popup-body" }, content));
  if (!popup.open) popup.showModal();
}
export const closePopup = () => popup.close();
