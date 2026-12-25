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

// Focus owner                 Left/Right   Up/Down   Space       K/M/F/Shift+N/P/Escape
// Playback surface            Seek         Page      Playback    Player
// Position                    Seek         Range     Playback    Player
// Volume, speed               Native       Native    Native      Player
// Bar buttons, file list      Seek         Page      Button      Player
// Editing, choices, menus, tabs Native       Native    Native      Native
// Native audio                Native       Native    Native      Native
export function ownsPlaybackKey(target, key) {
  if (target.closest("#pl-volume, #pl-speed")) return key.startsWith("Arrow") || key === " ";
  if (target.closest("#pl-position")) return false;
  return Boolean(target.closest(
    'audio, input, textarea, select, [contenteditable], [role="tablist"], [role="menu"], [popover]',
  ));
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
  const preview = createSeekPreview(label, $("#pl-picture"), time => { previewTime.textContent = fmtTime(time); });
  let idleTimer;
  let drag;
  let seekPointer;
  let mouseControl;
  let speedPressed = false;
  const openList = window.CSS?.supports("selector(:open)") ? ":open" : ":focus";

  // Move focus before a focused control becomes unavailable.
  function handOff(control) {
    if (control.contains(document.activeElement)) surface.focus({ preventScroll: true });
  }

  function update() {
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const time = fmtTime(video.currentTime);
    if (!duration) handOff(position);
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

  // Hiding the bar moves the focus, which would close the list of speeds.
  function isInUse() {
    return mouseControl || (speedPressed ? speed.matches(openList) : bar.querySelector(":focus-visible"));
  }

  function reveal() {
    clearTimeout(idleTimer);
    surface.classList.remove("controls-idle");
    if (video.hidden || video.paused || drag) return;
    idleTimer = setTimeout(() => {
      if (video.paused) return;
      if (isInUse()) {
        reveal();
        return;
      }
      handOff(bar);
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
  speed.onchange = () => {
    video.playbackRate = Number(speed.value);
    if (speedPressed) handOff(speed);
  };
  speed.onpointerdown = () => { speedPressed = true; };
  speed.onblur = () => { speedPressed = false; };
  mute.onclick = () => { video.muted = !video.muted; };
  play.onclick = toggle;
  fullscreen.onclick = toggleFullscreen;
  fullscreen.hidden = !document.fullscreenEnabled;
  pip.hidden = !document.pictureInPictureEnabled;
  pip.onclick = () => {
    const change = document.pictureInPictureElement ? document.exitPictureInPicture() : video.requestPictureInPicture();
    change.catch(() => {});
  };

  function pointerTime(event) {
    const bounds = position.getBoundingClientRect();
    return positionAt(event.clientX, bounds.left, bounds.width, video.duration);
  }

  function startDrag(event, pointerId) {
    const time = pointerTime(event);
    if (event.button !== 0 || drag || time === undefined) return;
    event.preventDefault();
    surface.focus({ preventScroll: true });
    drag = { id: pointerId, playing: !video.paused };
    video.pause();
    video.currentTime = time;
  }
  position.onpointerdown = event => {
    if (event.button !== 0 || drag) return;
    seekPointer = event.pointerId;
    position.setPointerCapture(seekPointer);
    if (event.pointerType !== "mouse") startDrag(event, seekPointer);
  };
  position.onmousedown = event => {
    // Mouse events carry the browser's click count, including after the page moves.
    if (ignoreClick(event)) {
      event.preventDefault();
    } else {
      startDrag(event, seekPointer);
    }
  };
  position.onpointermove = event => {
    const time = pointerTime(event);
    if (time === undefined) return;
    label.style.setProperty("--preview-x", (event.clientX - bar.getBoundingClientRect().left) + "px");
    preview.show(video.currentSrc || video.src, time);
  };
  function finishDrag(event) {
    if (drag?.id !== event.pointerId) return;
    const { playing } = drag;
    drag = undefined;
    if (playing) {
      // Resume just before the end so normal queue advancement can run.
      if (video.currentTime >= video.duration) video.currentTime = Math.max(0, video.duration - 0.01);
      toggle();
    }
    const bounds = position.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right ||
        event.clientY < bounds.top || event.clientY > bounds.bottom) preview.leave();
    reveal();
  }
  document.addEventListener("pointermove", event => {
    if (!drag || drag.id !== event.pointerId) return;
    const time = pointerTime(event);
    if (time !== undefined) video.currentTime = time;
  }, true);
  position.onlostpointercapture = finishDrag;
  document.addEventListener("pointerup", finishDrag);
  document.addEventListener("pointercancel", finishDrag);
  position.onpointerleave = preview.leave;
  surface.onpointermove = reveal;
  surface.onpointerdown = event => {
    mouseControl = event.target.closest("#pl-controls, #pl-navigation");
    reveal();
  };
  surface.onfocusin = event => {
    if (mouseControl?.contains(event.target) && event.target.matches("button, #pl-position")) {
      handOff(event.target);
    }
    reveal();
  };
  surface.onfocusout = () => queueMicrotask(() => {
    if (!surface.classList.contains("controls-idle")) reveal();
  });
  document.addEventListener("pointerup", () => {
    if (mouseControl && document.activeElement !== speed) handOff(mouseControl);
    mouseControl = undefined;
  });
  document.addEventListener("pointercancel", () => { mouseControl = undefined; });
  video.onclick = event => {
    if (!ignoreClick(event)) toggle();
  };
  video.ondblclick = event => { if (!ignoreClick(event)) toggleFullscreen(); };
  for (const event of ["play", "pause", "ended"]) video.addEventListener(event, reveal);
  for (const event of ["loadedmetadata", "durationchange", "timeupdate", "play", "pause", "volumechange",
    "ratechange", "enterpictureinpicture", "leavepictureinpicture"]) video.addEventListener(event, update);
  document.addEventListener("fullscreenchange", () => {
    reveal();
    update();
  });
  onLangChange(update);

  return {
    update, reveal, toggleFullscreen, handOff,
    get dragging() { return Boolean(drag); },
    release() {
      drag = undefined;
      mouseControl = undefined;
      clearTimeout(idleTimer);
      surface.classList.remove("controls-idle");
      preview.release();
    },
  };
}
