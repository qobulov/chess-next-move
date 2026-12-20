// Keyingi yurish: a chess board on which Stockfish, running in the browser
// as a Web Worker, shows the best move of the position on the board.
import { Chess, validateFen } from "./vendor/chess.js";

const FILES = "abcdefgh";
const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
// The filled glyphs for both sides, coloured by CSS; U+FE0E keeps phones
// from drawing the pawn as an emoji.
const GLYPH = { k: "\u265A", q: "\u265B", r: "\u265C", b: "\u265D", n: "\u265E", p: "\u265F" };
const TEXT = "\uFE0E";
const PIECE_NAME = { k: "shoh", q: "farzin", r: "ruh", b: "fil", n: "ot", p: "piyoda" };
const LINES = 3;
const PV_SHOWN = 10;

const $ = (id) => document.getElementById(id);

const state = {
  game: new Chess(),
  mode: "play", // "play" or "setup"
  flipped: false,
  selected: null,
  targets: [],
  promotion: null, // { from, to } while the piece is being chosen
  setup: null, // { placement: Map<square, piece>, turn, piece }
  lines: [], // the engine's lines for the position on the board, best first
  depth: 0,
  searching: false,
  error: "",
  movetime: 1500,
};

// ---------- the engine ----------

// Engine speaks UCI with Stockfish in a worker. One search runs at a time: a
// new position stops the one running, and its results are dropped.
class Engine {
  constructor({ onInfo, onDone, onFail }) {
    this.onInfo = onInfo;
    this.onDone = onDone;
    this.ready = false;
    this.busy = false;
    this.stopping = false;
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
      this.send(`setoption name MultiPV value ${LINES}`);
      this.send("isready");
    } else if (text === "readyok") {
      this.ready = true;
      this.next();
    } else if (text.startsWith("info ")) {
      const info = parseInfo(text);
      if (info && this.current && !this.stopping) this.onInfo(this.current, info);
    } else if (text.startsWith("bestmove")) {
      const job = this.current;
      const dropped = this.stopping;
      this.busy = false;
      this.stopping = false;
      this.current = null;
      if (job && !dropped) this.onDone(job);
      this.next();
    }
  }

  analyze(fen, movetime) {
    this.pending = { fen, movetime };
    this.halt();
    this.next();
  }

  cancel() {
    this.pending = null;
    this.halt();
  }

  halt() {
    if (this.busy && !this.stopping) {
      this.stopping = true;
      this.send("stop");
    }
  }

  next() {
    if (!this.ready || this.busy || !this.pending) return;
    const job = this.pending;
    this.pending = null;
    this.current = job;
    this.busy = true;
    this.send(`position fen ${job.fen}`);
    this.send(`go movetime ${job.movetime}`);
  }
}

