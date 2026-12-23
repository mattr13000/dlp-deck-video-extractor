// Track a snapshot of files, traverse its order and calculate passage boundaries.
export class PlayQueue {
  constructor(items, path, random = Math.random) {
    this.items = items.map(item => ({ ...item }));
    this.order = this.items.map((_, index) => index);
    this.position = this.items.findIndex(item => item.path === path);
    this.failed = new Set();
    this.random = random;
    this.shuffle = false;
  }

  get index() { return this.order[this.position]; }
  get current() { return this.items[this.index]; }

  select(index) {
    const position = this.order.indexOf(index);
    if (position === -1) return false;
    this.position = position;
    return true;
  }

  fail() { this.failed.add(this.index); }

  adjacent(direction, wrap = false) {
    const length = this.order.length;
    for (let offset = 1; offset < length; offset++) {
      const next = this.position + offset * direction;
      if (!wrap && (next < 0 || next >= length)) break;
      const position = (next + length) % length;
      if (!this.failed.has(this.order[position])) return position;
    }
    return -1;
  }

  move(direction, wrap = false) {
    const position = this.adjacent(direction, wrap);
    if (position === -1) return false;
    this.position = position;
    return true;
  }

  setShuffle(enabled) {
    if (this.shuffle === enabled) return;
    const current = this.index;
    this.shuffle = enabled;
    this.order = this.items.map((_, index) => index);
    if (enabled && current !== undefined) {
      this.order.splice(current, 1);
      for (let index = this.order.length - 1; index > 0; index--) {
        const other = Math.floor(this.random() * (index + 1));
        [this.order[index], this.order[other]] = [this.order[other], this.order[index]];
      }
      this.order.unshift(current);
    }
    this.select(current);
  }
}

export function setPassagePoint(passage, point, time) {
  if (point === "a") return time < passage.b ? { ...passage, a: time } : { a: time };
  if (passage.a === undefined || time <= passage.a) return null;
  return { ...passage, b: time };
}

export function passageTarget({ a, b }, time, ended) {
  return b !== undefined && (ended || time >= b) ? a : undefined;
}
