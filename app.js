// Keyingi yurish: a board to set any position on, by dragging or tapping
// pieces, and a button that asks Stockfish, running in the browser as a Web
// Worker, for the next move of the side to move.
import { Chess, validateFen } from "./vendor/chess.js";

const FILES = "abcdefgh";
const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const TYPES = ["k", "q", "r", "b", "n", "p"];
// The filled glyphs for both sides, coloured by CSS; U+FE0E keeps phones
// from drawing the pawn as an emoji.
const GLYPH = { k: "\u265A", q: "\u265B", r: "\u265C", b: "\u265D", n: "\u265E", p: "\u265F" };
const TEXT = "\uFE0E";
const PIECE_NAME = { k: "shoh", q: "farzin", r: "ruh", b: "fil", n: "ot", p: "piyoda" };
const ENGINE_NAME = "Stockfish 19";
const PV_SHOWN = 12;
const DRAG_START = 6; // pixels a press moves before it is a drag

const $ = (id) => document.getElementById(id);

const state = {
  board: new Map(), // square -> { color, type }
  turn: "w",
  castling: { K: true, Q: true, k: true, q: true }, // what the boxes allow
  ep: "-",
  halfmove: 0,
  fullmove: 1,
  flipped: false,
  selected: null, // { from: square, piece } or { spare: piece } or { erase: true }
  promotion: null, // { from, to } while the piece is being chosen
  history: [], // FENs; the arrows walk it
  index: -1,
  live: null, // the running search's latest line
  result: null, // { fen, info, movetime } of the last finished search
  searching: false,
  error: "",
  movetime: 3000,
};

// ---------- the position ----------

// setFen puts a FEN on the board. It accepts positions chess.js would
// refuse (no kings, pawns on the last rank): the board is an editor, and
// what is wrong is said when the engine is asked.
function setFen(text) {
  const [placement, turn = "w", castling = "-", ep = "-", half = "0", full = "1"] = text.trim().split(/\s+/);
  const rows = (placement || "").split("/");
  if (rows.length !== 8) throw new Error("taxtada 8 ta qator bo'lishi kerak");
  const board = new Map();
  rows.forEach((row, i) => {
    let file = 0;
    for (const ch of row) {
      if (ch >= "1" && ch <= "8") {
        file += Number(ch);
        continue;
      }
      const type = ch.toLowerCase();
      if (!TYPES.includes(type)) throw new Error(`noma'lum belgi "${ch}"`);
      if (file > 7) break;
      board.set(FILES[file] + (8 - i), { color: ch === type ? "b" : "w", type });
      file++;
    }
    if (file !== 8) throw new Error(`${8 - i}-qatorda 8 ta katak bo'lishi kerak`);
  });
  if (turn !== "w" && turn !== "b") throw new Error("navbat w yoki b bo'lishi kerak");
  state.board = board;
  state.turn = turn;
  state.castling = { K: castling.includes("K"), Q: castling.includes("Q"), k: castling.includes("k"), q: castling.includes("q") };
  state.ep = /^[a-h][36]$/.test(ep) ? ep : "-";
  state.halfmove = Math.max(0, Number(half) || 0);
  state.fullmove = Math.max(1, Number(full) || 1);
}

function has(square, color, type) {
  const p = state.board.get(square);
  return Boolean(p && p.color === color && p.type === type);
}

// castlingPossible is whether king and rook stand where the right needs them.
function castlingPossible(right) {
  switch (right) {
    case "K": return has("e1", "w", "k") && has("h1", "w", "r");
    case "Q": return has("e1", "w", "k") && has("a1", "w", "r");
    case "k": return has("e8", "b", "k") && has("h8", "b", "r");
    default: return has("e8", "b", "k") && has("a8", "b", "r");
  }
}