// parseInfo is an "info" line's depth, line number, score and moves, or null
// for a line without them or with a score that is only a bound.
function parseInfo(text) {
  const t = text.split(" ");
  const info = { multipv: 1 };
  for (let i = 1; i < t.length; i++) {
    switch (t[i]) {
      case "depth":
        info.depth = Number(t[++i]);
        break;
      case "multipv":
        info.multipv = Number(t[++i]);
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
  onInfo(job, info) {
    if (job.fen !== state.game.fen() || state.mode !== "play") return;
    state.depth = Math.max(state.depth, info.depth || 0);
    state.lines[info.multipv - 1] = info;
    renderSoon();
  },
  onDone(job) {
    if (job.fen !== state.game.fen()) return;
    state.searching = false;
    renderSoon();
  },
  onFail() {
    state.error = "Dvigatel ishga tushmadi. Sahifani yangilang yoki boshqa brauzerda oching.";
    renderSoon();
  },
});

function analyze() {
  state.lines = [];
  state.depth = 0;
  if (state.mode !== "play" || state.game.isGameOver()) {
    state.searching = false;
    engine.cancel();
    return;
  }
  state.searching = true;
  engine.analyze(state.game.fen(), state.movetime);
}

// ---------- moves and scores ----------

function uciMove(uci) {
  const move = { from: uci.slice(0, 2), to: uci.slice(2, 4) };
  if (uci.length > 4) move.promotion = uci[4];
  return move;
}

// pvText is the line's moves in algebraic notation with move numbers.
function pvText(fen, pv) {
  const game = new Chess(fen);
  let [, turn, , , , number] = fen.split(" ");
  number = Number(number);
  const out = [];
  for (const uci of pv.slice(0, PV_SHOWN)) {
    let move;
    try {
      move = game.move(uciMove(uci));
    } catch {
      break;
    }
    if (turn === "w") out.push(`${number}. ${move.san}`);
    else out.push(out.length ? move.san : `${number}… ${move.san}`);
    if (turn === "b") number++;
    turn = turn === "w" ? "b" : "w";
  }
  return out.join(" ");
}

// whiteScore is the line's score from White's side: the engine scores for
// the side to move.
function whiteScore(info, turn) {
  const sign = turn === "w" ? 1 : -1;
  return info.kind === "mate" ? { mate: info.value * sign } : { cp: info.value * sign };
}

function scoreText(score) {
  if (score.mate !== undefined) return `${score.mate > 0 ? "+" : "−"}M${Math.abs(score.mate)}`;
  const pawns = score.cp / 100;
  return `${pawns > 0 ? "+" : pawns < 0 ? "−" : ""}${Math.abs(pawns).toFixed(2)}`;
}

// whiteShare is how much of the bar is White's, from 0 to 100.
function whiteShare(score) {
  if (score.mate !== undefined) return score.mate > 0 ? 100 : 0;
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * score.cp)) - 1);
}

// ---------- the board ----------

function pieceAt(square) {
  if (state.mode === "setup") return state.setup.placement.get(square) || null;
  return state.game.get(square) || null;
}

function squareXY(square) {
  const file = FILES.indexOf(square[0]);
  const rank = Number(square[1]);
  return state.flipped ? [7 - file, rank - 1] : [file, 8 - rank];
}

function kingSquare(color) {
  for (const row of state.game.board()) {
    for (const p of row) if (p && p.type === "k" && p.color === color) return p.square;
  }
  return null;
}

function lastMove() {
  const history = state.game.history({ verbose: true });
  return history[history.length - 1] || null;
}

function pieceSpan(piece) {
  const span = document.createElement("span");
  span.className = `pc ${piece.color === "w" ? "white" : "black"}`;
  span.textContent = GLYPH[piece.type] + TEXT;
  return span;
}

function renderBoard() {
  const board = $("board");
  const playing = state.mode === "play";
  const last = playing ? lastMove() : null;
  const check = playing && state.game.inCheck() ? kingSquare(state.game.turn()) : null;
  const squares = [];
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const file = state.flipped ? 7 - x : x;
      const rank = state.flipped ? y + 1 : 8 - y;
      const square = FILES[file] + rank;
      const el = document.createElement("button");
      el.type = "button";
      el.dataset.square = square;
      el.className = `sq ${(file + rank) % 2 === 1 ? "dark" : "light"}`;
      const piece = pieceAt(square);
      if (last && (square === last.from || square === last.to)) el.classList.add("last");
      if (square === state.selected) el.classList.add("sel");
      if (state.targets.includes(square)) el.classList.add(piece ? "capture" : "target");
      if (square === check) el.classList.add("check");
      if (piece) el.append(pieceSpan(piece));
      el.setAttribute("aria-label", piece ? `${square}, ${piece.color === "w" ? "oq" : "qora"} ${PIECE_NAME[piece.type]}` : square);
      if (x === 0) el.append(coord("rank", rank));
      if (y === 7) el.append(coord("file", FILES[file]));
      squares.push(el);
    }
  }
  board.replaceChildren(...squares);
}

function coord(kind, text) {
  const span = document.createElement("span");
  span.className = `coord ${kind}`;
  span.textContent = text;
  return span;
}

