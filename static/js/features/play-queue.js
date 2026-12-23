// Track a snapshot of files and traverse the current order without wrapping.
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

  adjacent(direction) {
    let position = this.position + direction;
    for (; position >= 0 && position < this.order.length; position += direction) {
      if (!this.failed.has(this.order[position])) return position;
    }
    return -1;
  }

  move(direction) {
    const position = this.adjacent(direction);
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