function boardFen() {
  const rows = [];
  for (let rank = 8; rank >= 1; rank--) {
    let row = "";
    let empty = 0;
    for (const file of FILES) {
      const p = state.board.get(file + rank);
      if (!p) {
        empty++;
        continue;
      }
      if (empty) row += empty;
      empty = 0;
      row += p.color === "w" ? p.type.toUpperCase() : p.type;
    }
    rows.push(row + (empty || ""));
  }
  return rows.join("/");
}

function currentFen() {
  const castling = ["K", "Q", "k", "q"].filter((r) => state.castling[r] && castlingPossible(r)).join("") || "-";
  return `${boardFen()} ${state.turn} ${castling} ${state.ep} ${state.halfmove} ${state.fullmove}`;
}

// game is the position as chess.js sees it, or null when it is not legal.
function game() {
  const fen = currentFen();
  if (problem(fen)) return null;
  try {
    return new Chess(fen);
  } catch {
    return null;
  }
}

// problem is why the engine cannot be asked about this position, or "".
function problem(fen) {
  const kings = { w: 0, b: 0 };
  for (const [square, p] of state.board) {
    if (p.type === "k") kings[p.color]++;
    if (p.type === "p" && (square[1] === "1" || square[1] === "8")) return `${square} dagi piyoda 1- yoki 8-qatorda turolmaydi.`;
  }
  if (kings.w !== 1) return "Taxtada bitta oq shoh bo'lishi kerak.";
  if (kings.b !== 1) return "Taxtada bitta qora shoh bo'lishi kerak.";
  const valid = validateFen(fen);
  if (!valid.ok) return valid.error;
  const other = fen.replace(/ [wb] /, state.turn === "w" ? " b " : " w ");
  try {
    if (new Chess(other).inCheck()) return `${state.turn === "w" ? "Qora" : "Oq"} shoh shah ostida, lekin navbat ${state.turn === "w" ? "oqda" : "qorada"}. Navbatni tekshiring.`;
  } catch (err) {
    return err.message;
  }
  return "";
}

// ---------- history ----------

function record() {
  const fen = currentFen();
  if (state.history[state.index] === fen) return;
  state.history = state.history.slice(0, state.index + 1);
  state.history.push(fen);
  state.index = state.history.length - 1;
}

function goTo(index) {
  if (index < 0 || index >= state.history.length) return;
  state.index = index;
  setFen(state.history[index]);
  changed({ record: false });
}

// changed follows every change of the position: what was worked out for
// the old one goes.
function changed({ record: keep = true, keepSpare = false } = {}) {
  if (!(keepSpare && state.selected && !state.selected.from)) state.selected = null;
  state.promotion = null;
  state.result = null;
  state.live = null;
  state.error = "";
  hidePromotion();
  if (state.searching) {
    state.searching = false;
    engine.cancel();
  }
  if (keep) record();
  syncHash();
  render();
}

// ---------- editing ----------

function drop(from, piece, to) {
  if (from === to) return;
  if (from && tryMove(from, to)) return;
  if (from) state.board.delete(from);
  state.board.set(to, piece);
  state.ep = "-";
  state.halfmove = 0;
  changed();
}

// tryMove plays from-to as a move when it is a legal one, so that a game
// can be followed on the board: the turn passes and castling and en passant
// follow the rules.
function tryMove(from, to) {
  const g = game();
  if (!g) return false;
  const moves = g.moves({ square: from, verbose: true }).filter((m) => m.to === to);
  if (!moves.length) return false;
  if (moves.some((m) => m.promotion)) {
    state.promotion = { from, to };
    showPromotion(g.turn());
    render();
    return true;
  }
  play(g, { from, to });
  return true;
}

function play(g, move) {
  g.move(move);
  setFen(g.fen());
  changed();
}

function removeAt(square) {
  if (!state.board.has(square)) return;
  state.board.delete(square);
  state.ep = "-";
  changed({ keepSpare: true });
}