function renderArrow() {
  const arrow = $("arrow");
  const best = state.mode === "play" ? state.lines[0] : null;
  if (!best) {
    arrow.setAttribute("visibility", "hidden");
    return;
  }
  const { from, to } = uciMove(best.pv[0]);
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

// ---------- the panel ----------

function renderStatus() {
  const game = state.game;
  let text;
  if (state.mode === "setup") text = "Pozitsiya qo'yilmoqda";
  else if (game.isCheckmate()) text = `Mot! ${game.turn() === "w" ? "Qora" : "Oq"} yutdi`;
  else if (game.isStalemate()) text = "Pat: durang";
  else if (game.isInsufficientMaterial()) text = "Durang: mot qilishga dona yetmaydi";
  else if (game.isThreefoldRepetition()) text = "Durang: uch marta takrorlandi";
  else if (game.isDraw()) text = "Durang: 50 yurish qoidasi";
  else text = `Navbat: ${game.turn() === "w" ? "Oq" : "Qora"}${game.inCheck() ? " (shah!)" : ""}`;
  $("status").textContent = text;
  $("error").textContent = state.error;
}

function renderAnalysis() {
  const fen = state.game.fen();
  const turn = state.game.turn();
  const best = state.lines[0];
  const bestBox = $("best");
  const lines = $("lines");
  bestBox.replaceChildren();
  if (state.game.isGameOver()) {
    bestBox.textContent = "O'yin tugagan";
  } else if (!engine.ready) {
    bestBox.textContent = state.error ? "Dvigatel ishlamayapti" : "Dvigatel yuklanmoqda…";
  } else if (!best) {
    bestBox.textContent = "Hisoblanmoqda…";
  } else {
    const san = pvText(fen, best.pv.slice(0, 1)).replace(/^\d+(\.|…)\s*/, "");
    bestBox.append(`Eng yaxshi: ${san}`);
    const score = document.createElement("span");
    score.className = "score";
    score.textContent = scoreText(whiteScore(best, turn));
    bestBox.append(score);
  }
  $("play-best").disabled = !best || state.game.isGameOver();

  const items = state.lines.filter(Boolean).map((info) => {
    const li = document.createElement("li");
    const score = document.createElement("span");
    score.className = "score";
    score.textContent = scoreText(whiteScore(info, turn));
    li.append(score, pvText(fen, info.pv));
    return li;
  });
  lines.replaceChildren(...items);

  let meta = "";
  if (best) meta = `Chuqurlik ${state.depth}${state.searching ? ", hisoblanmoqda…" : ""}`;
  $("meta").textContent = meta;

  const bar = $("evalbar");
  bar.classList.toggle("flipped", state.flipped);
  $("evalfill").style.height = `${best ? whiteShare(whiteScore(best, turn)) : 50}%`;
  $("undo").disabled = state.game.history().length === 0;
}

function renderPalette() {
  const palette = $("palette");
  if (palette.childElementCount) {
    for (const b of palette.children) b.classList.toggle("on", b.dataset.piece === state.setup.piece);
    return;
  }
  const buttons = [];
  for (const color of ["w", "b"]) {
    for (const type of ["k", "q", "r", "b", "n", "p"]) {
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.piece = color + type;
      b.setAttribute("aria-label", `${color === "w" ? "Oq" : "Qora"} ${PIECE_NAME[type]}`);
      b.append(pieceSpan({ color, type }));
      buttons.push(b);
    }
    if (color === "w") {
      const eraser = document.createElement("button");
      eraser.type = "button";
      eraser.className = "eraser";
      eraser.dataset.piece = "x";
      eraser.textContent = "✕";
      eraser.setAttribute("aria-label", "O'chirg'ich");
      buttons.push(eraser);
    } else {
      const spacer = document.createElement("span");
      buttons.push(spacer);
    }
  }
  palette.replaceChildren(...buttons);
  renderPalette();
}

function render() {
  renderBoard();
  renderArrow();
  renderStatus();
  const setup = state.mode === "setup";
  $("play-tools").hidden = setup;
  $("setup-tools").hidden = !setup;
  if (setup) {
    renderPalette();
    for (const r of document.querySelectorAll('input[name="turn"]')) r.checked = r.value === state.setup.turn;
  } else {
    renderAnalysis();
  }
  const fenInput = $("fen");
  if (document.activeElement !== fenInput) fenInput.value = setup ? setupFen() : state.game.fen();
}

let frame = 0;
function renderSoon() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    render();
  });
}

