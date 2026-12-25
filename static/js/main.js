// Entry point: wire every feature, then start (language, preferences, server link, status).
import { app } from "./core/state.js";
import { initLangSwitch, lang, pickLang, setLang, storedLang } from "./i18n/i18n.js";
import { initAnalysis } from "./features/analysis.js";
import { initDownload } from "./features/download.js";
import { initFilename } from "./features/filename.js";
import { initFiles } from "./features/files.js";
import { initFileMenu } from "./features/file-menu.js";
import { initHistory } from "./features/history.js";
import { initHoverPreview } from "./features/hover-preview.js";
import { initLibrary } from "./features/library.js";
import { initInstaller } from "./features/installer.js";
import { loadPrefs, migrateOldSettings } from "./features/prefs.js";
import { initPlaylists } from "./features/playlists.js";
import { initPlayer } from "./features/player.js";
import { initQueue } from "./features/queue.js";
import { connectServer, initServerLink } from "./features/server-link.js";
import { initSettings } from "./features/settings.js";
import { initStatus, refreshStatus } from "./features/status.js";
import { initTabs } from "./features/tabs.js";

// Each init* hooks its buttons and its re-render on language change (before the first setLang)
initLangSwitch();
initServerLink();
initStatus();
initSettings();
initInstaller();
initAnalysis();
initFilename();
initDownload();
initQueue();
initHistory();
initFiles();
initPlayer();
initLibrary();
initHoverPreview();
initPlaylists();
initFileMenu();
initTabs();

migrateOldSettings();
// Language: saved choice > OS language (from the server) > browser language > English
setLang(pickLang(null));   // also renders the queue and the history for the first time
loadPrefs();
connectServer();
refreshStatus().then(() => {
  if (!storedLang() && app.status.os_lang && app.status.os_lang !== lang) setLang(app.status.os_lang);
});
