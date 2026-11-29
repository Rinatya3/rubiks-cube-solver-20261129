# Rubik's Cube Solver — make.fun rubiks-cube-solver-01

A two-phase (Kociemba) Rubik's Cube solver in a single dependency-free
`main.ts` (runs on Node 22+, no build step).

For each instance in `/input/<id>/cube.txt` (54-letter facelet string,
Kociemba order U,R,F,D,L,B) it writes a solving move sequence to
`/output/<id>/solution.txt` in half-turn metric notation
(`U`, `U2`, `U'`, ...).

## How it works

- Cubie-level cube model; coordinate move tables (twist, flip, slice,
  corner perm, UD-edge perm, slice-edge perm) and BFS pruning tables
  are generated at startup.
- Phase 1 enumerates solutions by increasing depth with heuristic
  move ordering; every G1 state reached is filtered by the phase-2
  lower bound and solved in phase 2 within the remaining length bound.
- The search runs on both the cube and its inverse, keeping the
  shorter solution.
- Deterministic: the budget is a fixed node count, never the clock,
  so two runs on the same set produce byte-identical output.

## Results (kit practice set)

- Practice score **692,912** vs the house two-phase baseline's 564,967
  (10/10 solved, lengths 16–21 vs par 14–16), ~24 s for the full set
  including table generation.

Cube conventions follow the kit's cube model, itself a port of
cubejs 1.3.2 (MIT, Petri Lehtinen / Ludovic Fernandez).

License: MIT.
