// State shared between features. Who writes each field is named on the right.
export const app = {
  status: {},        // GET /api/status: versions, tools, settings           (features/status.js)
  setup: null,       // GET /api/setup: dependencies and their installers    (features/status.js, installer.js)
  mode: "video",     // "video" | "audio"                                     (features/prefs.js)
  lastProbe: null,   // { url, info } of the last successful analysis         (features/analysis.js)
  jobsById: {},      // jobs of the last queue render                         (features/queue.js)
  leaving: false,    // a reload we start ourselves: no "leave the page?"     (features/server-link.js)
};
