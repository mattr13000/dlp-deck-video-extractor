// Playback inside the Library page: where the player goes, what stays in place and what gets the focus.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  card, center, choose, enterFullscreen, find, finishFile, leaveFullscreen, page, pathAbovePlayer, player,
  resize, scrollPage, showBanner, topOf,
} from "./library-page.mjs";
import * as inline from "../../static/js/features/inline-player.js";
import { initLibrary, refreshLibrary } from "../../static/js/features/library.js";
import * as playback from "../../static/js/features/player.js";

const MUSIC = ["20", "21"];
const clip = number => `clip-${number}.${MUSIC.includes(number) ? "mp3" : "mp4"}`;
const numbers = Array.from({ length: 60 }, (_, index) => String(index + 1).padStart(2, "0"));
const file = (path, modified) => ({
  path, name: path, kind: path.endsWith("3") ? "audio" : "video", duration: 8, modified, version: path,
});

Object.assign(find("#library-sort"), { value: "newest" });
Object.assign(find("#library-filter"), { value: "all" });
Object.assign(find("#library-search"), { value: "" });
find("#tab-library").hidden = false;
playback.initPlayer();
initLibrary();

beforeEach(async () => {
  if (!player().hidden) find("#library-stop").click();
  page.files = numbers.map((number, index) => file(clip(number), 1000 - index));
  choose("library-sort", "newest");
  choose("library-filter", "all");
  choose("library-search", "");
  resize(1280, 330);
  await refreshLibrary();
  scrollPage(0);
});

function play(number) {
  center(clip(number));
  card(clip(number)).querySelector(".library-play").click();
  window.dispatch("scroll");
}

const markedPath = () => find(".library-play[aria-current]")?.dataset.play;

function assertStays(path, change) {
  const top = topOf(card(path));
  change();
  assert.equal(topOf(card(path)), top);
}

test("closing from the return bar leaves the page where it is", () => {
  for (const seen of ["33", "02", "60"]) {
    play("10");
    center(clip(seen));
    assert.equal(find("#library-playing").hidden, false);
    assertStays(clip(seen), () => find("#library-stop").click());
    assert.equal(player().hidden, true);
  }
});

test("the next file does not move the page of a user who has scrolled away", () => {
  for (const [playing, next] of [["12", "13"], ["19", "20"], ["21", "22"]]) {
    for (const seen of ["33", "02"]) {
      play(playing);
      center(clip(seen));
      assertStays(clip(seen), () => finishFile());
      assert.equal(find("#pl-title").textContent, clip(next));
      find("#library-stop").click();
    }
  }
});

test("a file that cannot be played is skipped without moving the page", () => {
  play("19");
  center(clip("33"));
  assertStays(clip("33"), () => finishFile({ code: 4 }));
  assert.equal(find("#pl-title").textContent, clip("20"));
  assert.match(find("#pl-status").textContent, /clip-19\.mp4.*clip-20\.mp3/);
});

test("search, sort and filter leave the page at the controls", () => {
  for (const changes of [
    [["library-sort", "oldest"]],
    [["library-filter", "audio"], ["library-filter", "all"]],
    [["library-search", "30"], ["library-search", "3"], ["library-search", ""]],
  ]) {
    play("10");
    scrollPage(0);
    for (const [id, value] of changes) {
      choose(id, value);
      assert.equal(page.scrollY, 0, `${id} ${value}`);
      assert.equal(find("#pl-video").paused, false);
    }
    find("#library-stop").click();
    choose("library-sort", "newest");
  }
});

test("a sort made while the video is watched keeps the video in place", () => {
  play("10");
  choose("library-sort", "oldest");
  assert.equal(topOf(player()), 0);
  assert.equal(pathAbovePlayer(), clip("10"));
});

test("the player follows the file, and stays in front of a user who watches it", () => {
  play("10");
  for (let step = 0; step < 15; step++) find("#pl-next").click();
  assert.equal(find("#pl-title").textContent, clip("25"));
  assert.equal(pathAbovePlayer(), clip("25"));
  assert.equal(topOf(player()), 0);
  find("#pl-prev").click();
  assert.equal(pathAbovePlayer(), clip("24"));
  assert.equal(markedPath(), clip("24"));
  scrollPage(page.scrollY + 200);
  finishFile();
  assert.equal(topOf(player()), 0, "a video partly on screen goes back to the top");
});

test("the player stays where it is when the next card is hidden, and joins it when it comes back", () => {
  play("10");
  choose("library-search", "0");
  finishFile();
  assert.equal(find("#pl-title").textContent, clip("11"));
  assert.equal(pathAbovePlayer(), clip("10"));
  assert.equal(topOf(player()), 0);
  assert.equal(markedPath(), undefined);
  choose("library-search", "");
  assert.equal(pathAbovePlayer(), clip("11"));
  assert.equal(topOf(player()), 0);
});

test("full screen lasts from one video to the next, and the player is under its card at the end", () => {
  play("10");
  page.detached.length = 0;
  enterFullscreen();
  finishFile();
  find("#pl-next").click();
  assert.equal(document.fullscreenElement?.id, "pl-video");
  assert.ok(!page.detached.some(element => element.contains(find("#pl-video"))), "moving the video would end full screen");
  leaveFullscreen();
  assert.equal(pathAbovePlayer(), clip("12"));
  assert.equal(topOf(player()), 0);
});

test("music ends the full screen of a video", () => {
  play("19");
  enterFullscreen();
  finishFile();
  assert.equal(document.fullscreenElement?.id, undefined);
  assert.equal(pathAbovePlayer(), clip("20"));
});

