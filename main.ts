// Nonogram solver — exact line DP + dirty-line propagation + full probing + DFS.
//
// Method (from scratch, this session):
//  * Every line (row/column) is solved exactly with a forward/backward DP over
//    its block placements, consistent with the cells already known. A cell is
//    forced when it takes the same value in every valid placement.
//  * Propagation: a dirty-line queue re-solves only lines touched by a change,
//    to a fixed point.
//  * Probing: for each unknown cell both values are tried (propagation on a
//    copy). A branch that contradicts forces the other value; cells that both
//    branches agree on are forced too. Repeats until no progress.
//  * DFS: branch on the first unknown cell of the line with the fewest
//    unknowns, filled first, with incremental propagation at depth.
//  * Deterministic: every budget is counted in line solves. No wall clock,
//    no randomness, no environment reads. Two runs on the same set are
//    byte-identical.
//  * Budgets (line solves): per instance by size (<=700 cells: 150k;
//    <=1200: 200k; <=2600: 400k; larger: 25k), plus a 500k global cap shared
//    over the whole set. Instances are processed small first (i001..i010),
//    so the reliable solves get the budget first. An instance that runs out
//    of budget still writes a well-formed grid (unknowns as '.'), so it
//    counts as answered (0 points) instead of breaking the run.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const UNKNOWN = 0;
const EMPTY = 1;
const FILLED = 2;

// ---- deterministic work budget, counted in line solves ----
const GLOBAL_CAP = 500000;
let lineSolves = 0;
let instanceStart = 0;
let instanceCap = 150000;
const BUDGET = Symbol('budget-exceeded');
function charge(): void {
  lineSolves++;
  if (lineSolves - instanceStart > instanceCap || lineSolves > GLOBAL_CAP) throw BUDGET;
}

// ---- shared scratch for the line DP (no re-entrancy: solveLine is never nested) ----
let scrFwd = new Uint8Array(0);
let scrBwd = new Uint8Array(0);
let scrCanFill = new Uint8Array(0);
let scrCanEmpty = new Uint8Array(0);
let scrForced = new Int8Array(0);
function ensureScratch(n: number, m: number): void {
  const need = (n + 1) * (m + 1);
  if (scrFwd.length < need) {
    scrFwd = new Uint8Array(need);
    scrBwd = new Uint8Array(need);
  }
  if (scrCanFill.length < n) {
    scrCanFill = new Uint8Array(n);
    scrCanEmpty = new Uint8Array(n);
    scrForced = new Int8Array(n);
  }
}

