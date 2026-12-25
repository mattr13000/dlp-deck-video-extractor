// Playback inside the Library page: where the player goes, what stays in place, what gets the focus and
// what stops the file.
import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import {
  card, center, choose, enterFullscreen, find, finishFile, leaveFullscreen, nextFrame, openMenu, page, pathAbovePlayer,
  player, press, resize, scrollPage, showBanner, showPreview, tap, topOf,
} from "./library-page.mjs";
import { initFileMenu } from "../../static/js/features/file-menu.js";
import { initFiles } from "../../static/js/features/files.js";
import * as inline from "../../static/js/features/inline-player.js";
import { initLibrary, refreshLibrary } from "../../static/js/features/library.js";
import { ownsPlaybackKey } from "../../static/js/features/player-controls.js";
import * as playback from "../../static/js/features/player.js";
import { initTabs } from "../../static/js/features/tabs.js";

const MUSIC = ["20", "21"];
const clip = number => `clip-${number}.${MUSIC.includes(number) ? "mp3" : "mp4"}`;
const numbers = Array.from({ length: 60 }, (_, index) => String(index + 1).padStart(2, "0"));
const file = (path, modified) => ({
  path, name: path, kind: path.endsWith("3") ? "audio" : "video", duration: 8, modified, version: path,
});

const FILES = numbers.map((number, index) => file(clip(number), 1000 - index));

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
  page.files = FILES;
  find("#library-search").value = "";   // typing would delay the message about the list
  choose("library-sort", "newest");
  choose("library-filter", "all");
  resize(1280, 330);
  await refreshLibrary();
  scrollPage(0);
});

function play(number) {
  center(clip(number));
  tap(card(clip(number)).querySelector(".library-play"));
  nextFrame();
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

async function addFile(name) {
  page.files = [file(name, 2000 + page.files.length), ...page.files];
  await refreshLibrary();
  assert.ok(card(name).isConnected);
}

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
  assert.equal(document.fullscreenElement?.id, "pl-media");
  assert.ok(!page.detached.some(element => element.contains(find("#pl-video"))), "moving the video would end full screen");
  leaveFullscreen();
  assert.equal(pathAbovePlayer(), clip("12"));
  assert.equal(topOf(player()), 0);
});

test("after full screen, the page goes to the top of a new video only", () => {
  for (const [change, shown, top] of [[() => {}, "10", -200], [finishFile, "11", 0]]) {
    play("10");
    scrollPage(page.scrollY + 200);
    enterFullscreen();
    change();
    leaveFullscreen();
    assert.equal(pathAbovePlayer(), clip(shown));
    assert.equal(topOf(player()), top);
    find("#library-stop").click();
  }
});

test("music ends the full screen of a video", () => {
  play("19");
  enterFullscreen();
  finishFile();
  assert.equal(document.fullscreenElement?.id, undefined);
  assert.equal(pathAbovePlayer(), clip("20"));
});

