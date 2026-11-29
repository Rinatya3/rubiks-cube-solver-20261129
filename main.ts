// Rubik's Cube solver for make.fun rubiks-cube-solver-01.
// Two-phase (Kociemba) search: enumerate phase-1 solutions by increasing
// depth; at each G1 state, filter by the phase-2 lower bound and solve
// phase 2 optimally. Budgeted by a deterministic node count (never the
// clock), so two runs on the same set write the same bytes.
//
// Cube conventions (facelet order U,R,F,D,L,B; corner/edge numbering; the 18
// half-turn-metric moves) follow the kit's cube model, itself a port of
// cubejs 1.3.2 (MIT, Petri Lehtinen / Ludovic Fernandez).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cubie cube
const FACES = 'URFDLB';
// Basic quarter turns as cubie permutations + orientation deltas (U,R,F,D,L,B).
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];
function multiply(a, b) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { const j = b.cp[i]; cp[i] = a.cp[j]; co[i] = (a.co[j] + b.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { const j = b.ep[i]; ep[i] = a.ep[j]; eo[i] = (a.eo[j] + b.eo[i]) % 2; }
  return { cp, co, ep, eo };
}
const ID = () => ({ cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] });
// All 18 moves (face*3 + power), as cubies.
const MOVES = [];
for (let f = 0; f < 6; f++) {
  let cur = ID();
  for (let p = 0; p < 3; p++) { cur = multiply(cur, BASIC[f]); MOVES.push(cur); }
}

// Facelet tables (Kociemba order), for parsing cube.txt.
const fIdx = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fIdx('U', 9), fIdx('R', 1), fIdx('F', 3)], [fIdx('U', 7), fIdx('F', 1), fIdx('L', 3)],
  [fIdx('U', 1), fIdx('L', 1), fIdx('B', 3)], [fIdx('U', 3), fIdx('B', 1), fIdx('R', 3)],
  [fIdx('D', 3), fIdx('F', 9), fIdx('R', 7)], [fIdx('D', 1), fIdx('L', 9), fIdx('F', 7)],
  [fIdx('D', 7), fIdx('B', 9), fIdx('L', 7)], [fIdx('D', 9), fIdx('R', 9), fIdx('B', 7)],
];
const EDGE_FACELET = [
  [fIdx('U', 6), fIdx('R', 2)], [fIdx('U', 8), fIdx('F', 2)], [fIdx('U', 4), fIdx('L', 2)], [fIdx('U', 2), fIdx('B', 2)],
  [fIdx('D', 6), fIdx('R', 8)], [fIdx('D', 2), fIdx('F', 8)], [fIdx('D', 4), fIdx('L', 8)], [fIdx('D', 8), fIdx('B', 8)],
  [fIdx('F', 6), fIdx('R', 4)], [fIdx('F', 4), fIdx('L', 6)], [fIdx('B', 6), fIdx('L', 4)], [fIdx('B', 4), fIdx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function fromFacelets(s) {
  const c = ID();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    const c1 = s[CORNER_FACELET[i][(ori + 1) % 3]], c2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    c.cp[i] = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === c1 && cc[2] === c2);
    c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b), o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    c.ep[i] = j; c.eo[i] = o;
  }
  return c;
}

// ---------------------------------------------------------------- coordinates
const C = [];
for (let n = 0; n <= 12; n++) { C.push(new Array(13).fill(0)); C[n][0] = 1; for (let k = 1; k <= n; k++) C[n][k] = C[n - 1][k - 1] + C[n - 1][k]; }

const twistOf = (co) => { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + co[i]; return t; };
const flipOf = (eo) => { let t = 0; for (let i = 0; i < 11; i++) t = t * 2 + eo[i]; return t; };
function sliceOf(ep) {
  let s = 0, k = 4;
  for (let i = 11; i >= 0; i--) if (ep[i] >= 8) { s += C[i][k]; k--; }
  return s;
}
const SLICE_GOAL = sliceOf([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]); // 494
const fact = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function permRank(p) {
  let r = 0;
  for (let i = 0; i < p.length; i++) { let n = 0; for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) n++; r = r * (p.length - i) + n; }
  return r;
}
function permUnrank(r, n) {
  const p = new Array(n), avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) {
    const f = fact[n - 1 - i], idx = Math.floor(r / f);
    r -= idx * f; p[i] = avail.splice(idx, 1)[0];
  }
  return p;
}
const cpermOf = (cp) => permRank(cp);
function rankOf(p, n, off, sub) {
  let r = 0;
  for (let i = 0; i < n; i++) {
    let cnt = 0;
    const vi = p[off + i] - sub;
    for (let j = i + 1; j < n; j++) if (p[off + j] - sub < vi) cnt++;
    r = r * (n - i) + cnt;
  }
  return r;
}
const epermUDOf = (ep) => rankOf(ep, 8, 0, 0);
const spermOf = (ep) => rankOf(ep, 4, 8, 8);