// ---------- playing ----------

function positionChanged() {
  state.selected = null;
  state.targets = [];
  state.promotion = null;
  state.error = "";
  hidePromotion();
  syncHash();
  analyze();
  render();
}

function onPlayClick(square) {
  if (state.promotion) return;
  if (state.selected && state.targets.includes(square)) {
    tryMove(state.selected, square);
    return;
  }
  const piece = state.game.get(square);
  if (piece && piece.color === state.game.turn() && square !== state.selected) {
    state.selected = square;
    state.targets = state.game.moves({ square, verbose: true }).map((m) => m.to);
  } else {
    state.selected = null;
    state.targets = [];
  }
  render();
}

function tryMove(from, to) {
  const moves = state.game.moves({ square: from, verbose: true }).filter((m) => m.to === to);
  if (!moves.length) return;
  if (moves.some((m) => m.promotion)) {
    state.promotion = { from, to };
    showPromotion();
    return;
  }
  state.game.move({ from, to });
  positionChanged();
}

function showPromotion() {
  const box = $("promo");
  const color = state.game.turn();
  const buttons = ["q", "r", "b", "n"].map((type) => {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.type = type;
    b.setAttribute("aria-label", PIECE_NAME[type]);
    b.append(pieceSpan({ color, type }));
    return b;
  });
  box.replaceChildren(...buttons);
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
  if (b && promotion) {
    state.game.move({ ...promotion, promotion: b.dataset.type });
    positionChanged();
  } else {
    render();
  }
});

$("board").addEventListener("click", (e) => {
  const el = e.target.closest(".sq");
  if (!el) return;
  if (state.mode === "setup") onSetupClick(el.dataset.square);
  else onPlayClick(el.dataset.square);
});

$("play-best").addEventListener("click", () => {
  const best = state.lines[0];
  if (!best) return;
  try {
    state.game.move(uciMove(best.pv[0]));
  } catch {
    return;
  }
  positionChanged();
});

$("undo").addEventListener("click", () => {
  if (state.game.undo()) positionChanged();
});

$("flip").addEventListener("click", () => {
  state.flipped = !state.flipped;
  render();
});

$("reset").addEventListener("click", () => {
  state.game = new Chess();
  positionChanged();
});

$("strength").addEventListener("change", (e) => {
  state.movetime = Number(e.target.value);
  analyze();
  render();
});

// ---------- setting up a position ----------

$("setup").addEventListener("click", () => {
  const placement = new Map();
  for (const row of state.game.board()) {
    for (const p of row) if (p) placement.set(p.square, { type: p.type, color: p.color });
  }
  state.setup = { placement, turn: state.game.turn(), piece: "wq" };
  state.mode = "setup";
  state.selected = null;
  state.targets = [];
  state.error = "";
  engine.cancel();
  state.lines = [];
  render();
});

function onSetupClick(square) {
  const { placement, piece } = state.setup;
  if (piece === "x") {
    placement.delete(square);
  } else {
    const want = { color: piece[0], type: piece[1] };
    const here = placement.get(square);
    if (here && here.color === want.color && here.type === want.type) {
      placement.delete(square);
    } else {
      if (want.type === "k") {
        // A side has one king: placing it moves it.
        for (const [sq, p] of placement) if (p.type === "k" && p.color === want.color) placement.delete(sq);
      }
      placement.set(square, want);
    }
  }
  state.error = "";
  render();
}

$("palette").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  state.setup.piece = b.dataset.piece;
  renderPalette();
});

for (const radio of document.querySelectorAll('input[name="turn"]')) {
  radio.addEventListener("change", () => {
    state.setup.turn = radio.value;
    render();
  });
}

