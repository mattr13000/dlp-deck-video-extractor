// Bind the shared video surface and control bar to the active media element.
import { $ } from "../core/dom.js";
import { fmtTime } from "../core/format.js";
import { onLangChange, t } from "../i18n/i18n.js";
import { createSeekPreview } from "./seek-preview.js";

export function seekBy(time, duration, offset) {
  if (Number.isFinite(duration) && duration > 0) return Math.max(0, Math.min(duration, time + offset));
}

export function positionAt(x, left, width, duration) {
  if (width > 0) return seekBy(0, duration, (x - left) / width * duration);
}

export function initVideoControls(toggle, ignoreClick) {
  const surface = $("#pl-media");
  const video = $("#pl-video");
  const bar = $("#pl-controls");
  const position = $("#pl-position");
  const elapsed = $("#pl-time");
  const play = $("#pl-toggle");
  const volume = $("#pl-volume");
  const mute = $("#pl-mute");
  const speed = $("#pl-speed");
  const fullscreen = $("#pl-fullscreen");
  const pip = $("#pl-pip");
  const label = $("#pl-preview");
  const previewTime = $("#pl-preview-time");
  const preview = createSeekPreview(label, $("#pl-picture"));
  let idleTimer;
  let clickTimer;

  function update() {
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const time = fmtTime(video.currentTime);
    position.disabled = !duration;
    position.max = duration;
    position.value = video.currentTime;
    position.setAttribute("aria-valuetext", time);
    elapsed.textContent = time + " / " + fmtTime(duration);
    play.textContent = t(video.paused ? "play" : "player_pause");
    mute.setAttribute("aria-pressed", String(video.muted));
    volume.value = video.volume;
    speed.value = video.playbackRate;
    fullscreen.setAttribute("aria-pressed", String(document.fullscreenElement === surface));
    pip.setAttribute("aria-pressed", String(document.pictureInPictureElement === video));
  }

  function reveal() {
    clearTimeout(idleTimer);
    surface.classList.remove("controls-idle");
    if (document.fullscreenElement !== surface) return;
    idleTimer = setTimeout(() => {
      if (bar.querySelector(":focus-visible")) return;
      preview.leave();
      surface.classList.add("controls-idle");
    }, 2500);
  }

  function toggleFullscreen() {
    if (video.hidden) return;
    if (document.fullscreenElement === surface) {
      document.exitFullscreen()?.catch(() => {});
    } else {
      surface.requestFullscreen?.().catch(() => {});
    }
  }

  position.oninput = () => { video.currentTime = Number(position.value); };
  volume.oninput = () => { video.volume = Number(volume.value); };
  speed.onchange = () => { video.playbackRate = Number(speed.value); };
  mute.onclick = () => { video.muted = !video.muted; };
  play.onclick = toggle;
  fullscreen.onclick = toggleFullscreen;
  fullscreen.hidden = !document.fullscreenEnabled;
  pip.hidden = !document.pictureInPictureEnabled;
  pip.onclick = () => {
    const change = document.pictureInPictureElement ? document.exitPictureInPicture() : video.requestPictureInPicture();
    change.catch(() => {});
  };

  position.onpointermove = event => {
    const bounds = position.getBoundingClientRect();
    const time = positionAt(event.clientX, bounds.left, bounds.width, video.duration);
    if (time === undefined) return;
    label.style.setProperty("--preview-x", (event.clientX - bar.getBoundingClientRect().left) + "px");
    previewTime.textContent = fmtTime(time);
    preview.show(video.currentSrc || video.src, time);
  };
  position.onpointerleave = preview.leave;
  surface.onpointermove = reveal;
  bar.onpointerleave = reveal;
  bar.onfocusout = reveal;
  video.onclick = event => {
    if (ignoreClick() || event.detail > 1) return;
    clearTimeout(clickTimer);
    clickTimer = setTimeout(() => { if (!ignoreClick()) toggle(); }, 250);
  };
  video.ondblclick = () => {
    clearTimeout(clickTimer);
    if (!ignoreClick()) toggleFullscreen();
  };
  for (const event of ["loadedmetadata", "durationchange", "timeupdate", "play", "pause", "volumechange",
    "ratechange", "enterpictureinpicture", "leavepictureinpicture"]) video.addEventListener(event, update);
  document.addEventListener("fullscreenchange", () => {
    reveal();
    update();
  });
  onLangChange(update);

  return {
    update, reveal, toggleFullscreen,
    release() {
      clearTimeout(clickTimer);
      clearTimeout(idleTimer);
      surface.classList.remove("controls-idle");
      preview.release();
    },
  };
}