// placeSpare puts a new piece on a square; a tap on the same piece takes it
// off again.
function placeSpare(piece, square, { toggle = false } = {}) {
  const here = state.board.get(square);
  if (toggle && here && here.color === piece.color && here.type === piece.type) {
    removeAt(square);
    return;
  }
  state.board.set(square, { ...piece });
  state.ep = "-";
  state.halfmove = 0;
  changed({ keepSpare: true });
}

function tapSquare(square) {
  const sel = state.selected;
  const piece = state.board.get(square);
  if (sel?.erase) return removeAt(square);
  if (sel?.spare) return placeSpare(sel.spare, square, { toggle: true });
  if (sel?.from) {
    if (square === sel.from) state.selected = null;
    else if (piece && piece.color === sel.piece.color) state.selected = { from: square, piece };
    else return drop(sel.from, sel.piece, square);
    return render();
  }
  state.selected = piece ? { from: square, piece } : null;
  render();
}

function tapSpare(button) {
  const key = button.dataset.piece;
  const same = state.selected && !state.selected.from && spareKey(state.selected) === key;
  if (same) state.selected = null;
  else if (key === "x") state.selected = { erase: true };
  else state.selected = { spare: { color: key[0], type: key[1] } };
  render();
}

function spareKey(sel) {
  if (sel.erase) return "x";
  return sel.spare.color + sel.spare.type;
}

// ---------- dragging ----------

let press = null; // { from, spare, piece, x, y, id, moved, ghost, source }

function onPress(e, from, spare, piece) {
  if (state.promotion || e.button > 0) return;
  press = { from, spare, piece, x: e.clientX, y: e.clientY, id: e.pointerId, moved: false, ghost: null, source: e.currentTarget, el: e.target };
}

document.addEventListener("pointermove", (e) => {
  if (!press || e.pointerId !== press.id) return;
  if (!press.moved) {
    if (!press.piece || Math.hypot(e.clientX - press.x, e.clientY - press.y) < DRAG_START) return;
    press.moved = true;
    startGhost();
  }
  moveGhost(e.clientX, e.clientY);
  markHover(e.clientX, e.clientY);
  e.preventDefault();
});

document.addEventListener("pointerup", (e) => {
  if (!press || e.pointerId !== press.id) return;
  const p = press;
  press = null;
  if (!p.moved) {
    if (p.spare) tapSpare(p.el.closest(".spare"));
    else if (p.from) tapSquare(p.from);
    return;
  }
  endGhost(p);
  const target = squareAt(e.clientX, e.clientY);
  if (target) {
    if (p.from) drop(p.from, p.piece, target);
    else placeSpare(p.piece, target);
  } else if (p.from) {
    state.board.delete(p.from);
    state.ep = "-";
    changed();
  } else {
    render();
  }
});

document.addEventListener("pointercancel", (e) => {
  if (!press || e.pointerId !== press.id) return;
  if (press.moved) endGhost(press);
  press = null;
  render();
});

function startGhost() {
  const ghost = document.createElement("div");
  ghost.className = "ghost";
  const size = $("board").getBoundingClientRect().width / 8;
  ghost.style.width = ghost.style.height = `${size}px`;
  ghost.append(pieceSpan(press.piece));
  document.body.append(ghost);
  press.ghost = ghost;
  press.size = size;
  if (press.from) $("board").querySelector(`[data-square="${press.from}"]`)?.classList.add("dragging");
}

function moveGhost(x, y) {
  press.ghost.style.left = `${x - press.size / 2}px`;
  press.ghost.style.top = `${y - press.size / 2}px`;
}

function endGhost(p) {
  p.ghost?.remove();
  for (const el of $("board").querySelectorAll(".dragging, .hover")) el.classList.remove("dragging", "hover");
}

function squareAt(x, y) {
  const el = document.elementFromPoint(x, y);
  return el?.closest?.(".sq")?.dataset.square || null;
}

function markHover(x, y) {
  const square = squareAt(x, y);
  for (const el of $("board").querySelectorAll(".hover")) if (el.dataset.square !== square) el.classList.remove("hover");
  if (square) $("board").querySelector(`[data-square="${square}"]`)?.classList.add("hover");
}