// Solve one line exactly. `line` is length n with 0/1/2 cells.
// Returns null on contradiction, else the forced array (0 unknown, 1 empty,
// 2 filled; known cells copied through).
function solveLine(clue: number[], line: Int8Array): Int8Array | null {
  charge();
  const n = line.length;
  const m = clue.length;
  ensureScratch(n, m);
  const W = m + 1;
  const fwd = scrFwd;
  const bwd = scrBwd;
  const at = (i: number, k: number): number => i * W + k;
  fwd.fill(0, 0, (n + 1) * W);
  bwd.fill(0, 0, (n + 1) * W);
  // fwd[i][k]: first k blocks placed within the first i cells, consistent.
  fwd[at(0, 0)] = 1;
  for (let i = 1; i <= n; i++) {
    fwd[at(i, 0)] = fwd[at(i - 1, 0)] && line[i - 1] !== FILLED ? 1 : 0;
  }
  for (let i = 1; i <= n; i++) {
    for (let k = 1; k <= m; k++) {
      let ok = 0;
      if (fwd[at(i - 1, k)] && line[i - 1] !== FILLED) {
        ok = 1; // cell i-1 left empty
      } else {
        const b = clue[k - 1];
        if (i >= b) {
          let cellsOk = 1;
          for (let j = i - b; j < i; j++) {
            if (line[j] === EMPTY) { cellsOk = 0; break; }
          }
          if (cellsOk) {
            if (i - b === 0) {
              if (fwd[at(0, k - 1)]) ok = 1;
            } else if (line[i - b - 1] !== FILLED && fwd[at(i - b - 1, k - 1)]) {
              ok = 1; // block k-1 ends at i, separator cell i-b-1 empty
            }
          }
        }
      }
      fwd[at(i, k)] = ok;
    }
  }
  // bwd[i][k]: last k blocks placed within cells [i..n), consistent.
  bwd[at(n, 0)] = 1;
  for (let i = n - 1; i >= 0; i--) {
    bwd[at(i, 0)] = bwd[at(i + 1, 0)] && line[i] !== FILLED ? 1 : 0;
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let k = 1; k <= m; k++) {
      let ok = 0;
      if (bwd[at(i + 1, k)] && line[i] !== FILLED) {
        ok = 1; // cell i left empty
      } else {
        const b = clue[m - k];
        if (i + b <= n) {
          let cellsOk = 1;
          for (let j = i; j < i + b; j++) {
            if (line[j] === EMPTY) { cellsOk = 0; break; }
          }
          if (cellsOk) {
            if (i + b === n) {
              if (bwd[at(n, k - 1)]) ok = 1;
            } else if (line[i + b] !== FILLED && bwd[at(i + b + 1, k - 1)]) {
              ok = 1; // block m-k starts at i, separator cell i+b empty
            }
          }
        }
      }
      bwd[at(i, k)] = ok;
    }
  }
  if (!fwd[at(n, m)]) return null;

  const canFill = scrCanFill;
  const canEmpty = scrCanEmpty;
  canFill.fill(0, 0, n);
  canEmpty.fill(0, 0, n);
  // Cell j can be empty iff some split leaves it out of every block.
  for (let j = 0; j < n; j++) {
    if (line[j] === FILLED) continue;
    for (let k = 0; k <= m; k++) {
      if (fwd[at(j, k)] && bwd[at(j + 1, m - k)]) { canEmpty[j] = 1; break; }
    }
  }
  // Cell j can be filled iff some block placement covers it.
  for (let t = 0; t < m; t++) {
    const b = clue[t];
    for (let s = 0; s + b <= n; s++) {
      let cellsOk = 1;
      for (let j = s; j < s + b; j++) {
        if (line[j] === EMPTY) { cellsOk = 0; break; }
      }
      if (!cellsOk) continue;
      const pre = s === 0 ? (t === 0 ? 1 : 0)
        : line[s - 1] !== FILLED && fwd[at(s - 1, t)] ? 1 : 0;
      if (!pre) continue;
      const e = s + b;
      const suf = e === n ? (m - 1 - t === 0 ? 1 : 0)
        : line[e] !== FILLED && bwd[at(e + 1, m - 1 - t)] ? 1 : 0;
      if (!suf) continue;
      for (let j = s; j < e; j++) canFill[j] = 1;
    }
  }
  const forced = scrForced;
  for (let j = 0; j < n; j++) {
    if (line[j] !== UNKNOWN) { forced[j] = line[j]; continue; }
    if (canFill[j] && !canEmpty[j]) forced[j] = FILLED;
    else if (canEmpty[j] && !canFill[j]) forced[j] = EMPTY;
    else if (!canFill[j] && !canEmpty[j]) return null;
    else forced[j] = UNKNOWN;
  }
  return forced;
}

// ---- grid ----
interface Grid {
  w: number;
  h: number;
  cells: Int8Array;
}

function countUnknowns(g: Grid): number {
  let c = 0;
  for (let i = 0; i < g.cells.length; i++) if (g.cells[i] === UNKNOWN) c++;
  return c;
}

