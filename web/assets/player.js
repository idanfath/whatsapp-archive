import { h, icon, duration, file } from "./util.js";

/** One shared audio element, so a note keeps playing while its bubble is redrawn. */
const audio = new Audio();
let current = null;

function refresh() {
  if (!current) return;
  const { root, total } = current;
  const length = Number.isFinite(audio.duration) ? audio.duration : total || 0;
  root.style.setProperty("--progress", length ? audio.currentTime / length : 0);
  root.querySelector(".voice-play").replaceChildren(icon(audio.paused ? "play" : "pause"));
  root.querySelector(".voice-play").ariaLabel = audio.paused ? "Play" : "Pause";
  root.querySelector(".voice-time").textContent = duration(audio.currentTime || length);
  root.classList.toggle("playing", !audio.paused);
  const bars = root.querySelectorAll(".wave i");
  const played = Math.round((length ? audio.currentTime / length : 0) * bars.length);
  bars.forEach((bar, index) => bar.classList.toggle("played", index < played));
}
for (const event of ["play", "pause", "timeupdate", "loadedmetadata"]) audio.addEventListener(event, refresh);
audio.addEventListener("ended", () => {
  audio.currentTime = 0;
  const notes = [...document.querySelectorAll(".messages .voice[data-voice]")];
  const next = notes[notes.indexOf(current?.root) + 1];
  refresh();
  next?.querySelector(".voice-play").click();
});
audio.addEventListener("error", () => {
  if (current) current.root.querySelector(".voice-time").textContent = "Can't play";
});

export function stopAudio() {
  audio.pause();
}

export function voice(media) {
  const heights = media.wave ? [...atob(media.wave)].map((c) => c.charCodeAt(0)) : null;
  const root = h("div", { class: `voice ${heights ? "" : "plain"}`, data: media.wave ? { voice: media.id } : {} });
  const start = () => {
    if (current?.root === root) return;
    const previous = current;
    audio.pause();
    if (previous) {
      previous.root.classList.remove("playing");
      previous.root.querySelector(".voice-play").replaceChildren(icon("play"));
    }
    current = { root, total: media.dur };
    audio.src = file("media", media.id);
    audio.playbackRate = Number(speed.dataset.rate);
  };
  const play = h("button", { class: "voice-play", type: "button", ariaLabel: "Play", onclick: () => {
    start();
    if (audio.paused) audio.play().catch(() => {});
    else audio.pause();
  } }, icon("play"));
  const track = h("button", { class: "wave", type: "button", ariaLabel: "Seek", onclick: (event) => {
    start();
    const box = track.getBoundingClientRect();
    const ratio = event.clientX ? (event.clientX - box.left) / box.width : 0;
    const seek = () => { audio.currentTime = ratio * (Number.isFinite(audio.duration) ? audio.duration : media.dur || 0); };
    if (audio.readyState) seek();
    else audio.addEventListener("loadedmetadata", seek, { once: true });
    audio.play().catch(() => {});
  } }, heights ? heights.map((value) => h("i", { css: { height: `${Math.max(10, value)}%` } })) : h("span", { class: "bar" }));
  const speed = h("button", { class: "voice-speed", type: "button", ariaLabel: "Playback speed", data: { rate: "1" }, onclick: () => {
    speed.dataset.rate = { 1: "1.5", 1.5: "2", 2: "1" }[speed.dataset.rate];
    speed.textContent = `${speed.dataset.rate}×`;
    if (current?.root === root) audio.playbackRate = Number(speed.dataset.rate);
  } }, "1×");
  root.append(play, h("div", { class: "voice-body" }, track, h("span", { class: "voice-time" }, duration(media.dur))), speed);
  return root;
}