$("board").addEventListener("pointerdown", (e) => {
  const el = e.target.closest(".sq");
  if (!el) return;
  const square = el.dataset.square;
  onPress(e, square, null, state.board.get(square) || null);
});

for (const id of ["spares-top", "spares-bottom"]) {
  $(id).addEventListener("pointerdown", (e) => {
    const b = e.target.closest(".spare");
    if (!b) return;
    const key = b.dataset.piece;
    const piece = key === "x" ? null : { color: key[0], type: key[1] };
    onPress(e, null, key, piece);
  });
}

// Keyboard users press Enter or Space on a square or a spare piece.
document.addEventListener("click", (e) => {
  if (e.detail !== 0) return; // pointer clicks are handled above
  const sq = e.target.closest(".sq");
  if (sq) return tapSquare(sq.dataset.square);
  const spare = e.target.closest(".spare");
  if (spare) tapSpare(spare);
});

// ---------- promotion ----------

function showPromotion(color) {
  const box = $("promo");
  box.replaceChildren(
    ...["q", "r", "b", "n"].map((type) => {
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.type = type;
      b.setAttribute("aria-label", PIECE_NAME[type]);
      b.append(pieceSpan({ color, type }));
      return b;
    }),
  );
  box.hidden = false;
}

function hidePromotion() {
  $("promo").hidden = true;
}

$("promo").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  const promotion = state.promotion;
  state.promotion = null;
  hidePromotion();
  const g = game();
  if (b && promotion && g) play(g, { ...promotion, promotion: b.dataset.type });
  else render();
});

// ---------- the engine ----------

// Engine speaks UCI with Stockfish in a worker. One search runs at a time: a
// new position cancels the one running, and its results are dropped.
class Engine {
  constructor({ onReady, onInfo, onDone, onFail }) {
    this.onReady = onReady;
    this.onInfo = onInfo;
    this.onDone = onDone;
    this.ready = false;
    this.busy = false;
    this.dropping = false;
    this.pending = null;
    this.current = null;
    try {
      this.worker = new Worker("engine/stockfish-19-lite-single.js");
    } catch (err) {
      onFail(err);
      return;
    }
    this.worker.onmessage = (e) => this.line(String(e.data));
    this.worker.onerror = (e) => onFail(e);
    this.send("uci");
  }

  send(cmd) {
    this.worker.postMessage(cmd);
  }

  line(text) {
    if (text === "uciok") {
      this.send("isready");
    } else if (text === "readyok") {
      if (!this.ready) {
        this.ready = true;
        this.onReady();
      }
      this.next();
    } else if (text.startsWith("info ")) {
      const info = parseInfo(text);
      if (info && this.current && !this.dropping) this.onInfo(this.current, info);
    } else if (text.startsWith("bestmove")) {
      const job = this.current;
      const dropped = this.dropping;
      this.busy = false;
      this.dropping = false;
      this.current = null;
      if (job && !dropped) this.onDone(job, text.split(" ")[1]);
      this.next();
    }
  }

  analyze(fen, movetime) {
    this.pending = { fen, movetime };
    this.cancelRunning();
    this.next();
  }

  // finish stops the running search early and keeps what it found.
  finish() {
    if (this.busy && !this.dropping) this.send("stop");
  }

  cancel() {
    this.pending = null;
    this.cancelRunning();
  }

  cancelRunning() {
    if (this.busy && !this.dropping) {
      this.dropping = true;
      this.send("stop");
    }
  }

  next() {
    if (!this.ready || this.busy || !this.pending) return;
    const job = this.pending;
    this.pending = null;
    this.current = job;
    this.busy = true;
    this.send("ucinewgame");
    this.send(`position fen ${job.fen}`);
    this.send(`go movetime ${job.movetime}`);
  }
}