// Propagate to a fixed point. `seeds` (line ids: rows 0..H-1, cols H..H+W-1)
// limits the initial dirty set; null means every line (fresh grid).
// Returns 'solved' | 'stuck' | 'contradiction'. Throws BUDGET.
function propagate(g: Grid, rows: number[][], cols: number[][], seeds: number[] | null): string {
  const H = g.h;
  const W = g.w;
  const q: number[] = [];
  const inQ = new Uint8Array(H + W);
  const enqueue = (id: number): void => {
    if (!inQ[id]) { inQ[id] = 1; q.push(id); }
  };
  if (seeds === null) {
    for (let i = 0; i < H + W; i++) enqueue(i);
  } else {
    for (const id of seeds) enqueue(id);
  }
  const buf = new Int8Array(Math.max(W, H));
  let unknowns = countUnknowns(g);
  if (unknowns === 0) return 'solved';
  let qi = 0;
  while (qi < q.length) {
    const id = q[qi++];
    inQ[id] = 0;
    const isRow = id < H;
    const idx = isRow ? id : id - H;
    const clue = isRow ? rows[idx] : cols[idx];
    const len = isRow ? W : H;
    if (isRow) {
      for (let x = 0; x < W; x++) buf[x] = g.cells[idx * W + x];
    } else {
      for (let y = 0; y < H; y++) buf[y] = g.cells[y * W + idx];
    }
    const forced = solveLine(clue, buf.subarray(0, len));
    if (forced === null) return 'contradiction';
    for (let j = 0; j < len; j++) {
      if (buf[j] === UNKNOWN && forced[j] !== UNKNOWN) {
        const x = isRow ? j : idx;
        const y = isRow ? idx : j;
        g.cells[y * W + x] = forced[j];
        unknowns--;
        enqueue(y);
        enqueue(H + x);
      }
    }
    if (unknowns === 0) return 'solved';
  }
  return 'stuck';
}

// Full probing on a grid at a fixed point. Returns 'solved' | 'stuck' |
// 'contradiction'. Throws BUDGET.
function probe(g: Grid, rows: number[][], cols: number[][]): string {
  for (;;) {
    const cells: number[] = [];
    for (let i = 0; i < g.cells.length; i++) {
      if (g.cells[i] === UNKNOWN) cells.push(i);
    }
    if (cells.length === 0) return 'solved';
    let progress = false;
    for (const c of cells) {
      if (g.cells[c] !== UNKNOWN) continue;
      const y = Math.floor(c / g.w);
      const x = c % g.w;
      const seeds = [y, g.h + x];
      const branches: (Int8Array | 'contra')[] = [];
      for (const v of [FILLED, EMPTY]) {
        const trial: Grid = { w: g.w, h: g.h, cells: Int8Array.from(g.cells) };
        trial.cells[c] = v;
        const st = propagate(trial, rows, cols, seeds);
        branches.push(st === 'contradiction' ? 'contra' : trial.cells);
      }
      if (branches[0] === 'contra' && branches[1] === 'contra') return 'contradiction';
      const changed: number[] = [c];
      if (branches[0] === 'contra') {
        g.cells[c] = EMPTY;
        progress = true;
      } else if (branches[1] === 'contra') {
        g.cells[c] = FILLED;
        progress = true;
      } else {
        const a = branches[0] as Int8Array;
        const b = branches[1] as Int8Array;
        for (let i = 0; i < g.cells.length; i++) {
          if (g.cells[i] === UNKNOWN && a[i] !== UNKNOWN && a[i] === b[i]) {
            g.cells[i] = a[i];
            changed.push(i);
          }
        }
        if (changed.length > 1) progress = true;
      }
      if (progress) {
        // Re-propagate from every line touched by a forced cell, then keep
        // scanning the remaining cells of this same pass (no restart: a
        // restart would re-probe cells already tried in this pass).
        const seedSet = new Set<number>();
        for (const cell of changed) {
          seedSet.add(Math.floor(cell / g.w));
          seedSet.add(g.h + (cell % g.w));
        }
        const st = propagate(g, rows, cols, [...seedSet]);
        if (st === 'contradiction') return 'contradiction';
        if (st === 'solved') return 'solved';
      }
    }
    if (!progress) return 'stuck';
  }
}