// Representative cubies for coordinate move-table generation.
function cubieForTwist(t) {
  const c = ID(); let sum = 0;
  for (let i = 6; i >= 0; i--) { c.co[i] = t % 3; sum += c.co[i]; t = Math.floor(t / 3); }
  c.co[7] = (3 - (sum % 3)) % 3; return c;
}
function cubieForFlip(t) {
  const c = ID(); let sum = 0;
  for (let i = 10; i >= 0; i--) { c.eo[i] = t % 2; sum += c.eo[i]; t = Math.floor(t / 2); }
  c.eo[11] = sum % 2; return c;
}
function cubieForSlice(s) {
  const c = ID(); const pos = [];
  let k = 4;
  for (let i = 11; i >= 0 && k > 0; i--) { if (s >= C[i][k]) { s -= C[i][k]; pos.push(i); k--; } }
  const ud = [0, 1, 2, 3, 4, 5, 6, 7], sl = [8, 9, 10, 11];
  for (let i = 0; i < 12; i++) c.ep[i] = pos.includes(i) ? sl.shift() : ud.shift();
  return c;
}
function cubieForCperm(r) { const c = ID(); c.cp = permUnrank(r, 8); return c; }
function cubieForEpermUD(r) { const c = ID(); const p = permUnrank(r, 8); for (let i = 0; i < 8; i++) c.ep[i] = p[i]; return c; }
function cubieForSperm(r) { const c = ID(); const p = permUnrank(r, 4); for (let i = 0; i < 4; i++) c.ep[8 + i] = p[i] + 8; return c; }

function buildMoveTable(size, makeCubie, getCoord) {
  const tab = new Uint16Array(size * 18);
  for (let v = 0; v < size; v++) {
    const c = makeCubie(v);
    for (let m = 0; m < 18; m++) tab[v * 18 + m] = getCoord(multiply(c, MOVES[m]));
  }
  return tab;
}
const twistMove = buildMoveTable(2187, cubieForTwist, (c) => twistOf(c.co));
const flipMove = buildMoveTable(2048, cubieForFlip, (c) => flipOf(c.eo));
const sliceMove = buildMoveTable(495, cubieForSlice, (c) => sliceOf(c.ep));
const cpermMove = buildMoveTable(40320, cubieForCperm, (c) => cpermOf(c.cp));
const epermMove = buildMoveTable(40320, cubieForEpermUD, (c) => epermUDOf(c.ep));
const spermMove = buildMoveTable(24, cubieForSperm, (c) => spermOf(c.ep));

// Pruning tables via BFS over product coordinates.
const P2MOVES = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16]; // U,U2,U',R2,F2,D,D2,D',L2,B2
const ALLMOVES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
function buildPrune(sizeA, tabA, sizeB, tabB, goalA, goalB, moves) {
  const size = sizeA * sizeB;
  const tab = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  let qh = 0, qt = 0;
  const start = goalA * sizeB + goalB;
  tab[start] = 0; queue[qt++] = start;
  while (qh < qt) {
    const cur = queue[qh++], a = Math.floor(cur / sizeB), b = cur % sizeB, d = tab[cur] + 1;
    for (const m of moves) {
      const nxt = tabA[a * 18 + m] * sizeB + tabB[b * 18 + m];
      if (tab[nxt] < 0) { tab[nxt] = d; queue[qt++] = nxt; }
    }
  }
  return tab;
}
const twistSlicePrune = buildPrune(2187, twistMove, 495, sliceMove, 0, SLICE_GOAL, ALLMOVES);
const flipSlicePrune = buildPrune(2048, flipMove, 495, sliceMove, 0, SLICE_GOAL, ALLMOVES);
const twistFlipPrune = buildPrune(2187, twistMove, 2048, flipMove, 0, 0, ALLMOVES);
const cpermSpermPrune = buildPrune(40320, cpermMove, 24, spermMove, 0, 0, P2MOVES);
const epermSpermPrune = buildPrune(40320, epermMove, 24, spermMove, 0, 0, P2MOVES);
// Distance to fix corner permutation alone (any moves): a lower bound on
// the moves still needed to solve, valid in any state.
const cornerPermPrune = (() => {
  const tab = new Int8Array(40320).fill(-1);
  const q = new Int32Array(40320); let qh = 0, qt = 0;
  tab[0] = 0; q[qt++] = 0;
  while (qh < qt) {
    const cur = q[qh++], d = tab[cur] + 1;
    for (let m = 0; m < 18; m++) { const n = cpermMove[cur * 18 + m]; if (tab[n] < 0) { tab[n] = d; q[qt++] = n; } }
  }
  return tab;
})();

