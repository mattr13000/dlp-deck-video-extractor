// Compute the displayed Library order without modifying the source list.
export const LIBRARY_SORTS = ["newest", "oldest", "title", "shortest", "longest"];
export const LIBRARY_FILTERS = ["all", "video", "audio"];

function fold(text) {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")
    .replaceAll("œ", "oe").replaceAll("æ", "ae").replaceAll("ß", "ss");
}

function compareDuration(a, b, direction) {
  if (!Number.isFinite(a)) return Number.isFinite(b) ? 1 : 0;
  if (!Number.isFinite(b)) return -1;
  return direction * (a - b);
}

export function orderLibrary(items, { search = "", sort = "newest", filter = "all" }, language) {
  const query = fold(search.trim());
  const matches = items.filter(item => (filter === "all" || item.kind === filter)
    && (!query || fold(item.name).includes(query)));
  const title = new Intl.Collator(language, { numeric: true, sensitivity: "base" });
  const compare = {
    newest: (a, b) => b.modified - a.modified,
    oldest: (a, b) => a.modified - b.modified,
    title: (a, b) => title.compare(a.name, b.name),
    shortest: (a, b) => compareDuration(a.duration, b.duration, 1),
    longest: (a, b) => compareDuration(a.duration, b.duration, -1),
  };
  return matches.sort(compare[sort]);
}
