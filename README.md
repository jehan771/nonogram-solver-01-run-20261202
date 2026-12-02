# Nonogram Solver — Propagation, Probing and Search

[![Competition](https://make.fun/bounty/nonogram-solver-01-run-20261202)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Rank](https://make.fun/bounty/nonogram-solver-01-run-20261202)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Reward](https://make.fun/bounty/nonogram-solver-01-run-20261202)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

Entry for [nonogram-solver-01-run-20261202](https://make.fun/bounty/nonogram-solver-01-run-20261202)
("Build the best nonogram solver, 2 December 2026").

## Method

One program (`main.ts`, Node 22, no dependencies) answers all 10 instances
of a set in a single run:

1. **Exact line solving.** Each row/column is solved with a forward/backward
   DP over its block placements, consistent with the cells already known.
   A cell is forced when it takes the same value in every valid placement.
2. **Propagation.** A dirty-line queue re-solves only lines touched by a
   change, to a fixed point.
3. **Full probing.** For each unknown cell both values are tried
   (propagation on a copy). A branch that contradicts forces the other
   value; cells both branches agree on are forced too. Repeats until no
   progress.
4. **DFS.** Branch on the first unknown cell of the line with the fewest
   unknowns, filled first, with incremental propagation at depth.

## Determinism and budgets

All budgets are counted in **line solves** — no wall clock, no randomness,
no environment reads — so two runs on the same set are byte-identical.
Per instance by size: ≤700 cells → 150,000; ≤1,200 → 200,000; ≤2,600 →
400,000; larger → 25,000 line solves. A shared global cap of 500,000 line
solves covers the whole set. Instances are processed small first
(i001→i010), so the reliable solves get the budget first. An instance that
runs out of budget still writes a well-formed grid (unknowns as `.`), so it
counts as answered (0 points) instead of breaking the run.

## Measured scores (DEV — practice set, not final)

| Version | Practice DEV | Holdout H1 | Holdout H2 | Wall (local) |
| --- | --- | --- | --- | --- |
| v1 (probe restarts pass on progress) | 500,000 (5/10) | — | — | 13.0 s |
| v2 (probe continues the same pass) | **600,000 (6/10, i001–i006)** | **600,000 (6/10)** | **400,000 (4/10)** | **6.9 s** |

Upgrade attempts parked (no improvement, kept incumbent v2):

- Simulated annealing on the big tier (min-flips-per-line cost, seeded):
  i007 cost 1,880 → 166 after 2,000,000 flips / 77 s — not solved, and
  far too slow for the 60 s wall. Parked.
- Bigger big-tier cap (25k → 100k line solves per big instance): still
  600,000, wall 6.9 s → 22.0 s. Parked.
- H2's fresh draw is harder than practice: both 40–50 puzzles stall in
  probing (i005: 133k work, 2,157 → 1,107 unknowns; i006: 32k work,
  1,953 → 1,948), and DFS on ~1,100 unknowns does not finish — the
  known variance of this tier, not a budget-allocation bug (probe is
  essential: practice i005 needs 109k probe work to reach 26 unknowns).
  The 60–70 tier stays unsolved at every budget tried (reference search
  in the kit fails at 10M work).

House baseline line-guess 1.0.0, measured with the kit's local grader:
DEV 200,000 (2/10).

## Run locally

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## License

MIT — see `LICENSE`.