const h1 = (twist, flip, slice) => Math.max(
  twistSlicePrune[twist * 495 + slice],
  flipSlicePrune[flip * 495 + slice],
  twistFlipPrune[twist * 2048 + flip],
);
const h2 = (cp, ep, sp) => Math.max(cpermSpermPrune[cp * 24 + sp], epermSpermPrune[ep * 24 + sp]);

// ---------------------------------------------------------------- search
let nodes = 0, nodeBudget = 0, aborted = false;
const OPP = [3, 4, 5, 0, 1, 2]; // opposite face index
const skipMove = (face, prevFace) => face === prevFace || (prevFace >= 0 && face === OPP[prevFace] && face < prevFace);

// Phase 2: a solution with length <= maxDepth, or null. Single DFS bounded
// by maxDepth (heuristic-ordered), not iterative deepening.
const orderBuf2 = Array.from({ length: 24 }, () => new Int8Array(10));
function phase2(cperm, eperm, sperm, maxDepth) {
  const path = [];
  let found = null;
  function dfs(cp, ep, sp, depth, prevFace) {
    if (found !== null || aborted) return;
    if (++nodes > nodeBudget) { aborted = true; return; }
    if (cp === 0 && ep === 0 && sp === 0) { found = path.slice(); return; }
    if (depth === 0) return;
    const hh = h2(cp, ep, sp);
    if (hh > depth) return;
    const buf = orderBuf2[depth];
    for (let i = 0; i < 10; i++) {
      const m = P2MOVES[i];
      buf[i] = h2(cpermMove[cp * 18 + m], epermMove[ep * 18 + m], spermMove[sp * 18 + m]);
    }
    for (let want = hh - 1; want <= hh + 1; want++) {
      for (let i = 0; i < 10; i++) {
        if (buf[i] !== want) continue;
        const m = P2MOVES[i], face = (m / 3) | 0;
        if (skipMove(face, prevFace)) continue;
        path.push(m);
        dfs(cpermMove[cp * 18 + m], epermMove[ep * 18 + m], spermMove[sp * 18 + m], depth - 1, face);
        path.pop();
        if (found !== null || aborted) return;
      }
    }
  }
  dfs(cperm, eperm, sperm, maxDepth, -1);
  return found;
}

function simplify(moves) {
  let arr = moves.slice();
  let changed = true;
  while (changed) {
    changed = false;
    const out = [];
    for (const m of arr) {
      const face = (m / 3) | 0, pow = (m % 3) + 1;
      if (out.length && ((out[out.length - 1] / 3) | 0) === face) {
        const prevPow = (out[out.length - 1] % 3) + 1;
        const sum = (prevPow + pow) % 4;
        out.pop();
        if (sum !== 0) out.push(face * 3 + (sum - 1));
        changed = true;
      } else out.push(m);
    }
    arr = out;
  }
  return arr;
}

