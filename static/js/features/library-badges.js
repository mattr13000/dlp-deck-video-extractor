// Convert video dimensions to the standard labels used on Library thumbnails.
const QUALITY_LEVELS = [
  [4320, "8K"], [2160, "4K"], [1440, "1440p"], [1080, "1080p"],
  [720, "720p"], [480, "480p"], [360, "360p"], [240, "240p"], [144, "144p"],
];
const CROP_TOLERANCE = 9;

export function qualityLabel(width, height) {
  if (![width, height].every(side => Number.isFinite(side) && side > 0)) return "";
  const lines = Math.max(Math.min(width, height), Math.max(width, height) * 9 / 16);
  return QUALITY_LEVELS.find(([minimum]) => lines + CROP_TOLERANCE >= minimum)?.[1] ?? "";
}
