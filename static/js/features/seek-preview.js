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

export function createSeekPreview(label, picture, showTime) {
  let video;
  let request;
  let releaseTimer;
  let failedUrl;

  function release() {
    clearTimeout(releaseTimer);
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
    reader.muted = true;
    reader.preload = "auto";
    reader.onloadedmetadata = () => {
      if (video === reader) seek();
    };
    reader.onloadeddata = () => {
      if (video === reader && !reader.seeking && request.active !== undefined) display();
    };
    reader.onseeked = () => {
      if (video === reader) display();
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
      if (video.readyState >= 2) display();
    } else {
      video.currentTime = time;
    }
  }

  function display() {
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