// parseInfo is an "info" line's depth, score and moves, or null for a line
// without them or with a score that is only a bound.
function parseInfo(text) {
  const t = text.split(" ");
  const info = {};
  for (let i = 1; i < t.length; i++) {
    switch (t[i]) {
      case "depth":
        info.depth = Number(t[++i]);
        break;
      case "multipv":
        if (t[++i] !== "1") return null;
        break;
      case "score":
        info.kind = t[++i];
        info.value = Number(t[++i]);
        if (t[i + 1] === "lowerbound" || t[i + 1] === "upperbound") return null;
        break;
      case "pv":
        info.pv = t.slice(i + 1);
        i = t.length;
        break;
    }
  }
  return info.pv && info.pv.length && info.kind ? info : null;
}

const engine = new Engine({
  onReady() {
    render();
  },
  onInfo(job, info) {
    if (job.fen !== currentFen()) return;
    state.live = info;
    renderSoon();
  },
  onDone(job) {
    if (job.fen !== currentFen()) return;
    state.searching = false;
    const info = state.live;
    state.result = info ? { fen: job.fen, info, movetime: job.movetime } : null;
    if (!info) state.error = "Dvigatel yurish topmadi.";
    state.live = null;
    renderSoon();
  },
  onFail() {
    state.error = "Dvigatel ishga tushmadi. Sahifani yangilang yoki boshqa brauzerda oching.";
    renderSoon();
  },
});

$("calc").addEventListener("click", () => {
  if (state.searching) {
    engine.finish();
    return;
  }
  const fen = currentFen();
  state.error = problem(fen);
  state.result = null;
  if (!state.error) {
    const g = new Chess(fen);
    if (g.isCheckmate()) state.error = `Bu mot: ${g.turn() === "w" ? "qora" : "oq"} yutgan.`;
    else if (g.isStalemate()) state.error = "Bu pat: yuradigan yurish yo'q, durang.";
    else if (g.isInsufficientMaterial()) state.error = "Durang: mot qilishga dona yetmaydi.";
  }
  if (state.error) {
    render();
    return;
  }
  state.searching = true;
  state.live = null;
  engine.analyze(fen, state.movetime);
  render();
});

// ---------- moves and scores ----------

function uciMove(uci) {
  const move = { from: uci.slice(0, 2), to: uci.slice(2, 4) };
  if (uci.length > 4) move.promotion = uci[4];
  return move;
}

// sanLine is the moves of a line in algebraic notation, with move numbers.
function sanLine(fen, pv) {
  const g = new Chess(fen);
  let [, turn, , , , number] = fen.split(" ");
  number = Number(number);
  const out = [];
  for (const uci of pv) {
    let move;
    try {
      move = g.move(uciMove(uci));
    } catch {
      break;
    }
    if (turn === "w") out.push(`${number}. ${move.san}`);
    else out.push(out.length ? move.san : `${number}… ${move.san}`);
    if (turn === "b") number++;
    turn = turn === "w" ? "b" : "w";
  }
  return out;
}

function sanOf(fen, uci) {
  try {
    return new Chess(fen).move(uciMove(uci)).san;
  } catch {
    return uci;
  }
}

// scoreText is the score from White's side, as boards and books give it:
// the engine scores for the side to move.
function scoreText(info, turn) {
  const sign = turn === "w" ? 1 : -1;
  if (info.kind === "mate") {
    const m = info.value * sign;
    return `${m > 0 ? "+" : "−"}M${Math.abs(m)}`;
  }
  const pawns = (info.value * sign) / 100;
  return `${pawns > 0 ? "+" : pawns < 0 ? "−" : ""}${Math.abs(pawns).toFixed(2)}`;
}

// ---------- drawing ----------

function pieceSpan(piece) {
  const span = document.createElement("span");
  span.className = `pc ${piece.color === "w" ? "white" : "black"}`;
  span.textContent = GLYPH[piece.type] + TEXT;
  return span;
}

function squareXY(square) {
  const file = FILES.indexOf(square[0]);
  const rank = Number(square[1]);
  return state.flipped ? [7 - file, rank - 1] : [file, 8 - rank];
}

