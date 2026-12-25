// Read seek pictures from a temporary, muted copy of the active video.
export class LatestSeek {
  target;
  active;

  begin() {
    if (this.active !== undefined) return undefined;
    this.active = this.target;
    return this.active;
  }

  finish() {
    const finished = this.active;
    this.active = undefined;
    return finished;
  }
}

// The browser can report a finished seek before it can draw the new frame.
const FRAME_WAIT_MS = 250;

export function createSeekPreview(label, picture, showTime) {
  let video;
  let request;
  let releaseTimer;
  let frameTimer;
  let frames = 0;
  let framesBefore = 0;
  let arrived = false;
  let failedUrl;

  function release() {
    clearTimeout(releaseTimer);
    clearTimeout(frameTimer);
    label.hidden = true;
    picture.hidden = true;
    if (!video) return;
    const previous = video;
    video = undefined;
    previous.removeAttribute("src");
    previous.load();
  }

  function show(url, time) {
    clearTimeout(releaseTimer);
    label.hidden = false;
    if (picture.hidden) showTime(time);
    if (failedUrl === url) return;
    if (video) {
      request.target = time;
      seek();
      return;
    }
    request = new LatestSeek();
    request.target = time;
    const reader = document.createElement("video");
    video = reader;
    frames = framesBefore = 0;
    arrived = false;
    reader.muted = true;
    reader.preload = "auto";
    watchFrames(reader);
    reader.onloadedmetadata = () => {
      if (video === reader) seek();
    };
    reader.onloadeddata = () => {
      if (video === reader && !reader.seeking) arrive();
    };
    reader.onseeked = () => {
      if (video === reader) arrive();
    };
    reader.onerror = () => {
      if (video !== reader) return;
      failedUrl = url;
      const visible = !label.hidden;
      release();
      label.hidden = !visible;
      if (visible) showTime(request.target);
    };
    reader.src = url;
  }

  function seek() {
    if (!video?.readyState) return;
    const time = request.begin();
    if (time === undefined) return;
    if (video.currentTime === time) {
      if (video.readyState >= 2) arrive();
    } else {
      arrived = false;
      framesBefore = frames;
      video.currentTime = time;
    }
  }

  function watchFrames(reader) {
    reader.requestVideoFrameCallback?.(() => {
      if (video !== reader) return;
      frames += 1;
      if (arrived) display();
      watchFrames(reader);
    });
  }

  function arrive() {
    arrived = true;
    if (frames > framesBefore) {
      display();
      return;
    }
    // A seek inside the same frame paints nothing new: the last picture is still right.
    clearTimeout(frameTimer);
    frameTimer = setTimeout(() => {
      if (frames || !video.requestVideoFrameCallback) display();
    }, FRAME_WAIT_MS);
  }

  function display() {
    clearTimeout(frameTimer);
    const finished = request.finish();
    if (finished === undefined || !video.videoWidth || label.hidden) return;
    picture.height = Math.round(picture.width * Math.min(1.25, video.videoHeight / video.videoWidth));
    const scale = Math.min(picture.width / video.videoWidth, picture.height / video.videoHeight);
    const width = video.videoWidth * scale;
    const height = video.videoHeight * scale;
    const left = (picture.width - width) / 2;
    const top = (picture.height - height) / 2;
    picture.getContext("2d").drawImage(video, left, top, width, height);
    showTime(finished);
    picture.hidden = false;
    if (request.target !== finished) seek();
  }

  function leave() {
    label.hidden = true;
    picture.hidden = true;
    clearTimeout(releaseTimer);
    releaseTimer = setTimeout(release, 300);
  }

  return {
    show, leave,
    release() {
      failedUrl = undefined;
      release();
    },
  };
}