test("a new file keeps in place the video, the card or the controls on screen", async () => {
  const addFile = async name => {
    page.files = [file(name, 2000), ...page.files];
    await refreshLibrary();
    assert.ok(card(name).isConnected);
  };
  play("10");
  page.detached.length = 0;
  await addFile("new-1.mp4");
  assert.equal(topOf(player()), 0);
  center(clip("33"));
  const top = topOf(card(clip("33")));
  await addFile("new-2.mp4");
  assert.equal(topOf(card(clip("33"))), top);
  scrollPage(0);
  await addFile("new-3.mp4");
  assert.equal(page.scrollY, 0);
  enterFullscreen();
  await addFile("new-4.mp4");
  leaveFullscreen();
  assert.equal(page.scrollY, 0);
  assert.ok(!page.detached.some(element => element.contains(find("#pl-video"))));
});

test("the return bar follows the video, not the buttons under it", () => {
  play("10");
  assert.equal(find("#library-playing").hidden, true);
  scrollPage(page.scrollY + 640);
  assert.ok(player().getBoundingClientRect().bottom > 0);
  assert.equal(find("#library-playing").hidden, false);
  find("#library-back").click();
  assert.equal(topOf(player()), 0);
  assert.equal(find("#library-playing").hidden, true);
});

test("closing gives the focus to the card, or to the panel when the card is hidden", () => {
  play("10");
  center(clip("33"));
  find("#library-stop").focus();
  find("#library-stop").click();
  assert.equal(document.activeElement.dataset.play, clip("10"));
  play("10");
  choose("library-search", "3");
  center(clip("53"));
  find("#library-stop").focus();
  find("#library-stop").click();
  assert.equal(document.activeElement.id, "tab-library");
});

test("music opened at the bottom of the window is visible with its card", () => {
  const { bottom } = card(clip("20")).getBoundingClientRect();
  scrollPage(bottom - page.height);
  card(clip("20")).querySelector(".library-play").click();
  assert.ok(player().getBoundingClientRect().bottom <= page.height);
  assert.ok(topOf(card(clip("20"))) >= 0);
});

test("a queued file renamed during playback is played under its new name", () => {
  play("10");
  playback.renameQueuedFile(clip("11"), "renamed.mp4");
  finishFile();
  assert.equal(find("#pl-title").textContent, "renamed.mp4");
  assert.match(find("#pl-video").src, /renamed\.mp4/);
});

test("a new window size keeps the video, or the card on screen, in place", () => {
  play("10");
  resize(820, 400);
  assert.equal(topOf(player()), 0);
  center(clip("33"));
  const top = topOf(card(clip("33")));
  resize(1280, 330);
  assert.equal(topOf(card(clip("33"))), top);
});

test("a banner that appears above the tabs moves neither the video nor the card on screen", () => {
  play("10");
  const top = topOf(player());
  showBanner(50);
  assert.equal(topOf(player()), top);
  center(clip("33"));
  assertStays(clip("33"), () => showBanner(0));
});

test("the title and Close come after the video in the page, and before it in the window", () => {
  const order = () => find("#pl-body").children.map(element => element.id).slice(0, 2);
  play("10");
  assert.deepEqual(order(), ["pl-media", "pl-heading"]);
  assert.ok(find("#pl-heading").contains(find("#pl-status")), "messages are on the title line");
  find("#library-stop").click();
  assert.deepEqual(order(), ["pl-heading", "pl-media"]);
  assert.equal(find("#pl-loop").nextElementSibling.id, "pl-status");
});

test("the player goes after its card, or after the same neighbour when that card is hidden", () => {
  assert.equal(inline.countCardsBeforePlayer(["a", "b", "c"], "b", "a"), 2);
  assert.equal(inline.countCardsBeforePlayer(["c", "b", "a"], "b", "a"), 2);
  assert.equal(inline.countCardsBeforePlayer(["a", "c"], "b", "c"), 2);
  assert.equal(inline.countCardsBeforePlayer(["a", "c"], "b", undefined), 0);
});

test("a video is watched while more than 15% of it is on screen", () => {
  assert.equal(inline.isMostlyOffScreen({ top: 0, bottom: 600 }, 720), false);
  assert.equal(inline.isMostlyOffScreen({ top: -500, bottom: 100 }, 720), false);
  assert.equal(inline.isMostlyOffScreen({ top: -520, bottom: 80 }, 720), true);
  assert.equal(inline.isMostlyOffScreen({ top: 640, bottom: 1240 }, 720), true);
});

test("a video goes to the top, and music moves only as much as needed", () => {
  assert.equal(inline.distanceToReveal({ top: 300, bottom: 1200 }, 720, false), 300);
  assert.equal(inline.distanceToReveal({ top: 300, bottom: 600 }, 720, true), 0);
  assert.equal(inline.distanceToReveal({ top: 700, bottom: 1000 }, 720, true), 280);
  assert.equal(inline.distanceToReveal({ top: 100, bottom: 1000 }, 720, true), 100);
  assert.equal(inline.distanceToReveal({ top: -50, bottom: 250 }, 720, true), -50);
});

test("a smooth scroll ends on the player, even when the page changes on the way", () => {
  let distance = 1000;
  let previous = 0;
  for (const progress of [0.1, 0.4, 0.7, 1]) {
    distance -= distance * inline.shareOfDistance(previous, progress);
    if (progress === 0.4) distance += 340;
    previous = progress;
  }
  assert.equal(distance, 0);
});