// lastMove is the move between the previous position in history and this
// one, when the two differ by a move.
function lastMove() {
  if (state.index < 1) return null;
  try {
    const before = new Chess(state.history[state.index - 1]);
    const now = currentFen().split(" ").slice(0, 4).join(" ");
    for (const m of before.moves({ verbose: true })) {
      if (m.after.split(" ").slice(0, 4).join(" ") === now) return m;
    }
  } catch {
    // the previous position was set up by hand
  }
  return null;
}

function targets() {
  const sel = state.selected;
  if (!sel?.from) return [];
  const g = game();
  if (!g) return [];
  return g.moves({ square: sel.from, verbose: true }).map((m) => m.to);
}

function renderBoard() {
  const last = lastMove();
  const dots = targets();
  const squares = [];
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const file = state.flipped ? 7 - x : x;
      const rank = state.flipped ? y + 1 : 8 - y;
      const square = FILES[file] + rank;
      const piece = state.board.get(square);
      const el = document.createElement("button");
      el.type = "button";
      el.dataset.square = square;
      el.className = `sq ${(file + rank) % 2 === 1 ? "dark" : "light"}`;
      if (last && (square === last.from || square === last.to)) el.classList.add("last");
      if (square === state.selected?.from) el.classList.add("sel");
      if (dots.includes(square)) el.classList.add(piece ? "capture" : "target");
      if (piece) el.append(pieceSpan(piece));
      el.setAttribute("aria-label", piece ? `${square}, ${piece.color === "w" ? "oq" : "qora"} ${PIECE_NAME[piece.type]}` : square);
      squares.push(el);
    }
  }
  $("board").replaceChildren(...squares);

  const ranks = [];
  const files = [];
  for (let i = 0; i < 8; i++) {
    const r = document.createElement("span");
    r.textContent = state.flipped ? i + 1 : 8 - i;
    ranks.push(r);
    const f = document.createElement("span");
    f.textContent = FILES[state.flipped ? 7 - i : i];
    files.push(f);
  }
  $("ranks").replaceChildren(...ranks);
  $("files").replaceChildren(...files);
}

function renderSpares() {
  const top = state.flipped ? "w" : "b";
  const bottom = top === "w" ? "b" : "w";
  const key = state.selected && !state.selected.from ? spareKey(state.selected) : "";
  const row = (color, eraser) => {
    const buttons = ["q", "r", "b", "n", "p", "k"].map((type) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "spare";
      b.dataset.piece = color + type;
      b.classList.toggle("on", key === color + type);
      b.setAttribute("aria-label", `${color === "w" ? "Oq" : "Qora"} ${PIECE_NAME[type]} qo'shish`);
      b.append(pieceSpan({ color, type }));
      return b;
    });
    if (eraser) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "spare eraser";
      b.dataset.piece = "x";
      b.classList.toggle("on", key === "x");
      b.textContent = "✕";
      b.title = "O'chirg'ich: bosilgan katakdagi dona olinadi";
      b.setAttribute("aria-label", "O'chirg'ich");
      buttons.push(b);
    }
    return buttons;
  };
  $("spares-top").replaceChildren(...row(top, false));
  $("spares-bottom").replaceChildren(...row(bottom, true));
}

function renderArrow() {
  const arrow = $("arrow");
  const info = state.result?.fen === currentFen() ? state.result.info : state.live;
  if (!info) {
    arrow.setAttribute("visibility", "hidden");
    return;
  }
  const { from, to } = uciMove(info.pv[0]);
  const [x1, y1] = squareXY(from);
  const [x2, y2] = squareXY(to);
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = Math.hypot(dx, dy) || 1;
  const cut = 0.32; // ends the line where the head starts
  arrow.setAttribute("x1", x1 + 0.5);
  arrow.setAttribute("y1", y1 + 0.5);
  arrow.setAttribute("x2", x2 + 0.5 - (dx / length) * cut);
  arrow.setAttribute("y2", y2 + 0.5 - (dy / length) * cut);
  arrow.setAttribute("visibility", "visible");
}

