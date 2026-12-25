// Play a short silent excerpt inside a Library thumbnail while the mouse rests on it.
import { fileUrl, VIDEO_EXT } from "../core/format.js";

const REST_MS = 500;
const EXCERPT_SECONDS = 6;
const EXCERPT_START = 0.2;

// Part of the file to play: it starts at 20% of the file, or earlier when the file is too short.
export function chooseExcerpt(duration) {
  if (!Number.isFinite(duration)) return { start: 0, end: EXCERPT_SECONDS };
  const start = Math.max(0, Math.min(duration * EXCERPT_START, duration - EXCERPT_SECONDS));
  return { start, end: Math.min(duration, start + EXCERPT_SECONDS) };
}

export function createHoverPreview({ createVideo, canPlay }) {
  let video;
  let hovered = null;
  let restTimer;
  let run;

  function stop() {
    clearTimeout(restTimer);
    if (!run) return;
    run.abort();
    run = undefined;
    video.remove();
    video.removeAttribute("src");
    video.load();   // closes the connection to the server
  }

  // Follow the thumbnail under the mouse. The browser also reports it when the page moves under a still mouse.
  function hover(cover) {
    if (cover === hovered) return;
    stop();
    hovered = cover;
    if (cover) restTimer = setTimeout(() => start(cover), REST_MS);
  }

  function start(cover) {
    const image = cover.querySelector("img");
    const path = image.dataset.path;
    if (!VIDEO_EXT.test(path) || !canPlay(cover)) return;
    video ??= createVideo();
    run = new AbortController();
    const { signal } = run;
    let excerpt;
    const listen = (event, action) => video.addEventListener(event, action, { signal });
    const reveal = () => { if (!signal.aborted) video.classList.add("ready"); };
    const restart = () => {
      video.currentTime = excerpt.start;
      play();
    };
    const play = () => video.play().catch(() => {});   // an unreadable file also reports an error event
    listen("error", stop);
    listen("loadedmetadata", () => {
      excerpt = chooseExcerpt(video.duration);
      restart();
      // The thumbnail stays until a frame is painted: the end of the seek comes too early.
      if (video.requestVideoFrameCallback) {
        video.requestVideoFrameCallback(reveal);
      } else {
        listen("timeupdate", () => { if (video.currentTime > excerpt.start) reveal(); });
      }
    });
    listen("timeupdate", () => {
      if (!canPlay(cover)) {
        stop();
      } else if (excerpt && video.currentTime >= excerpt.end) {
        restart();
      }
    });
    listen("ended", restart);
    video.classList.remove("ready");
    image.after(video);
    video.src = fileUrl(path);
  }

  return { hover, stop };
}

function createVideo() {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.disablePictureInPicture = true;
  return video;
}

function canPlay(cover) {
  return cover.isConnected && !document.hidden
    && !cover.closest("[hidden], .library-play[aria-current]")
    && !matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function initHoverPreview() {
  const preview = createHoverPreview({ createVideo, canPlay });
  document.addEventListener("pointerover", event => {
    preview.hover(event.pointerType === "mouse" ? event.target.closest("#library-cards .library-cover") : null);
  });
  document.documentElement.addEventListener("pointerleave", () => preview.hover(null));
  // A click plays the file, and a scroll can carry the thumbnail away before the mouse moves.
  document.addEventListener("click", preview.stop, true);
  window.addEventListener("scroll", preview.stop, { passive: true });
  document.addEventListener("visibilitychange", preview.stop);
}
