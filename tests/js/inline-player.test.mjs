// Playback inside the Library page: where the player goes, what stays in place, what gets the focus and
// what stops the file.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  card, center, choose, enterFullscreen, find, finishFile, leaveFullscreen, openMenu, page, pathAbovePlayer, player,
  press, resize, scrollPage, showBanner, showPreview, topOf,
} from "./library-page.mjs";
import { initFileMenu } from "../../static/js/features/file-menu.js";
import { initFiles } from "../../static/js/features/files.js";
import * as inline from "../../static/js/features/inline-player.js";
import { initLibrary, refreshLibrary } from "../../static/js/features/library.js";
import * as playback from "../../static/js/features/player.js";
import { initTabs } from "../../static/js/features/tabs.js";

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
initFiles();
initFileMenu();
initTabs();

beforeEach(async () => {
  if (!player().hidden) find("#library-stop").click();
  for (const id of ["renamer", "deleter"]) find("#" + id).close();
  find("#file-menu").hidePopover();
  find("#tab-library").hidden = false;
  document.activeElement = document.body;
  Object.assign(page, { height: 720, bannerHeight: 0, previewHeight: 0, answers: {} });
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

function clickCard(number) {
  card(clip(number)).querySelector(".library-play").click();
}

const isPlaying = () => !player().hidden && !find("#pl-video").paused;
const isReleased = () => player().hidden && !find("#pl-video").hasAttribute("src");
const settle = () => new Promise(resolve => setImmediate(resolve));

// The user chooses a command in the menu of a card, then confirms it in the dialog.
async function changeFile(number, command, form) {
  openMenu(clip(number));
  find(`#file-menu [data-command=${command}]`).click();
  find(form).dispatch("submit");
  await settle();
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

test("a link preview or a banner does not move a page at the top", () => {
  play("10");
  scrollPage(0);
  find("#urls").focus();
  for (const change of [showPreview, showBanner]) {
    for (const height of [156, 86, 0]) {
      change(height);
      assert.equal(page.scrollY, 0);
    }
  }
});

test("the link field stays in place on a page scrolled slightly down", () => {
  play("10");
  scrollPage(60);
  for (const focused of ["#urls", "#library-stop"]) {
    find(focused).focus();   // an error box takes the focus away when it closes
    const top = topOf(find("#urls"));
    for (const change of [showPreview, showBanner]) {
      for (const height of [156, 86, 0]) {
        change(height);
        assert.equal(topOf(find("#urls")), top);
      }
    }
  }
});

test("a field in use stays in place, even when a part of the video is on screen", () => {
  page.height = 1080;
  play("01");
  scrollPage(60);
  assert.equal(find("#library-playing").hidden, true);
  for (const [use, seen] of [
    [() => find("#urls").focus(), "#urls"],
    [() => find("#library-search").focus(), "#library-search"],
    [() => find("#urls").dispatch("pointerdown"), "#urls"],   // the resize handle of the field
    [() => find("#probe-err").dispatch("pointerdown"), "#urls"],   // Retry, then the error box disappears
  ]) {
    find("#pl-video").focus();
    use();
    const top = topOf(find(seen));
    showPreview(156);
    assert.equal(topOf(find(seen)), top);
    showPreview(0);
    assert.equal(topOf(find(seen)), top);
  }
});

test("a video partly on screen stays in place under a banner, even at the top of the page", () => {
  page.height = 1080;
  play("01");
  scrollPage(0);
  assert.equal(find("#library-playing").hidden, true);
  const top = topOf(player());
  showBanner(76);
  assert.equal(topOf(player()), top);
  showBanner(0);
  assert.equal(topOf(player()), top);
});

test("a preview that arrives after the user left the link field moves neither the video nor the card on screen", () => {
  play("10");
  find("#urls").focus();
  scrollPage(page.scrollY + 1);
  const top = topOf(player());
  showPreview(156);
  assert.equal(topOf(player()), top);
  center(clip("33"));
  assertStays(clip("33"), () => showPreview(0));
});

test("a preview that appears just before a scroll, a change of focus or a Library refresh moves nothing", async () => {
  const events = [() => window.dispatch("scroll"), () => document.dispatch("focusin"), () => refreshLibrary()];
  play("10");
  for (const seen of [() => player(), () => card(clip("33"))]) {
    if (seen() !== player()) center(clip("33"));
    const top = topOf(seen());
    for (const event of events) {
      for (const height of [156, 0]) {
        page.previewHeight = height;   // the browser has not reported the new size yet
        await event();
        showPreview(height);
        assert.equal(topOf(seen()), top);
      }
    }
  }
});

test("Next and Previous under the video count as watching it", () => {
  for (const [button, next] of [["#pl-next", "11"], ["#pl-prev", "09"]]) {
    play("10");
    scrollPage(page.scrollY + 560);
    assert.equal(find("#library-playing").hidden, false);
    find(button).click();
    assert.equal(find("#pl-title").textContent, clip(next));
    assert.equal(topOf(player()), 0);
  }
  play("10");
  center(clip("33"));
  assertStays(clip("33"), () => find("#pl-next").click());   // Enter on the button, which is off screen
});

test("Shuffle writes nothing in the file list, which the Library does not show", () => {
  play("10");
  find("#pl-shuffle").click();
  find("#pl-shuffle").click();
  assert.equal(find("#pl-list").textContent, "");
});

test("Escape and a second click on the playing card stop the file and give the focus back to the card", () => {
  for (const close of [() => press(document.activeElement, "Escape"), () => clickCard("10")]) {
    play("10");
    assert.equal(isPlaying(), true);
    close();
    assert.equal(isReleased(), true);
    assert.equal(document.activeElement.dataset.play, clip("10"));
    const { top, bottom } = card(clip("10")).getBoundingClientRect();
    assert.ok(top >= 0 && bottom <= page.height);
  }
});

test("leaving the Library tab stops the file", () => {
  play("10");
  find("#select-queue").click();
  assert.equal(isReleased(), true);
});

test("the shortcuts work on the page, and not in a field, a dialog or an open menu", () => {
  play("10");
  const pressAll = element => {
    press(element, "k");
    assert.equal(isPlaying(), true);
    press(element, "N", true);
    press(element, "P", true);
    press(element, "p", true);
    assert.equal(find("#pl-title").textContent, clip("10"));
    press(element, "Escape");
    assert.equal(isPlaying(), true);
  };
  pressAll(find("#library-search"));
  openMenu(clip("33"));
  pressAll(find("#file-menu [data-command=rename]"));
  find("#file-menu [data-command=rename]").click();
  assert.equal(find("#renamer").open, true);
  pressAll(find("#rn-cancel"));
  find("#rn-cancel").click();
  press(document.activeElement, "k");
  assert.equal(isPlaying(), false);
  press(document.activeElement, "N", true);
  assert.equal(find("#pl-title").textContent, clip("11"));
  press(document.activeElement, "P", true);
  assert.equal(find("#pl-title").textContent, clip("10"));
});

test("the file being played is released before the server renames or deletes it", async () => {
  for (const [command, route, form] of [
    ["rename", "/api/rename", "#rename-form"], ["delete", "/api/delete", "#delete-form"],
  ]) {
    play("10");
    let released;
    page.answers[route] = () => {
      released = isReleased();
      return { path: clip("10") };
    };
    await changeFile("33", command, form);
    assert.equal(released, false, "another file does not stop playback");
    await changeFile("10", command, form);
    assert.equal(released, true);
  }
});

test("a file renamed from its card during playback is played under its new name", async () => {
  play("10");
  page.answers["/api/rename"] = ({ path }) => {
    page.files = page.files.map(item => (item.path === path ? file("renamed.mp4", item.modified) : item));
    return { path: "renamed.mp4" };
  };
  await changeFile("11", "rename", "#rename-form");
  finishFile();
  assert.equal(find("#pl-title").textContent, "renamed.mp4");
  assert.equal(pathAbovePlayer(), "renamed.mp4");
});

test("the card menu stays open while the page only compensates, and closes when the user scrolls", () => {
  play("10");
  center(clip("33"));
  openMenu(clip("33"));
  const { scrollY } = page;
  showBanner(50);
  window.dispatch("scroll");
  assert.equal(page.scrollY, scrollY + 50);
  assert.equal(find("#file-menu").popoverOpen, true);
  scrollPage(page.scrollY + 30);
  assert.equal(find("#file-menu").popoverOpen, false);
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