function renderPanel() {
  for (const r of document.querySelectorAll('input[name="turn"]')) r.checked = r.value === state.turn;
  for (const box of document.querySelectorAll("input[data-castle]")) {
    const right = box.dataset.castle;
    const possible = castlingPossible(right);
    box.checked = possible && state.castling[right];
    box.disabled = !possible;
    box.parentElement.classList.toggle("off", !possible);
  }
  $("back").disabled = state.index <= 0;
  $("forward").disabled = state.index >= state.history.length - 1;

  const calc = $("calc");
  calc.disabled = !engine.ready;
  calc.textContent = !engine.ready ? "Dvigatel yuklanmoqda…" : state.searching ? "To'xtatish" : "Keyingi yurishni hisoblash";
  $("error").textContent = state.error;
  renderResult();

  const fenInput = $("fen");
  if (document.activeElement !== fenInput) fenInput.value = currentFen();
}

function renderResult() {
  const box = $("result");
  const fen = currentFen();
  const done = state.result?.fen === fen ? state.result : null;
  const info = done ? done.info : state.searching ? state.live : null;
  box.classList.toggle("thinking", !done);
  if (!info) {
    box.replaceChildren();
    if (state.searching) box.textContent = "Hisoblanmoqda…";
    return;
  }
  const line1 = document.createElement("div");
  line1.className = "line1";
  const move = document.createElement(done ? "button" : "span");
  move.className = "move";
  move.textContent = sanOf(fen, info.pv[0]);
  if (done) {
    move.type = "button";
    move.title = "Shu yurishni taxtada qilish";
    move.addEventListener("click", playBest);
  }
  const score = document.createElement("span");
  score.className = "score";
  score.textContent = scoreText(info, state.turn);
  line1.append(move, score);

  const engineLine = document.createElement("div");
  engineLine.className = "engine";
  engineLine.textContent = `${ENGINE_NAME}, chuqurlik ${info.depth || "?"}${done ? "" : ", hisoblanmoqda…"}`;

  const pv = document.createElement("div");
  pv.className = "pv";
  // A non-breaking hyphen keeps O-O and O-O-O on one line.
  pv.textContent = sanLine(fen, info.pv.slice(0, PV_SHOWN)).join(" ").replaceAll("-", "\u2011");

  const parts = [line1, engineLine, pv];
  if (done) {
    const hint = document.createElement("div");
    hint.className = "hint";
    hint.textContent = "Yurishni bossangiz, u taxtada qilinadi. Baho oq tomondan: + oqda ustunlik.";
    parts.push(hint);
  }
  box.replaceChildren(...parts);
}

function playBest() {
  const best = state.result?.info.pv[0];
  const g = game();
  if (!best || !g) return;
  try {
    play(g, uciMove(best));
  } catch {
    // the result belonged to another position
  }
}

function render() {
  renderBoard();
  renderSpares();
  renderArrow();
  renderPanel();
}

let frame = 0;
function renderSoon() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    if (!press?.moved) render();
  });
}

// ---------- the panel's controls ----------

for (const radio of document.querySelectorAll('input[name="turn"]')) {
  radio.addEventListener("change", () => {
    state.turn = radio.value;
    state.ep = "-";
    changed();
  });
}

for (const box of document.querySelectorAll("input[data-castle]")) {
  box.addEventListener("change", () => {
    state.castling[box.dataset.castle] = box.checked;
    changed();
  });
}

$("reset").addEventListener("click", () => {
  setFen(START);
  changed();
});

$("clear").addEventListener("click", () => {
  state.board = new Map();
  state.ep = "-";
  changed();
});

$("flip").addEventListener("click", () => {
  state.flipped = !state.flipped;
  render();
});

$("back").addEventListener("click", () => goTo(state.index - 1));
$("forward").addEventListener("click", () => goTo(state.index + 1));