const orderBuf1 = Array.from({ length: 32 }, () => new Int8Array(18));
function solveDir(cube, budget) {
  nodes = 0; nodeBudget = budget; aborted = false;
  const twist0 = twistOf(cube.co), flip0 = flipOf(cube.eo), slice0 = sliceOf(cube.ep), cperm0 = cpermOf(cube.cp);
  if (twist0 === 0 && flip0 === 0 && slice0 === SLICE_GOAL && cperm0 === 0 &&
      epermUDOf(cube.ep) === 0 && spermOf(cube.ep) === 0) return [];
  let best = null;
  const path = [];
  const seenG1 = new Set();
  const epA = new Int8Array(12), epB = new Int8Array(12);
  // Enumerate phase-1 solutions of exactly `depth` moves; at each G1 state,
  // filter by the phase-2 lower bound, then solve phase 2 within the bound.
  function dfs1(twist, flip, slice, cperm, depth, prevFace) {
    if (aborted) return;
    if (++nodes > nodeBudget) { aborted = true; return; }
    if (depth === 0) {
      if (twist !== 0 || flip !== 0 || slice !== SLICE_GOAL) return;
      // Reconstruct edge permutation after the phase-1 path.
      let cur = epA, nxt = epB;
      cur.set(cube.ep);
      for (const m of path) {
        const mv = MOVES[m].ep;
        for (let i = 0; i < 12; i++) nxt[i] = cur[mv[i]];
        const t = cur; cur = nxt; nxt = t;
      }
      const eperm = epermUDOf(cur), sperm = spermOf(cur);
      const key = (cperm * 40320 + eperm) * 24 + sperm;
      if (seenG1.has(key)) return;
      seenG1.add(key);
      const d1 = path.length;
      if (best !== null && d1 + h2(cperm, eperm, sperm) >= best.length) return;
      const p2 = phase2(cperm, eperm, sperm, best === null ? 18 : best.length - d1 - 1);
      if (p2 !== null) {
        const full = simplify(path.concat(p2));
        if (best === null || full.length < best.length) best = full;
      }
      return;
    }
    const hh = h1(twist, flip, slice);
    if (hh > depth) return;
    // Total-length lower bound: moves made + max(phase-1 dist, corner-perm dist).
    if (best !== null) {
      const g = path.length;
      if (g + Math.max(hh, cornerPermPrune[cperm]) >= best.length) return;
    }
    const buf = orderBuf1[depth];
    for (let m = 0; m < 18; m++) {
      buf[m] = h1(twistMove[twist * 18 + m], flipMove[flip * 18 + m], sliceMove[slice * 18 + m]);
    }
    for (let want = hh - 1; want <= hh + 1; want++) {
      for (let m = 0; m < 18; m++) {
        if (buf[m] !== want) continue;
        const face = (m / 3) | 0;
        if (skipMove(face, prevFace)) continue;
        path.push(m);
        dfs1(twistMove[twist * 18 + m], flipMove[flip * 18 + m], sliceMove[slice * 18 + m], cpermMove[cperm * 18 + m], depth - 1, face);
        path.pop();
        if (aborted) return;
      }
    }
  }
  for (let d1 = h1(twist0, flip0, slice0); d1 <= 14; d1++) {
    if (best !== null && d1 >= best.length) break;
    dfs1(twist0, flip0, slice0, cperm0, d1, -1);
    if (aborted) break;
  }
  return best;
}

function invertCubie(c) {
  const inv = { cp: new Array(8), co: new Array(8), ep: new Array(12), eo: new Array(12) };
  for (let i = 0; i < 8; i++) inv.cp[c.cp[i]] = i;
  for (let i = 0; i < 8; i++) inv.co[i] = (3 - c.co[inv.cp[i]]) % 3;
  for (let i = 0; i < 12; i++) inv.ep[c.ep[i]] = i;
  for (let i = 0; i < 12; i++) inv.eo[i] = (2 - c.eo[inv.ep[i]]) % 2;
  return inv;
}
const invertMoves = (ms) => ms.slice().reverse().map((m) => ((m / 3) | 0) * 3 + (2 - (m % 3)));

function solveCube(cube, budget) {
  const fwd = solveDir(cube, budget);
  const inv = solveDir(invertCubie(cube), budget);
  const invSol = inv === null ? null : simplify(invertMoves(inv));
  if (fwd === null) return invSol;
  if (invSol === null) return fwd;
  return invSol.length < fwd.length ? invSol : fwd;
}

// ---------------------------------------------------------------- main
const NODE_BUDGET_PER_CUBE = 10000000;
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
for (const id of readdirSync(I).sort()) {
  const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = fromFacelets(text);
  const sol = solveCube(cube, NODE_BUDGET_PER_CUBE);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (sol === null ? '' : sol.map(moveName).join(' ')) + '\n');
}