// setupFen is the position being set up, castling allowed where king and
// rook stand on their first squares.
function setupFen() {
  const { placement, turn } = state.setup;
  const rows = [];
  for (let rank = 8; rank >= 1; rank--) {
    let row = "";
    let empty = 0;
    for (const file of FILES) {
      const p = placement.get(file + rank);
      if (!p) {
        empty++;
        continue;
      }
      if (empty) row += empty;
      empty = 0;
      row += p.color === "w" ? p.type.toUpperCase() : p.type;
    }
    if (empty) row += empty;
    rows.push(row);
  }
  const has = (square, color, type) => {
    const p = placement.get(square);
    return p && p.color === color && p.type === type;
  };
  let castling = "";
  if (has("e1", "w", "k")) castling += (has("h1", "w", "r") ? "K" : "") + (has("a1", "w", "r") ? "Q" : "");
  if (has("e8", "b", "k")) castling += (has("h8", "b", "r") ? "k" : "") + (has("a8", "b", "r") ? "q" : "");
  return `${rows.join("/")} ${turn} ${castling || "-"} - 0 1`;
}

// setupProblem is why the position set up cannot be played, or "".
function setupProblem(fen) {
  const kings = { w: 0, b: 0 };
  for (const [square, p] of state.setup.placement) {
    if (p.type === "k") kings[p.color]++;
    if (p.type === "p" && (square[1] === "1" || square[1] === "8")) return "Piyoda 1- yoki 8-qatorda turolmaydi.";
  }
  if (kings.w !== 1 || kings.b !== 1) return "Har tomonda bittadan shoh bo'lishi kerak.";
  const valid = validateFen(fen);
  if (!valid.ok) return valid.error;
  const other = fen.replace(/ [wb] /, state.setup.turn === "w" ? " b " : " w ");
  try {
    if (new Chess(other).inCheck()) return "Navbati bo'lmagan tomonning shohi shah ostida turibdi.";
  } catch (err) {
    return err.message;
  }
  return "";
}

$("setup-done").addEventListener("click", () => {
  const fen = setupFen();
  const problem = setupProblem(fen);
  if (problem) {
    state.error = problem;
    render();
    return;
  }
  state.game = new Chess(fen);
  state.mode = "play";
  state.setup = null;
  positionChanged();
});

$("setup-start").addEventListener("click", () => {
  const game = new Chess();
  state.setup.placement = new Map();
  for (const row of game.board()) for (const p of row) if (p) state.setup.placement.set(p.square, { type: p.type, color: p.color });
  state.setup.turn = "w";
  state.error = "";
  render();
});

$("setup-clear").addEventListener("click", () => {
  state.setup.placement = new Map();
  state.error = "";
  render();
});

$("setup-cancel").addEventListener("click", () => {
  state.mode = "play";
  state.setup = null;
  positionChanged();
});

// ---------- FEN and the address ----------

function loadFen(text) {
  try {
    state.game = new Chess(text.trim());
  } catch (err) {
    state.error = `FEN noto'g'ri: ${err.message}`;
    render();
    return false;
  }
  state.mode = "play";
  state.setup = null;
  positionChanged();
  return true;
}

$("fen-load").addEventListener("click", () => loadFen($("fen").value));
$("fen").addEventListener("keydown", (e) => {
  if (e.key === "Enter") loadFen($("fen").value);
});

$("fen-copy").addEventListener("click", async () => {
  const fen = $("fen").value;
  try {
    await navigator.clipboard.writeText(fen);
    $("fen-copy").textContent = "Nusxalandi";
  } catch {
    $("fen").select();
    $("fen-copy").textContent = "Belgilandi";
  }
  setTimeout(() => ($("fen-copy").textContent = "Nusxa"), 1500);
});

// syncHash keeps the position in the address, so that a link shares it.
function syncHash() {
  const fen = state.game.fen();
  const hash = fen === START ? "" : `#${encodeURIComponent(fen)}`;
  history.replaceState(null, "", location.pathname + location.search + hash);
}

if (location.hash.length > 1) {
  try {
    state.game = new Chess(decodeURIComponent(location.hash.slice(1)));
  } catch {
    state.error = "Havoladagi pozitsiya noto'g'ri, boshlang'ich holat ochildi.";
  }
}

analyze();
render();