document.addEventListener("keydown", (e) => {
  if (e.target.closest("input, textarea, select, dialog")) return;
  if (e.key === "ArrowLeft") goTo(state.index - 1);
  else if (e.key === "ArrowRight") goTo(state.index + 1);
  else if (e.key === "Escape" && state.selected) {
    state.selected = null;
    render();
  }
});

$("movetime").addEventListener("change", (e) => {
  state.movetime = Number(e.target.value);
});

// ---------- FEN, PGN and the address ----------

function loadFen(text) {
  try {
    setFen(text);
  } catch (err) {
    state.error = `FEN noto'g'ri: ${err.message}.`;
    render();
    return;
  }
  changed();
}

$("fen").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    loadFen(e.target.value);
    e.target.blur();
  } else if (e.key === "Escape") {
    e.target.value = currentFen();
    e.target.blur();
  }
});
$("fen").addEventListener("change", (e) => {
  if (e.target.value.trim() !== currentFen()) loadFen(e.target.value);
});
$("fen").addEventListener("focus", (e) => e.target.select());

$("fen-copy").addEventListener("click", async () => {
  const button = $("fen-copy");
  try {
    await navigator.clipboard.writeText(currentFen());
    button.textContent = "Nusxalandi";
  } catch {
    $("fen").select();
    button.textContent = "Belgilandi";
  }
  setTimeout(() => (button.textContent = "Nusxa"), 1500);
});

$("pgn").addEventListener("click", () => {
  $("pgn-error").textContent = "";
  $("pgn-dialog").showModal();
  $("pgn-text").focus();
});

$("pgn-load").addEventListener("click", () => {
  const g = new Chess();
  try {
    g.loadPgn($("pgn-text").value.trim());
  } catch (err) {
    $("pgn-error").textContent = `PGN o'qilmadi: ${err.message}`;
    return;
  }
  const moves = g.history({ verbose: true });
  state.history = moves.length ? [moves[0].before, ...moves.map((m) => m.after)] : [g.fen()];
  state.index = state.history.length - 1;
  setFen(state.history[state.index]);
  $("pgn-dialog").close();
  changed({ record: false });
});

// syncHash keeps the position in the address, so that a link shares it.
function syncHash() {
  const fen = currentFen();
  const hash = fen === START ? "" : `#${encodeURIComponent(fen)}`;
  history.replaceState(null, "", location.pathname + location.search + hash);
}

// ---------- the theme ----------

const THEME_COLOR = { light: "#ffffff", dark: "#0f1115" };

function showTheme() {
  const dark = document.documentElement.dataset.theme === "dark";
  $("theme").textContent = dark ? "☀︎ Yorug'" : "☾ Qorong'i";
  $("theme").setAttribute("aria-label", dark ? "Yorug' mavzuga o'tish" : "Qorong'i mavzuga o'tish");
  document.querySelector('meta[name="theme-color"]').content = THEME_COLOR[dark ? "dark" : "light"];
}

function setTheme(theme, { save }) {
  document.documentElement.dataset.theme = theme;
  if (save) {
    try {
      localStorage.setItem("theme", theme);
    } catch {
      // private windows may refuse storage; the choice lasts the visit
    }
  }
  showTheme();
}

$("theme").addEventListener("click", () => {
  setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark", { save: true });
});

// Until a choice is made the page follows the device's setting.
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", (e) => {
  let saved = null;
  try {
    saved = localStorage.getItem("theme");
  } catch {
    // no storage: follow the device
  }
  if (!saved) setTheme(e.matches ? "dark" : "light", { save: false });
});

showTheme();

setFen(START);
if (location.hash.length > 1) {
  try {
    setFen(decodeURIComponent(location.hash.slice(1)));
  } catch {
    setFen(START);
    state.error = "Havoladagi pozitsiya noto'g'ri, boshlang'ich holat ochildi.";
  }
}
record();
render();
