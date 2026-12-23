// Formatting helpers (pure functions).
export const AUDIO_EXT = /\.(mp3|m4a|opus|ogg|flac|wav|aac|webm)$/i;
export const VIDEO_EXT = /\.(mp4|mkv|webm|mov)$/i;

export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[c]));
export const fmtBytes = b => !b ? ""
  : b < 1048576 ? (b / 1024).toFixed(0) + " KB"
  : b < 1073741824 ? (b / 1048576).toFixed(1) + " MB"
  : (b / 1073741824).toFixed(2) + " GB";
export const fmtTime = s => {
  if (s == null) return "";
  s = Math.round(s);
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
  return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(x).padStart(2, "0");
};
export const baseName = p => p.split(/[\\/]/).pop();
export const fileUrl = (p, dl) => `/file?path=${encodeURIComponent(p)}${dl ? "&dl=1" : ""}`;