// DFS on a grid at a fixed point. Branch: first unknown cell of the line
// with the fewest unknowns, filled first. Returns a solved grid or null.
// Throws BUDGET.
function dfs(g: Grid, rows: number[][], cols: number[][], depth: number): Grid | null {
  if (depth > 4000) return null;
  let bestCount = Infinity;
  let bestIsRow = true;
  let bestIdx = 0;
  for (let y = 0; y < g.h; y++) {
    let cnt = 0;
    for (let x = 0; x < g.w; x++) if (g.cells[y * g.w + x] === UNKNOWN) cnt++;
    if (cnt > 0 && cnt < bestCount) { bestCount = cnt; bestIsRow = true; bestIdx = y; }
  }
  for (let x = 0; x < g.w; x++) {
    let cnt = 0;
    for (let y = 0; y < g.h; y++) if (g.cells[y * g.w + x] === UNKNOWN) cnt++;
    if (cnt > 0 && cnt < bestCount) { bestCount = cnt; bestIsRow = false; bestIdx = x; }
  }
  if (bestCount === Infinity) return g; // no unknowns left: solved
  let c = -1;
  if (bestIsRow) {
    for (let x = 0; x < g.w; x++) {
      if (g.cells[bestIdx * g.w + x] === UNKNOWN) { c = bestIdx * g.w + x; break; }
    }
  } else {
    for (let y = 0; y < g.h; y++) {
      if (g.cells[y * g.w + bestIdx] === UNKNOWN) { c = y * g.w + bestIdx; break; }
    }
  }
  const y = Math.floor(c / g.w);
  const x = c % g.w;
  const seeds = [y, g.h + x];
  for (const v of [FILLED, EMPTY]) {
    const trial: Grid = { w: g.w, h: g.h, cells: Int8Array.from(g.cells) };
    trial.cells[c] = v;
    const st = propagate(trial, rows, cols, seeds);
    if (st === 'contradiction') continue;
    if (st === 'solved') return trial;
    const r = dfs(trial, rows, cols, depth + 1);
    if (r !== null) return r;
  }
  return null;
}

// Solve one instance. Returns the grid (unknowns left as UNKNOWN).
function solveInstance(w: number, h: number, rows: number[][], cols: number[][], cap: number): Int8Array {
  instanceStart = lineSolves;
  instanceCap = cap;
  const g: Grid = { w, h, cells: new Int8Array(w * h) };
  try {
    let st = propagate(g, rows, cols, null);
    if (st === 'stuck') st = probe(g, rows, cols);
    if (st === 'solved') return g.cells;
    if (st === 'stuck') {
      const r = dfs(g, rows, cols, 0);
      if (r !== null) return r.cells;
    }
    return g.cells; // best effort (may hold unknowns)
  } catch (e) {
    if (e === BUDGET) return g.cells; // budget spent: best effort
    throw e;
  }
}

function parsePuzzle(text: string): { w: number; h: number; rows: number[][]; cols: number[][] } {
  const lines = text.trim().split('\n');
  const parts = lines[0].trim().split(/\s+/).map(Number);
  const w = parts[0];
  const h = parts[1];
  const clue = (l: string): number[] => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  const rows = lines.slice(1, 1 + h).map(clue);
  const cols = lines.slice(1 + h, 1 + h + w).map(clue);
  return { w, h, rows, cols };
}

function main(): void {
  const ids = readdirSync(INPUT).sort();
  for (const id of ids) {
    const puzzlePath = join(INPUT, id, 'puzzle.txt');
    if (!existsSync(puzzlePath)) continue;
    const { w, h, rows, cols } = parsePuzzle(readFileSync(puzzlePath, 'utf8'));
    const cells = w * h;
    const cap = cells <= 700 ? 150000 : cells <= 1200 ? 200000 : cells <= 2600 ? 400000 : 25000;
    const solved = solveInstance(w, h, rows, cols, cap);
    const outLines: string[] = [];
    for (let y = 0; y < h; y++) {
      let s = '';
      for (let x = 0; x < w; x++) s += solved[y * w + x] === FILLED ? '#' : '.';
      outLines.push(s);
    }
    // Create only the instance's own output directory; never touch /output itself.
    mkdirSync(join(OUTPUT, id), { recursive: true });
    writeFileSync(join(OUTPUT, id, 'solution.txt'), outLines.join('\n') + '\n');
  }
}

main();
