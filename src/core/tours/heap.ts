// A binary min-heap of grid cells by cost, for the searches over the grid (ways up, ride-outs, the effort out).
// 64-bit costs: the prototype found 32-bit rounding made the search skip cells.

export class CellHeap {
  private costs = new Float64Array(1024);
  private cells = new Int32Array(1024);
  size = 0;

  push(cost: number, cell: number): void {
    if (this.size === this.costs.length) {
      const costs = new Float64Array(this.size * 2);
      const cells = new Int32Array(this.size * 2);
      costs.set(this.costs);
      cells.set(this.cells);
      this.costs = costs;
      this.cells = cells;
    }
    let k = this.size++;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (this.costs[p]! <= cost) break;
      this.costs[k] = this.costs[p]!;
      this.cells[k] = this.cells[p]!;
      k = p;
    }
    this.costs[k] = cost;
    this.cells[k] = cell;
  }

  /** The cheapest cell's cost; `popCell` then takes it off. */
  peekCost(): number {
    return this.costs[0]!;
  }

  popCell(): number {
    const top = this.cells[0]!;
    const n = --this.size;
    if (n > 0) {
      const cost = this.costs[n]!;
      const cell = this.cells[n]!;
      let k = 0;
      for (;;) {
        const l = 2 * k + 1;
        const r = l + 1;
        let m = k;
        let mc = cost;
        if (l < n && this.costs[l]! < mc) {
          m = l;
          mc = this.costs[l]!;
        }
        if (r < n && this.costs[r]! < mc) m = r;
        if (m === k) break;
        this.costs[k] = this.costs[m]!;
        this.cells[k] = this.cells[m]!;
        k = m;
      }
      this.costs[k] = cost;
      this.cells[k] = cell;
    }
    return top;
  }
}
