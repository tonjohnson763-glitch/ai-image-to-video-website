// Later selections and removals invalidate unfinished image reads.
export class VideoFrameGate {
  private latest = { first: 0, last: 0 };
  private pending = new Set<"first" | "last">();
  get busy() { return this.pending.size > 0; }
  cancel(slot: "first" | "last") {
    ++this.latest[slot];
    this.pending.delete(slot);
  }
  begin(slot: "first" | "last") {
    const id = ++this.latest[slot];
    this.pending.add(slot);
    const current = () => this.latest[slot] === id;
    return { current, finish: () => { if (current()) this.pending.delete(slot); } };
  }
}