test("a new file keeps in place the video, the card or the controls on screen", async () => {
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

test("a sort that waited for the user to leave the cards keeps the video or the card on screen in place", async () => {
  const pathOfFirstCard = () => find(".library-card").querySelector(".library-play").dataset.play;
  choose("library-sort", "longest");
  for (const [scroll, seen, number] of [[() => {}, player, "60"], [() => center(clip("33")), () => card(clip("33")), "59"]]) {
    play("10");
    scroll();
    const first = pathOfFirstCard();
    page.files = page.files.map(item => (item.path === clip(number) ? { ...item, duration: 100 - number } : item));
    await refreshLibrary();
    assert.equal(pathOfFirstCard(), first, "the focus is still among the cards");
    const top = topOf(seen());
    document.activeElement = document.body;
    find("#library-cards").dispatch("pointerleave");
    assert.equal(pathOfFirstCard(), clip(number));
    assert.equal(topOf(seen()), top);
    find("#library-stop").click();
  }
});

test("a list that cannot be loaded keeps the video or the card on screen in place", async () => {
  const loadList = answer => {
    page.answers["/api/library"] = answer;
    return refreshLibrary();
  };
  await new Promise(resolve => setTimeout(resolve, 310));   // a search typed in an earlier test delays the message
  const message = find("#library-status");
  for (const [scroll, seen] of [[() => {}, player], [() => center(clip("33")), () => card(clip("33"))]]) {
    play("10");
    scroll();
    const top = topOf(seen());
    for (const [answer, hidden] of [[() => ({ status: 500 }), false], [undefined, true]]) {
      await loadList(answer);
      assert.equal(message.classList.contains("visually-hidden"), hidden);
      assert.equal(topOf(seen()), top, message.textContent);
    }
    find("#library-stop").click();
  }
  play("10");
  await loadList(() => ({ status: 503, code: "library_unavailable" }));
  assert.equal(find(".library-card"), null);
  assert.equal(isPlaying(), true);
  assert.equal(topOf(player()), 0, "every card above the video disappears");
});

test("the focus stays on the media from a video to music, and is not taken from a field", () => {
  play("19");
  assert.equal(document.activeElement.id, "pl-video");
  finishFile();
  assert.equal(document.activeElement.id, "pl-media");
  assert.equal(find("#pl-audio").hidden, false);
  finishFile();
  assert.equal(document.activeElement.id, "pl-media");
  assert.equal(find("#pl-audio").hidden, false);
  find("#library-search").focus();
  finishFile();
  assert.equal(find("#pl-title").textContent, clip("22"));
  assert.equal(document.activeElement.id, "library-search");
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

test("a link preview or a banner does not move a page at the top, unless it would move a control in use", () => {
  play("10");
  scrollPage(0);
  for (const change of [showPreview, showBanner]) {
    for (const height of [156, 86, 0]) {
      change(height);
      assert.equal(page.scrollY, 0);
    }
  }
  for (const control of ["#urls", "#library-search"].map(find)) {
    tap(control);
    const top = topOf(control);
    for (const change of [showPreview, showBanner]) {
      for (const height of [156, 86, 0]) {
        change(height);
        assert.equal(topOf(control), top);
      }
    }
    assert.equal(page.scrollY, 0);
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

// The user presses Retry in the error box, which then disappears with its button.
function retryAnalysis() {
  const box = find("#probe-err");
  box.innerHTML = "<button data-reprobe></button>";
  box.hidden = false;
  showPreview(86);
  tap(find("[data-reprobe]"));
  box.hidden = true;
  showPreview(0);
}

test("a field in use stays in place, even when a part of the video is on screen", () => {
  page.height = 1080;
  play("01");
  scrollPage(60);
  assert.equal(find("#library-playing").hidden, true);
  for (const [use, seen] of [
    [() => find("#urls").focus(), "#urls"],
    [() => find("#library-search").focus(), "#library-search"],
    [() => find("#urls").dispatch("pointerdown"), "#urls"],   // the resize handle of the field
    [retryAnalysis, "#urls"],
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

test("a file that the server still holds after playback is renamed or deleted at the next try", async t => {
  mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => mock.timers.reset());
  for (const [command, route, form, code] of [
    ["rename", "/api/rename", "#rename-form", "rename_failed"], ["delete", "/api/delete", "#delete-form", "trash_failed"],
  ]) {
    const held = { status: 409, code, error: "still open" };
    const done = { path: clip("10") };
    for (const [name, number, answers, tries, shown] of [
      ["released in time", "10", [held, held, done], 3, false],
      ["never released", "10", [held, held, held, held, done], 4, true],
      ["another error", "10", [{ ...held, code: "other" }, done], 1, true],
      ["a file that was not playing", "33", [held, done], 1, true],
    ]) {
      play("10");
      find("#toast").textContent = "";
      let count = 0;
      page.answers[route] = () => answers[count++];
      await changeFile(number, command, form);
      for (let step = 0; step < 5; step++) {
        mock.timers.tick(500);
        await settle();
      }
      assert.equal(count, tries, `${command}, ${name}`);
      assert.equal(find("#toast").textContent === "still open", shown, `${command}, ${name}`);
      find("#renamer").close();
      if (!player().hidden) find("#library-stop").click();
    }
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

// ---- The rule for what stays in place, first as a table, then on the page ----

test("one rule decides what stays in place, and whether the page goes to the player", () => {
  const nothing = {};
  const used = { controlInUse: true };
  const watching = { watching: true };
  const both = { ...used, ...watching };
  const atTop = { atTop: true };
  const asked = { asked: true };
  const newFile = { newFile: true };
  const stays = false;
  const goes = true;
  for (const [cause, user, keep, reveal] of [
    // Something changes: a refresh, a sort, a preview, a new window size, Close in the bar.
    [nothing, both, ["control", "player", "view"], stays],
    [nothing, { ...both, ...atTop }, ["control", "player"], stays],
    [nothing, used, ["control", "view"], stays],
    [nothing, { ...used, ...atTop }, ["control"], stays],
    [nothing, watching, ["player", "view"], stays],
    [nothing, { ...watching, ...atTop }, ["player"], stays],
    [nothing, nothing, ["view"], stays],
    [nothing, atTop, [], stays],
    // The next file starts by itself.
    [newFile, both, ["control", "player", "view"], stays],
    [newFile, used, ["control", "view"], stays],
    [newFile, watching, ["player", "view"], goes],
    [newFile, { ...watching, ...atTop }, ["player"], goes],
    [newFile, nothing, ["view"], stays],
    [newFile, atTop, [], stays],
    // The user presses a card, Next or Previous.
    [{ ...asked, ...newFile }, both, ["asked", "control", "player", "view"], goes],
    [{ ...asked, ...newFile }, watching, ["asked", "player", "view"], goes],
    [{ ...asked, ...newFile }, nothing, ["asked", "view"], goes],
    [{ ...asked, ...newFile }, atTop, ["asked"], goes],
    // The user presses Close.
    [asked, both, ["asked", "control", "player", "view"], stays],
    [asked, nothing, ["asked", "view"], stays],
  ]) {
    assert.deepEqual(inline.decideView({ ...cause, ...user }), { keep, reveal }, JSON.stringify({ ...cause, ...user }));
  }
});

test("only a move that the page and the browser did not make is a scroll by the user", () => {
  assert.equal(inline.measureUserScroll(300, 300, 5000), 0);
  assert.equal(inline.measureUserScroll(300, 301, 5000), 1);
  assert.equal(inline.measureUserScroll(300, 0, 5000), -300);
  assert.equal(inline.measureUserScroll(300, 180, 180), 0, "the browser moves a page that has become too short");
  assert.equal(inline.measureUserScroll(300, 180, 180.4), 0);
  assert.equal(inline.measureUserScroll(300, 120, 180), -180);
});

// In a window of 1080 pixels, the controls and a part of the first video are on screen together.
const search = () => find("#library-search");
// In the browser, such a press also takes the focus away from a field.
function pressEmptySpace(selector) {
  find(selector).dispatch("pointerdown");
  document.activeElement = document.body;
  find(selector).click();
}
const pressEmptySpaces = () => [".library-controls", ".tabs", ".panel"].forEach(pressEmptySpace);
const SITUATIONS = [
  ["the user watches", () => {}, player],
  ["a control is in use", () => tap(search()), search],
  ["a control has the focus", () => search().focus(), search],
  ["a control in use has moved the page", () => {
    tap(search());
    showBanner(40);
    nextFrame();
  }, search],
  ["a control was used before a scroll", () => {
    tap(search());
    scrollPage(page.scrollY + 40);
  }, player],
  ["a control was used before a scroll, and the window comes back", () => {
    tap(search());
    scrollPage(page.scrollY + 40);
    window.dispatch("blur");
    search().dispatch("focusin");
  }, player],
  ["a control was used before a press on a card", () => {
    tap(search());
    card(clip("02")).querySelector(".library-menu").dispatch("pointerdown");
  }, player],
  ["a field is typed in after a scroll", () => {
    tap(search());
    scrollPage(page.scrollY + 40);
    search().dispatch("input");
  }, search],
  ["a control is pressed with the keyboard after a scroll", () => {
    search().focus();
    scrollPage(page.scrollY + 40);
    search().click();
  }, search],
  ["the user presses the background after a control", () => {
    tap(search());
    find("#tab-library").dispatch("pointerdown");
  }, search],
  ["the user presses empty space above the cards", pressEmptySpaces, player],
  ["the user presses empty space above the cards after a control", () => {
    tap(search());
    pressEmptySpaces();
  }, search],
  ["the user has scrolled away", () => center(clip("09")), () => card(clip("09"))],
];

async function enter([, act]) {
  page.height = 1080;
  page.files = FILES.slice(0, 12);
  await refreshLibrary();
  play("01");
  scrollPage(100);
  act();
}

function leave() {
  find("#library-stop").click();
  showBanner(0);
  showPreview(0);
  resize(1280, 330);
}

test("every change of the page keeps the same thing in place", async () => {
  const changes = {
    "a new file": () => addFile(`new-${page.files.length}.mp4`),
    "a preview that appears": () => showPreview(156),
    "a banner that appears": () => showBanner(90),
    "a preview reported by a scroll event": () => {
      page.previewHeight = 156;
      nextFrame();
    },
    "a new window size": () => resize(900, 300),
  };
  for (const situation of SITUATIONS) {
    for (const [name, change] of Object.entries(changes)) {
      await enter(situation);
      const kept = situation[2];
      const top = topOf(kept());
      await change();
      assert.equal(topOf(kept()), top, `${situation[0]}, ${name}`);
      leave();
    }
  }
});

test("the next file goes in front of a user who watches, and leaves the page to a control in use", async () => {
  for (const situation of SITUATIONS) {
    for (const error of [null, { code: 4 }]) {
      await enter(situation);
      const kept = situation[2];
      const top = topOf(kept());
      finishFile(error);
      assert.equal(pathAbovePlayer(), clip("02"));
      assert.equal(topOf(kept()), kept === player ? 0 : top, situation[0]);
      leave();
    }
  }
});

test("only a press on something that the user can operate above the cards is a use", async () => {
  const banner = action => `<div class="banner"><span>message</span>${action}</div>`;
  const show = () => {
    find("#server-banners").innerHTML = banner('<a href="address">Update</a>');
    find("#banners").innerHTML = banner("<button data-install></button>");
    find("#probe-err").innerHTML = "<div>message</div><button data-reprobe></button>";
    find("#probe-err").hidden = find("#name-field").hidden = false;
    showBanner(20);
    showPreview(20);
  };
  const controls = [
    "[data-lang=fr] svg", "#server-banners a", "#banners button", "#urls", "#probe-err button", "#name-field span",
    "#filename", "#btn-reset-name", "#mode button", "#quality", "#playlist", "[data-i18n=whole_playlist]", "#btn-dl",
    "#select-history span", "#select-library", "[data-i18n=library_search]", "#library-search", "#library-sort",
  ];
  const background = [
    "h1", ".tagline", "header", "#server-banners span", "#banners .banner", ".panel", "#preview", "#pv-title",
    "#probe-err", "#probe-err div", ".opts", ".hint", ".tabs", ".library-controls", ".wrap", ".page", "#tab-library",
  ];
  for (const [selectors, isUse] of [[controls, true], [background, false]]) {
    for (const selector of selectors) {
      await enter(["", () => scrollPage(0)]);
      show();
      const top = topOf(find(selector));
      find(selector).dispatch("pointerdown");
      finishFile();
      if (isUse) {
        assert.equal(topOf(find(selector)), top, selector);
      } else {
        assert.equal(topOf(player()), 0, selector);
      }
      find("#probe-err").hidden = find("#name-field").hidden = true;
      for (const id of ["server-banners", "banners"]) find("#" + id).innerHTML = "";
      leave();
    }
  }
});

test("Next goes to the video, even after a control was in use", async () => {
  await enter(SITUATIONS[1]);
  find("#pl-next").click();
  assert.equal(topOf(player()), 0);
});

test("closing keeps in place the control in use, or the card that the user goes back to", async () => {
  await enter(SITUATIONS[1]);
  const top = topOf(search());
  find("#library-stop").click();
  assert.equal(topOf(search()), top);
  await enter(SITUATIONS[0]);
  assertStays(clip("01"), () => press(document.activeElement, "Escape"));
  page.files = FILES;
  await refreshLibrary();
  play("20");
  scrollPage(page.scrollY + topOf(card(clip("20"))) - 10);   // the next card is closer to the middle of the window
  assertStays(clip("20"), () => clickCard("20"));
});

test("a scroll and a change in the same frame add up", async () => {
  for (const situation of SITUATIONS.slice(0, 2)) {
    await enter(situation);
    const top = topOf(player());
    nextFrame();
    page.scrollY += 30;
    page.previewHeight = 156;
    nextFrame();
    assert.equal(topOf(player()), top - 30, situation[0]);
    leave();
  }
  await enter(SITUATIONS[0]);
  let top = topOf(player());
  page.scrollY += 30;
  page.previewHeight = 156;
  tap(search());   // before the browser reports the scroll and the new size
  assert.equal(topOf(player()), top - 30);
  leave();
  await enter(SITUATIONS[1]);
  top = topOf(player());
  nextFrame();
  page.scrollY += 30;
  resize(900, 300);   // the first card is between the control and the video
  assert.equal(topOf(player()), top - 30, "the scroll has ended the use of the control");
});

test("a field typed in off screen is in use once the browser has scrolled to it", () => {
  page.height = 1080;
  play("01");
  search().dispatch("input");
  page.scrollY = 100;
  nextFrame();
  const top = topOf(search());
  finishFile();
  assert.equal(topOf(search()), top);
});

test("a focus moved by the page is not a use of the control", async () => {
  await enter(SITUATIONS[0]);
  card(clip("05")).querySelector(".library-menu").focus();
  page.files = page.files.filter(({ path }) => path !== clip("05"));
  await refreshLibrary();
  assert.equal(document.activeElement, search());
  const top = topOf(player());
  await addFile("new.mp4");
  assert.equal(topOf(player()), top);
});

test("Clear leaves its place to the search field", async () => {
  await enter(SITUATIONS[0]);
  choose("library-search", "nothing");
  assert.equal(find("#library-clear").hidden, false);
  find("#library-clear").focus();
  scrollPage(page.scrollY + 20);
  const top = topOf(search());
  find("#library-clear").click();
  assert.equal(topOf(search()), top);
  showPreview(156);
  assert.equal(topOf(search()), top);
  assert.equal(card(clip("02")).hidden, false);
});

const runFrames = count => { for (let frame = 0; frame < count; frame++) nextFrame(); };

function allowSmoothScroll(t) {
  window.matchMedia = () => ({ matches: false });
  t.after(() => delete window.matchMedia);
}

test("a control pressed during the smooth scroll to the video stops that scroll", t => {
  allowSmoothScroll(t);
  page.height = 1080;
  play("01");
  runFrames(2);
  assert.ok(topOf(player()) > 0, "the scroll is on its way");
  tap(search());
  const top = topOf(search());
  runFrames(40);
  assert.equal(topOf(search()), top);
  play("01");   // closes the player
  play("01");
  runFrames(40);
  assert.equal(topOf(player()), 0, "it ends on the video without a press");
});

test("only what scrolls the page stops the smooth scroll to the video", async t => {
  const keys = (selector, names, shift) => names.map(name => [
    `${shift ? "Shift+" : ""}${name} on ${selector}`, () => press(find(selector), name, shift),
  ]);
  const lineKeys = ["ArrowUp", "ArrowDown", "Home", "End"];
  const pageKeys = ["PageUp", "PageDown"];
  const stops = [
    ["the wheel", () => find("#pl-video").dispatch("wheel")],
    ["a finger", () => find("#pl-video").dispatch("touchmove")],
    ["the scrollbar", () => document.documentElement.dispatch("pointerdown")],
    ...["#pl-video", "#pl-audio", "#library-search"].flatMap(selector => keys(selector, pageKeys)),
    ...["body", "#pl-video", "#pl-next", "#playlist"].flatMap(selector => keys(selector, [...lineKeys, ...pageKeys])),
  ];
  const continues = [
    ...["#pl-audio", "#pl-position", "#pl-volume", "#urls", "#library-search", "#library-sort"].flatMap(selector => keys(selector, lineKeys)),
    ...keys("#pl-video", ["ArrowLeft", "ArrowRight"]),
    ...keys("#pl-video", pageKeys, true),
    ...keys("#file-menu [data-command=rename]", lineKeys),   // they move in the menu
  ];
  await enter(SITUATIONS[0]);
  allowSmoothScroll(t);
  for (const [actions, isStopped] of [[stops, true], [continues, false]]) {
    for (const [name, act] of actions) {
      center(clip("09"));
      find("#library-back").click();
      runFrames(2);
      const top = topOf(player());
      assert.ok(top < 0, "the scroll is on its way");
      act();
      runFrames(30);
      assert.equal(topOf(player()), isStopped ? top : 0, name);
    }
  }
});

test("the video is back in place when the browser has moved the page during full screen", () => {
  play("10");
  enterFullscreen();
  page.scrollY -= 200;
  leaveFullscreen();
  assert.equal(topOf(player()), 0);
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

test("keyboard seeking and shortcuts stay available on the video bar", () => {
  play("10");
  const video = find("#pl-video");
  const position = find("#pl-position");
  const surface = find("#pl-media");
  Object.assign(video, { readyState: 2, duration: 40, currentTime: 10 });
  video.dispatch("loadedmetadata");
  position.focus();
  press(position, "ArrowRight");
  assert.equal(video.currentTime, 15);
  assert.equal(document.activeElement, position);
  press(position, "ArrowLeft");
  assert.equal(video.currentTime, 10);
  press(position, "m");
  assert.equal(video.muted, true);
  press(position, "m");
  assert.equal(video.muted, false);
  surface.requestFullscreen = async () => enterFullscreen();
  press(position, "f");
  assert.equal(document.fullscreenElement, surface);
  press(position, "Escape");
  assert.equal(document.fullscreenElement, null);
  const volume = find("#pl-volume");
  volume.focus();
  press(volume, "ArrowRight");
  assert.equal(video.currentTime, 10);
  press(volume, "k");
  assert.equal(video.paused, true);
  press(volume, "Escape");
  assert.equal(player().hidden, true);
});

test("disabling a focused navigation button hands focus to playback", () => {
  play("59");
  const next = find("#pl-next");
  next.focus();
  next.click();
  assert.equal(next.disabled, true);
  assert.equal(document.activeElement, find("#pl-media"));
  assert.equal(find("#pl-prev").disabled, false);
});

test("each navigation click counts and only the continuation of a card double click is ignored", () => {
  const button = card(clip("10")).querySelector(".library-play");
  button.dispatch("click", { detail: 1 });
  const video = find("#pl-video");
  const surface = find("#pl-media");
  surface.requestFullscreen = async () => enterFullscreen();
  video.dispatch("click", { detail: 2 });
  video.dispatch("dblclick", { detail: 2 });
  assert.equal(video.paused, false);
  assert.equal(document.fullscreenElement, null);
  video.dispatch("click", { detail: 1 });
  assert.equal(video.paused, true);
  video.dispatch("click", { detail: 2 });
  video.dispatch("dblclick", { detail: 2 });
  assert.equal(video.paused, false);
  assert.equal(document.fullscreenElement, surface);
  const next = find("#pl-next");
  for (const detail of [1, 2, 3]) next.dispatch("click", { detail });
  assert.equal(markedPath(), clip("13"));
  leaveFullscreen();
});

test("a double click on Previous or Next that ends on the video does not act on it", () => {
  play("10");
  const video = find("#pl-video");
  find("#pl-media").requestFullscreen = async () => enterFullscreen();
  for (const [id, path] of [["#pl-next", clip("11")], ["#pl-prev", clip("10")]]) {
    find(id).dispatch("click", { detail: 1 });
    for (const detail of [2, 3]) video.dispatch("click", { detail });
    video.dispatch("dblclick", { detail: 2 });
    assert.equal(markedPath(), path);
    assert.equal(video.paused, false);
    assert.equal(document.fullscreenElement, null);
  }
});

test("a triple click on a card leaves its video playing", () => {
  card(clip("10")).querySelector(".library-play").dispatch("click", { detail: 1 });
  const video = find("#pl-video");
  for (const detail of [2, 3]) video.dispatch("click", { detail });
  assert.equal(video.paused, false);
});

test("the speed list stays open after a mouse press and while the bar would hide", ({ mock }) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  play("10");
  const speed = find("#pl-speed");
  const surface = find("#pl-media");
  speed.dispatch("pointerdown");
  speed.focus();
  speed.dispatch("pointerup", { pointerId: 1 });
  assert.equal(document.activeElement, speed);
  mock.timers.tick(10_000);
  assert.equal(document.activeElement, speed);
  assert.equal(surface.classList.contains("controls-idle"), false);
  speed.value = "1.5";
  speed.dispatch("change");
  assert.equal(find("#pl-video").playbackRate, 1.5);
  assert.equal(document.activeElement, surface);
  mock.timers.tick(2500);
  assert.equal(surface.classList.contains("controls-idle"), true);
});

test("playing controls hide after idle, and activity, a held button and pause show them", ({ mock }) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  play("10");
  const surface = find("#pl-media");
  const video = find("#pl-video");
  surface.dispatch("pointermove");
  mock.timers.tick(2500);
  assert.equal(surface.classList.contains("controls-idle"), true);
  press(surface, "ArrowRight");
  assert.equal(surface.classList.contains("controls-idle"), false);
  mock.timers.tick(2500);
  assert.equal(surface.classList.contains("controls-idle"), true);
  const volume = find("#pl-volume");
  volume.dispatch("pointerdown");
  mock.timers.tick(5000);
  assert.equal(surface.classList.contains("controls-idle"), false);
  volume.dispatch("pointerup", { pointerId: 1 });
  mock.timers.tick(2500);
  assert.equal(surface.classList.contains("controls-idle"), true);
  video.pause();
  video.dispatch("pause");
  mock.timers.tick(2500);
  assert.equal(surface.classList.contains("controls-idle"), false);
});

test("plain text in a card or player ends use of the search control", async () => {
  for (const getTarget of [() => card(clip("02")).querySelector(".library-kind"), () => find("#pl-title")]) {
    await enter(SITUATIONS[1]);
    getTarget().dispatch("pointerdown");
    finishFile();
    assert.equal(topOf(player()), 0);
    leave();
  }
});

test("the keyboard ownership table matches the player and surrounding controls", () => {
  const keys = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", " ", "k", "m", "f", "N", "P", "Escape"];
  for (const [selectors, reserved] of [
    [["#pl-media", "#pl-position", "#pl-toggle", "#pl-next", "#pl-mute", "#pl-fullscreen", "#pl-pip", "#pl-list"], []],
    [["#pl-volume", "#pl-speed"], keys.slice(0, 5)],
    [["#pl-audio", "#urls", "#library-search", "#library-sort", "#select-library"], keys],
  ]) {
    for (const selector of selectors) {
      for (const key of keys) {
        assert.equal(ownsPlaybackKey(find(selector), key), reserved.includes(key), selector + " " + key);
      }
    }
  }
});

test("returning to off-screen audio focuses the surface for five-second seeks", () => {
  play("20");
  center(clip("45"));
  const audio = find("#pl-audio");
  Object.assign(audio, { readyState: 2, duration: 40, currentTime: 10 });
  assert.equal(find("#library-playing").hidden, false);
  find("#library-back").click();
  assert.equal(document.activeElement, find("#pl-media"));
  press(document.activeElement, "ArrowRight");
  assert.equal(audio.currentTime, 15);
});
