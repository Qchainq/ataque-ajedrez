import { Chess } from 'chess.js';
import workerSource from 'virtual:worker-source';
import PIECE_SVGS from 'virtual:piece-svgs';
import { findBestMove } from './engine.js';
import { describeSuggestion, engineSquareToAlgebraic, promotionToChar } from './coach.js';
import { checkSetup, guessBottom, possibleCastling, sideInCheck } from './setup.js';
import { fallbackRivalMove, RIVAL_NAMES, RIVALS } from './rival.js';
import { PIECE_STYLES } from './piece-styles.js';
import { findBoard, makeTemplate, readBoard, templateFromMask } from './vision.js';
import {
  describeEntryError,
  detectNotation,
  extractEntryTokens,
  moveInputFromMove,
  resolveEntryMove,
} from './move-input.js';

const FILE_NAMES = 'abcdefgh';
const START_FEN = new Chess().fen();
const SUGGEST_TIME_MS = 2500;
const SUGGEST_DEPTH = 6;
const STORAGE_KEY = 'ataque:modo-agresivo:v2';
const GAME_STORAGE_KEY = 'ataque:partida:v1';
const PLAYER_COLOR_STORAGE_KEY = 'ataque:lado';
const RIVAL_STORAGE_KEY = 'ataque:rival';
const RIVAL_TIME_MS = 2500;
// Una respuesta instantánea no deja ver qué se ha movido.
const RIVAL_MIN_DELAY_MS = 650;
const RIVAL_HELP = {
  replica: 'Tú anotas las jugadas de los dos bandos y yo te sugiero las tuyas.',
  easy: 'La app juega contra ti y comete errores a propósito. Para empezar.',
  medium: 'La app juega contra ti con sentido, pero a veces se equivoca.',
  pro: 'La app juega contra ti con toda la fuerza de Stockfish. No perdona.',
};
const DEFAULT_MOVE_HELP = 'Escribe una jugada o pega varias: 1. e4 e5 2. Nf3 Nc6';
const BOARD_ORDER_WHITE = Array.from(
  { length: 64 },
  (_, index) => `${FILE_NAMES[index % 8]}${8 - Math.floor(index / 8)}`,
);

const PIECE_NAMES = { p: 'peón', n: 'caballo', b: 'alfil', r: 'torre', q: 'dama', k: 'rey' };
const PIECE_COLOR_NAMES = { w: 'blanco', b: 'negro' };
const FEMININE_PIECES = new Set(['q', 'r']);
const PROMOTION_OPTIONS = [
  { value: 'q', code: 'Q', name: 'Dama' },
  { value: 'r', code: 'R', name: 'Torre' },
  { value: 'b', code: 'B', name: 'Alfil' },
  { value: 'n', code: 'N', name: 'Caballo' },
];

const ICON = {
  play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 4.5v15l13-7.5L6 4.5Z"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  arrowRight: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h16M14 6l6 6-6 6"/></svg>',
  start: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 5v14M19 6l-10 6 10 6V6Z"/></svg>',
  wait: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
  target: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="23" cy="23" r="16" opacity=".36"/><circle cx="23" cy="23" r="9"/><circle cx="23" cy="23" r="2.2" fill="currentColor" stroke="none"/><path d="M23 2v8M23 36v8M2 23h8M36 23h8" opacity=".75"/><path d="m31 31 8 8" stroke="#ffa44f" stroke-width="2.4"/></svg>',
};

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function pieceMarkup(code, extraClass = '') {
  const raw = PIECE_SVGS[code];
  if (!raw) return '';
  const inner = raw.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  const viewBox = (raw.match(/viewBox="([^"]+)"/) || [])[1] || '0 0 45 45';
  const cls = extraClass ? ` class="${extraClass}"` : '';
  return `<svg${cls} viewBox="${viewBox}" aria-hidden="true" focusable="false">${inner}</svg>`;
}

function readAggressivePreference() {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return stored === '1';
  } catch {
    return false;
  }
}

function writeAggressivePreference(value) {
  try {
    window.localStorage.setItem(STORAGE_KEY, value ? '1' : '0');
  } catch {
    /* El navegador puede bloquear localStorage: la app sigue funcionando. */
  }
}

function readPlayerColor() {
  try {
    return window.localStorage.getItem(PLAYER_COLOR_STORAGE_KEY) === 'b' ? 'b' : 'w';
  } catch {
    return 'w';
  }
}

function writePlayerColorPreference(value) {
  try {
    window.localStorage.setItem(PLAYER_COLOR_STORAGE_KEY, value);
  } catch {
    /* El navegador puede bloquear localStorage: la app sigue funcionando. */
  }
}

function readRivalPreference() {
  try {
    const stored = window.localStorage.getItem(RIVAL_STORAGE_KEY);
    return RIVALS.includes(stored) ? stored : 'replica';
  } catch {
    return 'replica';
  }
}

function writeRivalPreference(value) {
  try {
    window.localStorage.setItem(RIVAL_STORAGE_KEY, value);
  } catch {
    /* El navegador puede bloquear localStorage: la app sigue funcionando. */
  }
}

function sideName(color) {
  return color === 'w' ? 'blancas' : 'negras';
}

/* -------------------------------------------------------------------------- */
/* Estado                                                                     */
/* -------------------------------------------------------------------------- */

const state = {
  game: new Chess(),
  startFen: START_FEN,
  history: [],
  reviewIndex: null,
  setup: null,
  needsSide: false,
  selected: null,
  targets: new Map(),
  suggestion: null,
  triedIdeas: [],
  suggestReq: null,
  // Quién mueve al rival: 'replica' (a mano) o el nivel de la app.
  rival: readRivalPreference(),
  pendingRival: 'replica',
  rivalReq: null,
  refocusEntry: false,
  promotion: null,
  dragging: null,
  dragOver: null,
  aggressive: readAggressivePreference(),
  playerColor: readPlayerColor(),
  sideDialogMode: null,
  suppressClickUntil: 0,
  historyRenderedCount: -1,
  mobileDetailOpen: false,
  mobileDetailKey: '',
};

let toastTimer = 0;
let announceTimer = 0;

const els = {
  brandMark: document.getElementById('brand-mark'),
  undoBtn: document.getElementById('undo-btn'),
  newGameBtn: document.getElementById('new-game-btn'),
  sidePicker: document.getElementById('side-picker'),
  sideDialog: document.getElementById('side-dialog'),
  sideDialogDesc: document.getElementById('side-dialog-desc'),
  sideDialogEyebrow: document.getElementById('side-dialog-eyebrow'),
  sideDialogCancel: document.getElementById('side-dialog-cancel'),
  moveEntry: document.getElementById('move-entry'),
  moveInput: document.getElementById('move-input'),
  moveEntrySubmit: document.getElementById('move-entry-submit'),
  moveFeedback: document.getElementById('move-entry-feedback'),
  statusEyebrow: document.getElementById('status-eyebrow'),
  statusTitle: document.getElementById('status-title'),
  statusSubtitle: document.getElementById('status-subtitle'),
  turnChip: document.getElementById('turn-chip'),
  turnStone: document.getElementById('turn-stone'),
  turnLabel: document.getElementById('turn-label'),
  reviewBar: document.getElementById('review-bar'),
  reviewText: document.getElementById('review-text'),
  returnLiveBtn: document.getElementById('return-live-btn'),
  board: document.getElementById('board'),
  arrows: document.getElementById('arrows'),
  promotionOverlay: document.getElementById('promotion-overlay'),
  promotionOptions: document.getElementById('promotion-options'),
  promotionCancel: document.getElementById('promotion-cancel'),
  boardHint: document.getElementById('board-hint'),
  suggestionCard: document.getElementById('suggestion-card'),
  suggestionSide: document.getElementById('suggestion-side'),
  aggressiveToggle: document.getElementById('aggressive-toggle'),
  aggressiveHelp: document.getElementById('aggressive-help'),
  suggestionContent: document.getElementById('suggestion-content'),
  suggestBtn: document.getElementById('suggest-btn'),
  suggestBtnLabel: document.getElementById('suggest-btn-label'),
  imageBtn: document.getElementById('image-btn'),
  imageInput: document.getElementById('image-input'),
  settingsBtn: document.getElementById('settings-btn'),
  settingsDialog: document.getElementById('settings-dialog'),
  settingsClose: document.getElementById('settings-close'),
  prevBtn: document.getElementById('prev-btn'),
  nextBtn: document.getElementById('next-btn'),
  entryToggle: document.getElementById('entry-toggle'),
  sideDialogImage: document.getElementById('side-dialog-image'),
  setupDialog: document.getElementById('setup-dialog'),
  setupTitle: document.getElementById('setup-title'),
  setupMessage: document.getElementById('setup-message'),
  setupBoard: document.getElementById('setup-board'),
  setupPalette: document.getElementById('setup-palette'),
  setupPhoto: document.getElementById('setup-photo'),
  setupPlayer: document.getElementById('setup-player'),
  setupTurn: document.getElementById('setup-turn'),
  setupBottom: document.getElementById('setup-bottom'),
  setupCastlingField: document.getElementById('setup-castling-field'),
  setupCastling: document.getElementById('setup-castling'),
  setupStart: document.getElementById('setup-start'),
  setupOther: document.getElementById('setup-other'),
  setupCancel: document.getElementById('setup-cancel'),
  mobileSuggestion: document.getElementById('mobile-suggestion'),
  mobileSuggestionSan: document.getElementById('mobile-suggestion-san'),
  mobileSuggestionTag: document.getElementById('mobile-suggestion-tag'),
  mobileSuggestionActions: document.getElementById('mobile-suggestion-actions'),
  mobileSuggestionPlay: document.getElementById('mobile-suggestion-play'),
  mobileSuggestionOther: document.getElementById('mobile-suggestion-other'),
  mobileSuggestionDetailToggle: document.getElementById('mobile-suggestion-detail-toggle'),
  mobileSuggestionDetailLabel: document.getElementById('mobile-suggestion-detail-label'),
  mobileSuggestionDetail: document.getElementById('mobile-suggestion-detail'),
  mobileSuggestionText: document.getElementById('mobile-suggestion-text'),
  mobileSuggestionMeta: document.getElementById('mobile-suggestion-meta'),
  historyMode: document.getElementById('history-mode'),
  historyModeLabel: document.getElementById('history-mode-label'),
  moveList: document.getElementById('move-list'),
  toast: document.getElementById('toast'),
  announcer: document.getElementById('announcer'),
};

const squareEls = new Map();

/* -------------------------------------------------------------------------- */
/* Voz del worker                                                             */
/* -------------------------------------------------------------------------- */

let worker = null;
let workerUnavailable = false;
let nextRequestId = 1;
const pendingRequests = new Map();

function setupWorker() {
  if (typeof Worker === 'undefined') {
    workerUnavailable = true;
    return;
  }
  try {
    const blob = new Blob([workerSource], { type: 'text/javascript' });
    const url = URL.createObjectURL(blob);
    worker = new Worker(url);
    worker.onmessage = (event) => {
      const { id, result, error } = event.data || {};
      const pending = pendingRequests.get(id);
      if (!pending) return;
      pendingRequests.delete(id);
      clearTimeout(pending.timer);
      if (error) pending.reject(new Error(error));
      else pending.resolve(result);
    };
    worker.onerror = (event) => {
      workerUnavailable = true;
      console.error('El worker del motor falló; se usará el cálculo en el hilo principal.', event.message || event);
      for (const pending of pendingRequests.values()) {
        clearTimeout(pending.timer);
        pending.reject(new Error('worker'));
      }
      pendingRequests.clear();
    };
  } catch (error) {
    workerUnavailable = true;
    console.error('No se pudo iniciar el worker del motor.', error);
  }
}

function fallbackAnalysis(payload) {
  if (payload.type === 'rival') return fallbackRivalMove(payload.fen, payload.level, { timeMs: payload.timeMs });
  return findBestMove(payload.fen, {
    aggressive: payload.aggressive,
    timeMs: payload.timeMs,
    maxDepth: payload.maxDepth,
    exclude: payload.exclude || [],
  });
}

function engineRequest(payload) {
  if (workerUnavailable || !worker) {
    return new Promise((resolve) => {
      // Un respiro para que el estado "pensando" llegue a pintarse.
      setTimeout(() => resolve(fallbackAnalysis(payload)), 24);
    });
  }

  const id = nextRequestId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingRequests.delete(id);
      reject(new Error('timeout'));
    // Arranque de Stockfish (6 s), su margen (5 s) y, si falla, el respaldo.
    }, (payload.timeMs || 1500) * 2 + 14000);

    pendingRequests.set(id, { resolve, reject, timer });
    worker.postMessage({ ...payload, id });
  }).catch(async (error) => {
    if (workerUnavailable) {
      await new Promise((resolve) => setTimeout(resolve, 24));
      return fallbackAnalysis(payload);
    }
    throw error;
  });
}

/* -------------------------------------------------------------------------- */
/* Partida guardada en este navegador                                         */
/* -------------------------------------------------------------------------- */

function saveCurrentGame() {
  try {
    if (!gameInProgress()) {
      window.localStorage.removeItem(GAME_STORAGE_KEY);
      return;
    }
    const moves = state.history.map(({ from, to, promotion }) => (
      promotion ? { from, to, promotion } : { from, to }
    ));
    window.localStorage.setItem(
      GAME_STORAGE_KEY,
      JSON.stringify({ version: 1, side: state.playerColor, startFen: state.startFen, rival: state.rival, moves }),
    );
  } catch {
    /* Si el almacenamiento está bloqueado, la partida sigue en memoria. */
  }
}

function clearSavedGame() {
  try {
    window.localStorage.removeItem(GAME_STORAGE_KEY);
  } catch {
    /* Sin almacenamiento, no hay nada que limpiar. */
  }
}

function restoreSavedGame() {
  let moves;
  let startFen = START_FEN;
  let rival = 'replica';
  let savedSide = null;
  try {
    const raw = window.localStorage.getItem(GAME_STORAGE_KEY);
    if (!raw) return false;
    const data = JSON.parse(raw);
    if (!data || data.version !== 1 || !Array.isArray(data.moves)) return false;
    if (typeof data.startFen === 'string') startFen = data.startFen;
    if (data.moves.length === 0 && startFen === START_FEN) return false;
    moves = data.moves;
    if (RIVALS.includes(data.rival)) rival = data.rival;
    if (data.side === 'w' || data.side === 'b') savedSide = data.side;
  } catch {
    return false;
  }

  let game;
  const history = [];
  try {
    game = new Chess(startFen);
    for (const saved of moves) {
      if (!saved || typeof saved.from !== 'string' || typeof saved.to !== 'string') throw new Error('Movimiento guardado inválido');
      const input = { from: saved.from, to: saved.to };
      if (saved.promotion) input.promotion = saved.promotion;
      const move = game.move(input);
      if (!move) throw new Error('Movimiento guardado ilegal');
      history.push(moveRecord(move, game.fen()));
    }
  } catch {
    clearSavedGame();
    return false;
  }

  state.game = game;
  state.startFen = startFen;
  state.rival = rival;
  state.history = history;
  state.reviewIndex = null;
  state.historyRenderedCount = -1;
  if (savedSide) {
    state.playerColor = savedSide;
    writePlayerColorPreference(savedSide);
    layoutBoard();
  }
  return true;
}

/* -------------------------------------------------------------------------- */
/* Utilidades                                                                 */
/* -------------------------------------------------------------------------- */

/** Hay algo que perder: jugadas anotadas o una posición cargada. */
function gameInProgress() {
  return state.history.length > 0 || state.startFen !== START_FEN;
}

/** 1 si la partida empezó moviendo las negras (posición cargada). */
function plyOffset() {
  return state.startFen.split(' ')[1] === 'b' ? 1 : 0;
}

/** La app mueve al rival. */
function hasRival() {
  return state.rival !== 'replica';
}

/** El usuario puede mover ahora; contra la app, sólo en su turno. */
function canMoveNow(view = getView()) {
  return view.live && !view.game.isGameOver() && (!hasRival() || view.game.turn() === state.playerColor);
}

/**
 * Jugadas que quita «Deshacer». En la réplica, una. Contra la app, hasta volver
 * a tu turno: si no, el rival respondería otra vez y no habría forma de corregir.
 */
function pliesToUndo() {
  if (!hasRival()) return Math.min(1, state.history.length);
  for (let i = state.history.length - 1; i >= 0; i--) {
    if (state.history[i].color === state.playerColor) return state.history.length - i;
  }
  return 0;
}

function currentPly() {
  return state.reviewIndex === null ? state.history.length : state.reviewIndex;
}

function getView() {
  if (state.reviewIndex === null) {
    return { game: state.game, fen: state.game.fen(), live: true, ply: state.history.length };
  }
  const ply = state.reviewIndex;
  const fen = ply === 0 ? state.startFen : state.history[ply - 1].fenAfter;
  return { game: new Chess(fen), fen, live: false, ply };
}

function lastMoveForView(view) {
  if (view.ply === 0) return null;
  return state.history[view.ply - 1] || null;
}

function isCheckSquare(game, square) {
  return game.inCheck() && game.get(square)?.type === 'k' && game.get(square)?.color === game.turn();
}

function moveRecord(move, fenAfter) {
  return {
    san: move.san,
    from: move.from,
    to: move.to,
    promotion: move.promotion || null,
    color: move.color,
    captured: move.captured || null,
    uci: move.lan || `${move.from}${move.to}${move.promotion || ''}`,
    fenAfter: fenAfter || move.after || null,
  };
}

function engineResultToInput(result) {
  const input = {
    from: engineSquareToAlgebraic(result.from),
    to: engineSquareToAlgebraic(result.to),
  };
  if (result.promotion) input.promotion = promotionToChar(result.promotion);
  return input;
}

function showsSuggestion(view = getView()) {
  return Boolean(state.suggestion && state.suggestion.fen === view.fen);
}

function canSuggest(view = getView()) {
  if (state.suggestReq || state.promotion) return false;
  if (view.game.isGameOver()) return false;
  if (view.live && view.game.turn() !== state.playerColor) return false;
  return true;
}

function canPlaySuggestion(view = getView()) {
  return Boolean(
    showsSuggestion(view) &&
    view.live &&
    !view.game.isGameOver() &&
    view.game.turn() === state.playerColor &&
    !state.suggestReq &&
    !state.promotion,
  );
}

function clearSuggestionState() {
  state.suggestion = null;
  state.triedIdeas = [];
  if (state.suggestReq) state.suggestReq = null;
}

function clearSelection() {
  state.selected = null;
  state.targets = new Map();
  state.dragging = null;
  state.dragOver = null;
}

function showToast(message) {
  // Un diálogo modal tapa el resto de la página: el aviso va dentro de él.
  (document.querySelector('dialog[open]') || document.body).append(els.toast);
  els.toast.textContent = message;
  els.toast.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => els.toast.classList.remove('is-visible'), 2700);
}

function announce(message) {
  clearTimeout(announceTimer);
  els.announcer.textContent = '';
  announceTimer = window.setTimeout(() => {
    els.announcer.textContent = message;
  }, 40);
}

/* -------------------------------------------------------------------------- */
/* Construcción y renderizado                                                 */
/* -------------------------------------------------------------------------- */

function buildBoard() {
  const fragment = document.createDocumentFragment();
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const square = `${FILE_NAMES[col]}${8 - row}`;
      const isLight = (col + (8 - row)) % 2 === 0;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `square ${isLight ? 'light' : 'dark'}`;
      button.dataset.square = square;
      button.dataset.base = isLight ? 'light' : 'dark';
      button.setAttribute('aria-label', square);
      button.dataset.contentKey = '';
      fragment.appendChild(button);
      squareEls.set(square, button);
    }
  }
  els.board.appendChild(fragment);
  layoutBoard();
  els.brandMark.innerHTML = pieceMarkup('wN');
  document.getElementById('side-choice-white').innerHTML = pieceMarkup('wK');
  document.getElementById('side-choice-black').innerHTML = pieceMarkup('bK');
}

function layoutBoard() {
  const order = state.playerColor === 'w'
    ? BOARD_ORDER_WHITE
    : [...BOARD_ORDER_WHITE].reverse();
  for (const square of order) {
    els.board.appendChild(squareEls.get(square));
  }
  els.board.setAttribute(
    'aria-label',
    `Tablero de ajedrez. Juegas con ${sideName(state.playerColor)}.`,
  );
}

function visualPosition(square) {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]) - 1;
  if (state.playerColor === 'w') {
    return { row: 7 - rank, col: file };
  }
  return { row: rank, col: 7 - file };
}

function coordinateMarkup(square) {
  const file = square[0];
  const rank = square[1];
  const { row, col } = visualPosition(square);
  let html = '';
  if (row === 7) html += `<span class="coord file" aria-hidden="true">${file}</span>`;
  if (col === 0) html += `<span class="coord rank" aria-hidden="true">${rank}</span>`;
  return html;
}

function renderRivalPickers() {
  for (const picker of document.querySelectorAll('.rival-picker')) {
    const value = picker.id === 'live-rival' ? state.rival : state.pendingRival;
    for (const button of picker.children) {
      button.setAttribute('aria-pressed', String(button.dataset.rival === value));
    }
    picker.parentElement.querySelector('[data-rival-help]').textContent = RIVAL_HELP[value];
  }
  els.sideDialogDesc.textContent = 'Elige rival y pulsa tu color para empezar.';
}

function renderSidePicker() {
  if (!els.sidePicker) return;
  for (const button of els.sidePicker.querySelectorAll('[data-side]')) {
    button.setAttribute(
      'aria-pressed',
      button.dataset.side === state.playerColor ? 'true' : 'false',
    );
  }
}

function renderBoard(view = getView(), { updateContent = true } = {}) {
  // Si una sugerencia llega mientras se arrastra, no reemplazamos el contenido
  // de las casillas: el arrastre nativo seguiría funcionando.
  if (state.dragging) updateContent = false;
  const boardMap = new Map();
  for (const row of view.game.board()) {
    for (const piece of row) {
      if (piece) boardMap.set(piece.square, piece);
    }
  }

  const lastMove = lastMoveForView(view);
  const suggestion = showsSuggestion(view) ? state.suggestion : null;
  const suggestedFrom = suggestion ? engineSquareToAlgebraic(suggestion.from) : null;
  const suggestedTo = suggestion ? engineSquareToAlgebraic(suggestion.to) : null;
  const legalTargets = state.selected && state.targets ? state.targets : null;
  // En la réplica se anotan las jugadas de ambos bandos; contra la app, sólo
  // las del usuario.
  const movableNow = canMoveNow(view);

  for (const [square, button] of squareEls) {
    const piece = boardMap.get(square) || null;
    const isSelected = state.selected === square;
    const targetMoves = legalTargets?.get(square) || null;
    const code = piece ? `${piece.color}${piece.type.toUpperCase()}` : '';
    const key = `${state.playerColor}:${code || 'empty'}`;

    if (updateContent && button.dataset.contentKey !== key) {
      button.innerHTML = coordinateMarkup(square) + (code ? pieceMarkup(code, 'piece') : '');
      button.dataset.contentKey = key;
    }

    const classes = ['square', button.dataset.base];
    if (lastMove && (lastMove.from === square || lastMove.to === square)) classes.push('last-move');
    if (isSelected) classes.push('selected');
    if (suggestedFrom === square) classes.push('suggest-from');
    if (suggestedTo === square) classes.push('suggest-to');
    if (isCheckSquare(view.game, square)) classes.push('in-check');
    if (targetMoves) {
      classes.push('legal');
      if (targetMoves.some((move) => Boolean(move.captured))) classes.push('capture');
    }
    if (state.dragging === square) classes.push('dragging');
    if (state.dragOver === square) classes.push('drag-over');
    button.className = classes.join(' ');

    const movable = movableNow && piece && piece.color === view.game.turn();
    button.draggable = Boolean(movable);
    button.dataset.movable = movable ? 'true' : 'false';
    if (isSelected) button.setAttribute('aria-pressed', 'true');
    else button.removeAttribute('aria-pressed');

    let label;
    if (piece) {
      const colorName = FEMININE_PIECES.has(piece.type)
        ? (piece.color === 'w' ? 'blanca' : 'negra')
        : PIECE_COLOR_NAMES[piece.color];
      label = `${square}, ${PIECE_NAMES[piece.type]} ${colorName}`;
    } else {
      label = `${square}, casilla libre`;
    }
    if (targetMoves) {
      label += targetMoves.some((move) => Boolean(move.captured)) ? ', captura legal' : ', movimiento legal';
    }
    if (isSelected) label += ', seleccionada';
    if (suggestedFrom === square) label += ', origen de la sugerencia';
    if (suggestedTo === square) label += ', destino de la sugerencia';
    if (isCheckSquare(view.game, square)) label += ', rey en jaque';
    button.setAttribute('aria-label', label);
    button.title = piece ? label : '';
  }
}

function renderArrows(view = getView()) {
  const suggestion = showsSuggestion(view) ? state.suggestion : null;
  if (!suggestion) {
    els.arrows.innerHTML = '';
    return;
  }

  const point = (square) => {
    const file = square & 7;
    const rank = square >> 3;
    if (state.playerColor === 'w') return { x: file + 0.5, y: 7.5 - rank };
    return { x: 7.5 - file, y: rank + 0.5 };
  };
  const start = point(suggestion.from);
  const end = point(suggestion.to);
  const x1 = start.x;
  const y1 = start.y;
  const x2 = end.x;
  const y2 = end.y;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = Math.hypot(dx, dy) || 1;
  const ux = dx / length;
  const uy = dy / length;
  const startTrim = 0.27;
  const endTrim = 0.31;
  const sx = x1 + ux * startTrim;
  const sy = y1 + uy * startTrim;
  const ex = x2 - ux * endTrim;
  const ey = y2 - uy * endTrim;

  const line = `x1="${sx}" y1="${sy}" x2="${ex}" y2="${ey}" pathLength="1"`;
  els.arrows.innerHTML = `
    <defs>
      <marker id="arrow-head-bg" viewBox="0 0 10 10" refX="7.6" refY="5" markerWidth="2.6" markerHeight="2.6" orient="auto-start-reverse">
        <path d="M0 0 L10 5 L0 10 Z" fill="#071710"></path>
      </marker>
      <marker id="arrow-head" viewBox="0 0 10 10" refX="7.6" refY="5" markerWidth="2.2" markerHeight="2.2" orient="auto-start-reverse">
        <path d="M0 0 L10 5 L0 10 Z" fill="#ffb24f"></path>
      </marker>
    </defs>
    <line ${line} class="suggestion-arrow suggestion-arrow-underlay" stroke="#071710" stroke-width="0.235" stroke-linecap="round" opacity="0.42" marker-end="url(#arrow-head-bg)"></line>
    <line ${line} class="suggestion-arrow" stroke="#ffb24f" stroke-width="0.135" stroke-linecap="round" marker-end="url(#arrow-head)"></line>
  `;
}

function gameOverCopy(game) {
  if (game.isCheckmate()) {
    const playerWon = game.turn() !== state.playerColor;
    return {
      title: playerWon ? 'Jaque mate. Ganaste.' : 'Jaque mate. Gana el rival.',
      subtitle: playerWon
        ? 'Buen ataque. Revisa la réplica o empieza otra partida.'
        : 'Revisa la réplica para encontrar la mejora o empieza otra partida.',
    };
  }
  if (game.isStalemate()) {
    return { title: 'Tablas por ahogado.', subtitle: 'El rey no tiene jugadas, pero no está en jaque.' };
  }
  if (game.isThreefoldRepetition()) {
    return { title: 'Tablas por repetición.', subtitle: 'La misma posición apareció tres veces.' };
  }
  if (game.isInsufficientMaterial()) {
    return { title: 'Tablas por material insuficiente.', subtitle: 'Ya no hay piezas suficientes para dar mate.' };
  }
  if (game.isDrawByFiftyMoves()) {
    return { title: 'Tablas por la regla de 50 jugadas.', subtitle: 'Pasaron 50 jugadas sin capturas ni peones movidos.' };
  }
  return { title: 'Tablas.', subtitle: 'La partida terminó en empate.' };
}

function renderStatus(view = getView()) {
  let eyebrow = 'Tu turno';
  let title = `Tu turno, ${sideName(state.playerColor)}.`;
  let subtitle = 'Mueve una pieza o revisa mi sugerencia.';
  let turn = view.game.turn() === 'w' ? 'Blancas' : 'Negras';

  if (!view.live) {
    eyebrow = 'Vista histórica';
    if (view.ply === 0) {
      title = 'La posición inicial.';
      subtitle = 'Desde aquí empezó la réplica. Vuelve al presente para continuar.';
    } else {
      const last = state.history[view.ply - 1];
      const absolute = view.ply + plyOffset();
      const moveNumber = Math.ceil(absolute / 2);
      const notation = absolute % 2 === 1 ? `${moveNumber}. ${last.san}` : `${moveNumber}... ${last.san}`;
      title = `Revisando ${notation}.`;
      subtitle = `La partida sigue en la jugada ${state.history.length}. Vuelve al presente para continuar.`;
    }
  } else if (view.game.isGameOver()) {
    eyebrow = 'Fin de la partida';
    const copy = gameOverCopy(view.game);
    title = copy.title;
    subtitle = copy.subtitle;
    turn = 'Final';
  } else if (view.game.turn() === state.playerColor) {
    if (view.game.inCheck()) {
      eyebrow = 'Tu turno';
      title = 'Tu turno · estás en jaque.';
      subtitle = 'Solo puedes responder al jaque.';
    } else {
      eyebrow = 'Tu turno';
      title = `Tu turno, ${sideName(state.playerColor)}.`;
      subtitle = 'Mueve una pieza o revisa mi sugerencia.';
    }
    turn = state.playerColor === 'w' ? 'Blancas' : 'Negras';
  } else if (hasRival()) {
    eyebrow = `Contra la app · ${RIVAL_NAMES[state.rival]}`;
    title = 'El rival está pensando…';
    subtitle = `Mueven las ${sideName(view.game.turn())}.`;
  } else {
    eyebrow = 'Anota su jugada';
    title = `Turno de las ${sideName(view.game.turn())}.`;
    subtitle = view.game.inCheck()
      ? 'El rival está en jaque: marca su respuesta en el tablero.'
      : 'Marca en el tablero la jugada que hizo el rival.';
    turn = view.game.turn() === 'w' ? 'Blancas' : 'Negras';
  }

  if (view.live && hasRival() && !view.game.isGameOver() && view.game.turn() === state.playerColor) {
    eyebrow = `Contra la app · ${RIVAL_NAMES[state.rival]}`;
    const last = lastMoveForView(view);
    if (last) subtitle = `El rival jugó ${last.san}.${view.game.inCheck() ? ' Responde al jaque.' : ''}`;
    else if (!view.game.inCheck()) subtitle = 'Mueve una pieza para empezar.';
  }
  if (view.game.isGameOver()) turn = 'Final';

  els.statusEyebrow.textContent = eyebrow;
  els.statusTitle.textContent = title;
  els.statusSubtitle.textContent = subtitle;
  els.turnLabel.textContent = turn;
  els.turnChip.classList.toggle('is-black', turn === 'Negras');
  els.turnChip.hidden = false;
  els.turnChip.setAttribute('aria-hidden', 'true');

  if (!view.live) {
    els.reviewBar.hidden = false;
    els.reviewText.textContent = view.ply === 0
      ? 'Estás viendo la posición inicial.'
      : `Estás revisando la jugada ${view.ply} de ${state.history.length}.`;
  } else {
    els.reviewBar.hidden = true;
  }

  if (!view.live) {
    els.boardHint.textContent = 'Vista histórica: vuelve al presente para mover.';
  } else if (state.promotion) {
    els.boardHint.textContent = 'Elige la pieza a la que quieres coronar el peón.';
  } else if (view.game.isGameOver()) {
    els.boardHint.textContent = 'La partida ha terminado. Revisa la réplica o empieza otra.';
  } else if (view.game.inCheck()) {
    els.boardHint.textContent = view.game.turn() === state.playerColor
      ? 'Estás en jaque: solo están disponibles las jugadas legales.'
      : 'El rival está en jaque: marca su respuesta en el tablero.';
  } else {
    els.boardHint.textContent = 'Toca una pieza y luego su casilla.';
  }

  els.undoBtn.disabled = pliesToUndo() === 0 || !view.live;
  els.prevBtn.disabled = view.ply === 0;
  els.nextBtn.disabled = view.live;
}

function targetMark() {
  return `<span class="target-mark" aria-hidden="true">${ICON.target}</span>`;
}

function suggestionEmptyMarkup() {
  if (hasRival()) {
    return `
      <div class="suggestion-empty">
        ${targetMark()}
        <div>
          <h3>Te toca.</h3>
          <p>Piensa tu jugada. Si te atascas, pide una pista.</p>
        </div>
      </div>
    `;
  }
  return `
    <div class="suggestion-empty">
      ${targetMark()}
      <div>
        <h3>¿Qué jugarías?</h3>
        <p>Pide una idea y te señalo la jugada con una flecha.</p>
      </div>
    </div>
  `;
}

function suggestionWaitingMarkup(color) {
  if (hasRival()) return suggestionThinkingMarkup('El rival piensa…', `Nivel ${RIVAL_NAMES[state.rival]}.`);
  return `
    <div class="suggestion-empty suggestion-waiting">
      <span class="target-mark waiting-mark" aria-hidden="true">${ICON.wait}</span>
      <div>
        <h3>Anota su jugada.</h3>
        <p>Marca en el tablero lo que jugaron las ${sideName(color)}. Después te digo qué responder.</p>
      </div>
    </div>
  `;
}

function suggestionThinkingMarkup(title, text) {
  return `
    <div class="suggestion-thinking">
      <span class="thinking-orbit" aria-hidden="true"></span>
      <div>
        <h3>${escapeHtml(title)}</h3>
        <p>${escapeHtml(text)}</p>
      </div>
    </div>
  `;
}

function suggestionDoneMarkup({ title, text, actions = '' }) {
  return `
    <div class="suggestion-done">
      <h3>${escapeHtml(title)}</h3>
      <p>${escapeHtml(text)}</p>
      ${actions ? `<div class="result-actions">${actions}</div>` : ''}
    </div>
  `;
}

function newGameButtonMarkup() {
  return `<button class="action-button" type="button" data-action="new-game">${ICON.plus}<span>Nueva partida</span></button>`;
}

function suggestionResultMarkup(view) {
  const suggestion = state.suggestion;
  const canPlay = canPlaySuggestion(view);
  const from = engineSquareToAlgebraic(suggestion.from);
  const to = engineSquareToAlgebraic(suggestion.to);
  const tone = suggestion.aggressive ? 'orange' : 'lime';
  const tag = escapeHtml(suggestion.tag || 'Sugerencia');
  const text = escapeHtml(suggestion.text || '');
  const meta = `Profundidad ${suggestion.depth ?? '—'} · ${suggestion.aggressive ? 'estilo agresivo' : 'estilo equilibrado'}`;

  let actions = '';
  if (canPlay) {
    actions += `<button class="action-primary" type="button" data-action="play-suggestion">${ICON.play}<span>Jugar sugerencia</span></button>`;
  } else if (!view.live) {
    actions += `<button class="action-button" type="button" data-action="return-live">${ICON.arrowRight}<span>Volver al presente</span></button>`;
  }

  let note = '';
  if (!canPlay && !view.live) {
    note = `<p class="result-note">Vista histórica: vuelve al presente para jugar esta idea.</p>`;
  }

  return `
    <div class="suggestion-result">
      <div class="result-topline">
        <span class="result-label">${view.live ? 'Mejor idea para ti' : 'Mejor idea en esta posición'}</span>
        <span class="tag" data-tone="${tone}">${tag}</span>
      </div>
      <div class="result-move-row">
        <p class="result-san">${escapeHtml(suggestion.san)}</p>
        <span class="result-coords">${from} → ${to}</span>
      </div>
      <p class="result-detail">${text}</p>
      ${actions ? `<div class="result-actions">${actions}</div>` : ''}
      ${note}
      <p class="result-meta">${meta}</p>
    </div>
  `;
}

function renderSuggestion(view = getView()) {
  const suggesting = Boolean(state.suggestReq);

  els.suggestionCard.dataset.aggressive = String(state.aggressive);
  els.aggressiveToggle.checked = state.aggressive;
  els.aggressiveToggle.disabled = suggesting || Boolean(state.promotion);
  els.aggressiveHelp.textContent = state.aggressive
    ? 'Entre jugadas casi iguales, elige la más atacante.'
    : 'Precisión máxima: la mejor jugada.';

  if (view.game.isGameOver()) els.suggestionSide.textContent = 'Final';
  else els.suggestionSide.textContent = view.game.turn() === 'w' ? 'Blancas' : 'Negras';

  if (suggesting) {
    els.suggestionContent.innerHTML = suggestionThinkingMarkup(
      'Buscando una idea…',
      state.aggressive ? 'Comparo las mejores jugadas y prefiero la que más ataca.' : 'Miro en profundidad la mejor jugada de Stockfish.',
    );
  } else if (showsSuggestion(view)) {
    els.suggestionContent.innerHTML = suggestionResultMarkup(view);
  } else if (view.game.isGameOver()) {
    if (view.live) {
      const copy = gameOverCopy(view.game);
      els.suggestionContent.innerHTML = suggestionDoneMarkup({
        title: copy.title,
        text: 'No quedan jugadas por sugerir. Revisa la réplica o reinicia el tablero.',
        actions: newGameButtonMarkup(),
      });
    } else {
      els.suggestionContent.innerHTML = suggestionDoneMarkup({
        title: 'Sin jugadas aquí.',
        text: 'La partida ya terminó en esta posición. Puedes volver al presente o revisar otra jugada.',
        actions: `<button class="action-button" type="button" data-action="return-live">${ICON.arrowRight}<span>Volver al presente</span></button>`,
      });
    }
  } else if (view.live && view.game.turn() !== state.playerColor) {
    els.suggestionContent.innerHTML = suggestionWaitingMarkup(view.game.turn());
  } else {
    els.suggestionContent.innerHTML = suggestionEmptyMarkup();
  }

  let label = hasRival() && view.live ? 'Pedir pista' : 'Sugerir jugada';
  if (suggesting) {
    label = 'Buscando una idea…';
  } else if (showsSuggestion(view)) {
    label = 'Otra sugerencia';
  } else if (view.game.isGameOver()) {
    label = 'La partida terminó';
  } else if (view.live && view.game.turn() !== state.playerColor) {
    label = 'Esperando al rival';
  }

  els.suggestBtnLabel.textContent = label;
  els.suggestBtn.disabled = suggesting || !canSuggest(view);
  els.suggestBtn.classList.toggle('is-busy', suggesting);
  els.suggestBtn.setAttribute('aria-busy', suggesting ? 'true' : 'false');
}

let mobileSuggestionObserver = null;

function syncMobileSuggestionSpace() {
  const bar = els.mobileSuggestion;
  const visible = !bar.hidden && window.getComputedStyle(bar).display !== 'none';
  document.body.classList.toggle('has-mobile-suggestion', visible);
  const height = visible ? Math.ceil(bar.getBoundingClientRect().height) : 0;
  document.documentElement.style.setProperty(
    '--mobile-suggestion-space',
    `${height ? height + 24 : 0}px`,
  );
}

function renderMobileSuggestion(view = getView()) {
  const hasSuggestion = showsSuggestion(view);
  const searching = Boolean(state.suggestReq);
  // En revisión la barra también está: sirve para pedir la idea de esa posición.
  const reviewing = !view.live;
  // Contra la app no se sugiere sin pedirlo: la barra ofrece una pista.
  const offersHint = view.live && hasRival() && view.game.turn() === state.playerColor;
  const active = !state.promotion && !view.game.isGameOver() && (hasSuggestion || searching || reviewing || offersHint);

  els.mobileSuggestion.hidden = !active;
  if (!active) {
    state.mobileDetailOpen = false;
    state.mobileDetailKey = '';
    els.mobileSuggestion.removeAttribute('aria-busy');
    els.mobileSuggestionDetail.hidden = true;
    els.mobileSuggestionDetailToggle.setAttribute('aria-expanded', 'false');
    syncMobileSuggestionSpace();
    return;
  }

  if (searching) {
    state.mobileDetailOpen = false;
    els.mobileSuggestion.dataset.state = 'thinking';
    els.mobileSuggestion.setAttribute('aria-busy', 'true');
    els.mobileSuggestionSan.textContent = 'Buscando una idea…';
    els.mobileSuggestionTag.hidden = true;
    els.mobileSuggestionDetailToggle.hidden = true;
    els.mobileSuggestionActions.hidden = true;
    els.mobileSuggestionDetail.hidden = true;
    els.mobileSuggestionDetailToggle.setAttribute('aria-expanded', 'false');
    syncMobileSuggestionSpace();
    return;
  }

  const single = reviewing || !hasSuggestion;
  els.mobileSuggestionPlay.hidden = single;
  els.mobileSuggestionActions.classList.toggle('is-single', single);
  if (hasSuggestion) els.mobileSuggestionOther.textContent = 'Otra idea';
  else els.mobileSuggestionOther.textContent = reviewing ? 'Analizar esta posición' : 'Pedir pista';
  if (!hasSuggestion) {
    state.mobileDetailOpen = false;
    els.mobileSuggestion.dataset.state = 'idle';
    els.mobileSuggestion.setAttribute('aria-busy', 'false');
    els.mobileSuggestionSan.textContent = reviewing ? '¿Qué se podía jugar aquí?' : '¿Te atascas?';
    els.mobileSuggestionTag.hidden = true;
    els.mobileSuggestionDetailToggle.hidden = true;
    els.mobileSuggestionDetail.hidden = true;
    els.mobileSuggestionActions.hidden = false;
    els.mobileSuggestionOther.disabled = !canSuggest(view);
    syncMobileSuggestionSpace();
    return;
  }

  const suggestion = state.suggestion;
  const detailKey = `${suggestion.fen}|${suggestion.uci}|${suggestion.aggressive}|${suggestion.tag}`;
  if (state.mobileDetailKey !== detailKey) {
    state.mobileDetailKey = detailKey;
    state.mobileDetailOpen = false;
  }

  els.mobileSuggestion.dataset.state = 'ready';
  els.mobileSuggestion.setAttribute('aria-busy', 'false');
  els.mobileSuggestionSan.textContent = suggestion.san;
  els.mobileSuggestionTag.textContent = suggestion.tag || 'Sugerencia';
  els.mobileSuggestionTag.dataset.tone = suggestion.aggressive ? 'orange' : 'lime';
  els.mobileSuggestionTag.hidden = false;
  els.mobileSuggestionDetailToggle.hidden = false;
  els.mobileSuggestionActions.hidden = false;
  els.mobileSuggestionPlay.disabled = !canPlaySuggestion(view);
  els.mobileSuggestionOther.disabled = !canSuggest(view);
  els.mobileSuggestionText.textContent = suggestion.text || 'La idea está marcada con la flecha en el tablero.';
  els.mobileSuggestionMeta.textContent = `Profundidad ${suggestion.depth ?? '—'} · ${suggestion.aggressive ? 'estilo agresivo' : 'estilo equilibrado'}`;
  els.mobileSuggestionDetail.hidden = !state.mobileDetailOpen;
  els.mobileSuggestionDetailToggle.setAttribute('aria-expanded', String(state.mobileDetailOpen));
  els.mobileSuggestionDetailLabel.textContent = state.mobileDetailOpen ? 'Ocultar idea' : 'Ver idea';
  syncMobileSuggestionSpace();
}

function historyButton(record, ply, currentPly, live) {
  if (!record) {
    return '<span class="move-btn is-placeholder" aria-hidden="true"></span>';
  }
  const classes = ['move-btn'];
  if (ply === currentPly) classes.push('is-current');
  if (!live && ply > currentPly) classes.push('is-future');
  const position = ply === currentPly ? 'Posición actual' : `Posición después de ${record.san}`;
  return `<button class="${classes.join(' ')}" type="button" data-ply="${ply}" aria-label="${escapeHtml(position)}">${escapeHtml(record.san)}</button>`;
}

function renderHistory() {
  const current = currentPly();
  const live = state.reviewIndex === null;
  const previousScroll = els.moveList.scrollTop;
  let html = '';

  if (state.history.length === 0) {
    html = `
      <div class="move-list-empty">
        <span class="empty-mini-board" aria-hidden="true">${'<span></span>'.repeat(9)}</span>
        <span><b>Todavía no hay jugadas.</b><br>Aquí irá apareciendo la partida.</span>
      </div>
    `;
  } else {
    const offset = plyOffset();
    for (let i = -offset; i < state.history.length; i += 2) {
      const white = state.history[i];
      const black = state.history[i + 1];
      html += `
        <div class="move-row">
          <span class="move-number" aria-hidden="true">${(i + offset) / 2 + 1}.</span>
          ${historyButton(white, i + 1, current, live)}
          ${historyButton(black, i + 2, current, live)}
        </div>
      `;
    }
    html += `
      <button class="history-start ${current === 0 ? 'is-current' : ''}" type="button" data-ply="0">
        ${ICON.start}<span>Inicio</span>
      </button>
    `;
  }

  els.moveList.innerHTML = html;
  els.historyMode.classList.toggle('is-review', !live);
  els.historyModeLabel.textContent = live ? 'En vivo' : 'Revisión';
  els.historyMode.setAttribute('aria-label', live ? 'Historial en vivo' : 'Historial en revisión');

  if (live) {
    if (state.historyRenderedCount !== state.history.length) {
      els.moveList.scrollTop = els.moveList.scrollHeight;
      // En móvil la lista es una tira horizontal.
      els.moveList.scrollLeft = els.moveList.scrollWidth;
    } else {
      els.moveList.scrollTop = previousScroll;
    }
  } else {
    const currentEl = els.moveList.querySelector('.is-current');
    if (currentEl) {
      els.moveList.scrollTop = Math.max(0, currentEl.offsetTop - 42);
      els.moveList.scrollLeft = Math.max(0, currentEl.offsetLeft - els.moveList.clientWidth / 2);
    }
  }
  state.historyRenderedCount = state.history.length;
}

function setMoveFeedback(message, tone = '') {
  els.moveFeedback.textContent = message;
  els.moveFeedback.classList.toggle('is-error', tone === 'error');
  els.moveFeedback.classList.toggle('is-success', tone === 'success');
}

function resetMoveFeedback() {
  setMoveFeedback(DEFAULT_MOVE_HELP);
}

function renderMoveEntry(view = getView()) {
  const locked = !canMoveNow(view);
  els.moveInput.disabled = locked;
  els.moveEntrySubmit.disabled = locked;
  if (locked && view.live && !view.game.isGameOver()) {
    els.moveInput.placeholder = 'Espera al rival…';
  } else if (locked) {
    els.moveInput.placeholder = view.live ? 'La partida terminó' : 'Vuelve al presente para anotar';
  } else if (view.game.turn() === state.playerColor) {
    els.moveInput.placeholder = 'e4, Cf3, e2e4…';
  } else {
    els.moveInput.placeholder = `Anota la jugada de las ${sideName(view.game.turn())}…`;
  }
}

function renderAll() {
  const view = getView();
  renderRivalPickers();
  renderSidePicker();
  renderStatus(view);
  renderBoard(view);
  renderArrows(view);
  renderSuggestion(view);
  renderMobileSuggestion(view);
  renderMoveEntry(view);
  renderHistory(view);
}

/* -------------------------------------------------------------------------- */
/* Flujo de la partida                                                        */
/* -------------------------------------------------------------------------- */

function executeHumanMove(input) {
  if (state.reviewIndex !== null) {
    showToast('Vista histórica: vuelve al presente para mover.');
    return false;
  }
  if (state.game.isGameOver()) return false;

  let move;
  try {
    move = state.game.move(input);
  } catch (error) {
    showToast('Esa jugada no es legal.');
    renderAll();
    return false;
  }
  if (!move) return false;

  state.suggestReq = null;
  state.suggestion = null;
  state.triedIdeas = [];
  clearSelection();
  state.promotion = null;
  els.promotionOverlay.hidden = true;
  els.moveInput.value = '';
  resetMoveFeedback();
  state.history.push(moveRecord(move, state.game.fen()));
  state.historyRenderedCount = -1;
  saveCurrentGame();

  if (state.game.isGameOver()) {
    renderAll();
    const copy = gameOverCopy(state.game);
    announce(copy.title);
    return true;
  }

  renderAll();
  const nextColor = state.game.turn();
  if (hasRival()) {
    announce(nextColor === state.playerColor ? `El rival juega ${move.san}. Es tu turno.` : `Juegas ${move.san}. El rival piensa.`);
  } else announce(
    nextColor === state.playerColor
      ? `Marcas ${move.san}. Es tu turno.`
      : `Marcas ${move.san}. Es el turno de las ${sideName(nextColor)}.`,
  );
  maybeAutoSuggest();
  return true;
}

function applyMoveSequence(inputs) {
  // Las jugadas ya vienen validadas. Se aplican sobre la partida en curso, no
  // sobre una copia hecha desde la FEN, para conservar las repeticiones.
  const records = inputs.map((input) => {
    const move = state.game.move(input);
    return moveRecord(move, state.game.fen());
  });

  state.suggestReq = null;
  state.suggestion = null;
  state.triedIdeas = [];
  state.promotion = null;
  clearSelection();
  els.promotionOverlay.hidden = true;

  state.history.push(...records);
  state.historyRenderedCount = -1;
  saveCurrentGame();
  renderAll();

  if (state.game.isGameOver()) {
    announce(gameOverCopy(state.game).title);
    return;
  }

  const last = records[records.length - 1];
  announce(
    records.length === 1
      ? `Marcas ${last.san}.`
      : `Marcas ${records.length} jugadas. La última: ${last.san}.`,
  );
  maybeAutoSuggest();
}

function submitMoveEntry(event) {
  if (event) event.preventDefault();
  const view = getView();
  if (!view.live) {
    setMoveFeedback('Vuelve al presente para anotar.', 'error');
    return;
  }
  if (view.game.isGameOver()) {
    setMoveFeedback('La partida terminó. Empieza una nueva para seguir.', 'error');
    return;
  }

  const tokens = extractEntryTokens(els.moveInput.value);
  if (tokens.length === 0) {
    setMoveFeedback('Escribe una jugada. Ejemplo: e4, Cf3 o e2e4.', 'error');
    els.moveInput.focus();
    return;
  }

  if (hasRival() && tokens.length > 1) {
    setMoveFeedback('Contra la app, escribe sólo tu jugada.', 'error');
    els.moveInput.focus();
    return;
  }

  // Validamos toda la secuencia antes de tocar la partida: si una jugada no
  // encaja, no se anota a medias.
  const probe = new Chess(view.game.fen());
  const notation = detectNotation(tokens);
  const inputs = [];
  const resolvedMoves = [];
  for (const token of tokens) {
    const resolved = resolveEntryMove(probe, token, notation);
    if (resolved.status !== 'ok') {
      setMoveFeedback(describeEntryError(resolved, token), 'error');
      els.moveInput.focus();
      els.moveInput.select();
      return;
    }
    inputs.push(moveInputFromMove(resolved.move));
    resolvedMoves.push(resolved.move);
    probe.move(resolved.move);
  }

  state.refocusEntry = hasRival();
  applyMoveSequence(inputs);
  els.moveInput.value = '';
  const lastSan = resolvedMoves[resolvedMoves.length - 1].san;
  setMoveFeedback(
    inputs.length === 1
      ? `Anotada ${lastSan}.`
      : `Anotadas ${inputs.length} jugadas. La última fue ${lastSan}.`,
    'success',
  );
  els.moveInput.focus();
}

function selectSquare(square) {
  const moves = state.game.moves({ square, verbose: true });
  if (moves.length === 0) {
    clearSelection();
    renderBoard();
    return;
  }
  state.selected = square;
  state.targets = new Map();
  for (const move of moves) {
    if (!state.targets.has(move.to)) state.targets.set(move.to, []);
    state.targets.get(move.to).push(move);
  }
  renderBoard(getView());
}

function handleSquareClick(square) {
  if (performance.now() < state.suppressClickUntil) return;
  if (state.promotion) return;

  if (state.reviewIndex !== null) {
    showToast('Vista histórica: vuelve al presente para mover.');
    return;
  }

  const view = getView();
  if (!canMoveNow(view)) return;

  if (state.selected) {
    if (state.selected === square) {
      clearSelection();
      renderBoard(view);
      return;
    }
    if (state.targets.has(square)) {
      attemptMove(state.selected, square);
      return;
    }
    const piece = state.game.get(square);
    if (piece && piece.color === view.game.turn()) {
      selectSquare(square);
      return;
    }
    clearSelection();
    renderBoard(view);
    return;
  }

  const piece = state.game.get(square);
  if (piece && piece.color === view.game.turn()) selectSquare(square);
}

function attemptMove(from, to) {
  let moves;
  try {
    moves = state.game.moves({ square: from, verbose: true }).filter((move) => move.to === to);
  } catch {
    moves = [];
  }
  if (moves.length === 0) return false;

  if (moves.some((move) => move.promotion)) {
    openPromotion(from, to, moves);
    return true;
  }
  return executeHumanMove({ from, to });
}

function openPromotion(from, to, moves) {
  state.promotion = { from, to };
  const color = state.game.turn();
  const available = new Set(moves.map((move) => move.promotion).filter(Boolean));
  const inner = PROMOTION_OPTIONS
    .filter((option) => available.has(option.value))
    .map((option) => `
      <button class="promotion-option" type="button" data-promotion="${option.value}" aria-label="Coronar en ${option.name.toLowerCase()}">
        ${pieceMarkup(`${color}${option.code}`)}
        <span>${option.name}</span>
      </button>
    `)
    .join('');
  els.promotionOptions.innerHTML = inner;
  els.promotionOverlay.hidden = false;
  renderAll();
  const first = els.promotionOptions.querySelector('button');
  if (first) first.focus();
}

function cancelPromotion() {
  if (!state.promotion) return;
  const { from } = state.promotion;
  state.promotion = null;
  els.promotionOverlay.hidden = true;
  renderAll();
  maybeAutoSuggest();
  const square = squareEls.get(from);
  if (square) square.focus();
}

function choosePromotion(promotion) {
  if (!state.promotion) return;
  const { from, to } = state.promotion;
  state.promotion = null;
  els.promotionOverlay.hidden = true;
  executeHumanMove({ from, to, promotion });
  const target = squareEls.get(to);
  if (target) target.focus();
}

function playSuggestion() {
  const view = getView();
  if (!canPlaySuggestion(view)) return;
  const suggestion = state.suggestion;
  state.suggestion = null;
  state.triedIdeas = [];
  clearSelection();
  executeHumanMove(engineResultToInput(suggestion));
}

function requestSuggestion(cycle = false) {
  const view = getView();
  if (!canSuggest(view)) return;

  if (cycle && state.suggestion) {
    state.triedIdeas.push(state.suggestion.uci);
  } else if (!cycle) {
    state.triedIdeas = [];
  }

  const exclude = [...new Set(state.triedIdeas)];
  const request = {
    fen: view.fen,
    aggressive: state.aggressive,
  };
  state.suggestReq = request;
  state.suggestion = null;
  clearSelection();
  renderAll();

  engineRequest({
    type: 'suggest',
    fen: request.fen,
    startFen: state.startFen,
    moves: state.history.slice(0, view.ply).map((record) => record.uci),
    aggressive: request.aggressive,
    timeMs: SUGGEST_TIME_MS,
    maxDepth: SUGGEST_DEPTH,
    exclude,
  }).then((result) => {
    if (state.suggestReq !== request) return;
    state.suggestReq = null;

    if (result.allExcluded) {
      if (exclude.length > 0) {
        state.triedIdeas = [];
        requestSuggestion(false);
      } else {
        showToast('No hay ideas disponibles para esta posición.');
        renderAll();
      }
      return;
    }

    if (!result || result.gameOver || !result.move) {
      renderAll();
      return;
    }

    const description = describeSuggestion(view.game, result, { aggressive: request.aggressive });
    if (!description.legal) {
      showToast('No pude aplicar la sugerencia. Inténtalo de nuevo.');
      renderAll();
      return;
    }
    if (result.mateIn && result.mateIn > 1) {
      description.tag = `Mate en ${result.mateIn}`;
      description.text = `Hay un mate forzado en ${result.mateIn} jugadas. Esta es la primera.`;
    } else if (result.matedIn) {
      description.tag = `Te dan mate en ${result.matedIn}`;
      description.text = result.matedIn === 1
        ? 'Tras esta jugada, el rival puede dar mate en la siguiente.'
        : `Tras esta jugada, el rival puede forzar el mate en ${result.matedIn} jugadas.`;
    }

    state.suggestion = {
      ...result,
      ...description,
      san: description.san || result.san,
      fen: view.fen,
      aggressive: request.aggressive,
      uci: result.uci,
    };
    state.suggestion.uci = state.suggestion.uci || result.uci;
    renderAll();
    announce(`Sugerencia: ${state.suggestion.san}. ${state.suggestion.text}`);
  }).catch((error) => {
    if (state.suggestReq !== request) return;
    state.suggestReq = null;
    console.error('No se pudo calcular la sugerencia.', error);
    showToast('No pude calcular una sugerencia. Inténtalo de nuevo.');
    renderAll();
  });
}

function resetNewGame(startFen = START_FEN) {
  state.rivalReq = null;
  state.suggestReq = null;
  state.suggestion = null;
  state.triedIdeas = [];
  state.promotion = null;
  clearSelection();
  state.game = new Chess(startFen);
  state.startFen = startFen;
  state.history = [];
  state.reviewIndex = null;
  state.historyRenderedCount = -1;
  saveCurrentGame();
  els.promotionOverlay.hidden = true;
  els.moveInput.value = '';
  resetMoveFeedback();
  renderAll();
  maybeAutoSuggest();
}

function startNewGameAs(color, startFen = START_FEN) {
  state.needsSide = false;
  state.playerColor = color;
  writePlayerColorPreference(color);
  layoutBoard();
  resetNewGame(startFen);

  const rivalMoves = state.game.turn() !== state.playerColor;
  if (hasRival()) {
    announce(`Nueva partida contra la app, nivel ${RIVAL_NAMES[state.rival]}. Juegas con ${sideName(state.playerColor)}.`);
    showToast(`Contra la app · ${RIVAL_NAMES[state.rival]}. Juegas con ${sideName(state.playerColor)}.`);
    return;
  }
  announce(
    rivalMoves
      ? `Nueva partida. Juegas con ${sideName(state.playerColor)}. Anota la jugada del rival.`
      : `Nueva partida. Juegas con ${sideName(state.playerColor)}.`,
  );
  showToast(
    rivalMoves
      ? `Nueva partida. Anota la jugada de las ${sideName(state.game.turn())}.`
      : `Nueva partida. Juegas con ${sideName(state.playerColor)}.`,
  );
}

function openSideDialog(mode) {
  if (mode !== 'initial' && mode !== 'new') return;
  state.sideDialogMode = mode;
  state.pendingRival = state.rival;
  renderRivalPickers();
  els.sideDialogEyebrow.textContent = mode === 'initial' ? 'Antes de empezar' : 'Nueva partida';
  els.sideDialogCancel.hidden = mode === 'initial';
  if (!els.sideDialog.open) els.sideDialog.showModal();
  // Mostramos la pregunta sin preseleccionar ningún color.
  els.sideDialog.focus();
}

function closeSideDialog() {
  state.sideDialogMode = null;
  if (els.sideDialog.open) els.sideDialog.close();
}

function chooseSideFromDialog(color) {
  if (color !== 'w' && color !== 'b') return;
  closeSideDialog();
  applyPendingRival();
  startNewGameAs(color);
}

function newGame() {
  // El color se sortea en cada partida: siempre preguntamos, no lo heredamos.
  openSideDialog('new');
}

function setPlayerColor(color) {
  if (color !== 'w' && color !== 'b') return;
  if (color === state.playerColor) return;
  if (gameInProgress()) {
    const accepted = window.confirm(
      `¿Empezar una partida nueva como ${sideName(color)}? Se perderá la partida actual.`,
    );
    if (!accepted) return;
  }
  els.settingsDialog.close();
  startNewGameAs(color);
}

/**
 * Siguiente paso automático. Contra la app, mueve el rival si le toca. En la
 * réplica, calcula una sugerencia en cuanto es el turno del jugador; no hace
 * nada si ya hay una idea visible, si se está pensando o si es turno rival.
 */
function maybeAutoSuggest() {
  const view = getView();
  if (hasRival()) {
    if (view.live && !view.game.isGameOver() && view.game.turn() !== state.playerColor) requestRivalMove(view);
    return;
  }
  if (!view.live || state.suggestion || state.suggestReq || state.promotion) return;
  if (!canSuggest(view)) return;
  requestSuggestion(false);
}

/** Pide al motor la jugada del rival y la anota. */
function requestRivalMove(view) {
  if (state.rivalReq) return;
  const request = {
    type: 'rival',
    level: state.rival,
    fen: view.fen,
    startFen: state.startFen,
    moves: state.history.map((record) => record.uci),
    timeMs: RIVAL_TIME_MS,
  };
  state.rivalReq = request;
  const pause = new Promise((resolve) => setTimeout(resolve, RIVAL_MIN_DELAY_MS));
  Promise.all([engineRequest(request).catch(() => fallbackAnalysis(request)), pause]).then(([result]) => {
    // Se deshizo, se cambió de partida o se está revisando: ya no vale.
    if (state.rivalReq !== request) return;
    state.rivalReq = null;
    if (!result?.uci) throw new Error('sin jugada');
    executeHumanMove(engineResultToInput(result));
    if (state.refocusEntry) els.moveInput.focus();
    state.refocusEntry = false;
  }).catch((error) => {
    if (state.rivalReq === request) state.rivalReq = null;
    console.error('El rival no pudo mover.', error);
    showToast('El rival no pudo mover. Deshaz tu jugada e inténtalo de nuevo.');
  });
}

/** Cambia de rival sin tocar la partida. */
function setRival(value) {
  if (!RIVALS.includes(value) || value === state.rival) return;
  state.rival = value;
  writeRivalPreference(value);
  state.rivalReq = null;
  state.suggestReq = null;
  state.suggestion = null;
  state.triedIdeas = [];
  state.promotion = null;
  els.promotionOverlay.hidden = true;
  clearSelection();
  saveCurrentGame();
  renderAll();
  maybeAutoSuggest();
}

/** Las partidas nuevas estrenan el rival elegido en su diálogo. */
function applyPendingRival() {
  state.rival = state.pendingRival;
  writeRivalPreference(state.rival);
}

function undoMove() {
  // En la vista histórica no se deshace: borraría una jugada que no se ve.
  const count = pliesToUndo();
  if (count === 0 || state.reviewIndex !== null) return;

  state.rivalReq = null;

  state.suggestReq = null;
  state.suggestion = null;
  state.triedIdeas = [];
  state.promotion = null;
  clearSelection();
  els.promotionOverlay.hidden = true;
  els.moveInput.value = '';
  resetMoveFeedback();

  // Se usa el undo de chess.js para no perder el recuento de repeticiones.
  for (let i = 0; i < count; i++) {
    state.history.pop();
    state.game.undo();
  }
  state.reviewIndex = null;
  state.historyRenderedCount = -1;
  saveCurrentGame();
  renderAll();
  announce('Jugada deshecha.');
  showToast('Jugada deshecha.');
  maybeAutoSuggest();
}

function setReview(ply) {
  if (ply < 0 || ply > state.history.length) return;
  if (state.dragging) return;
  // La última jugada es la posición actual: no hay nada que revisar.
  if (ply === state.history.length) {
    returnToLive();
    return;
  }
  // Al volver al presente se le pide otra vez la jugada al rival.
  state.rivalReq = null;
  state.suggestReq = null;
  state.suggestion = null;
  state.triedIdeas = [];
  state.promotion = null;
  clearSelection();
  els.promotionOverlay.hidden = true;
  state.reviewIndex = ply;
  state.historyRenderedCount = -1;
  renderAll();
  if (ply === 0) announce('Posición inicial.');
  else announce(`Revisando la jugada ${ply}: ${state.history[ply - 1].san}.`);
}

function returnToLive() {
  if (state.reviewIndex === null) return;
  state.reviewIndex = null;
  state.suggestReq = null;
  state.suggestion = null;
  state.triedIdeas = [];
  state.promotion = null;
  clearSelection();
  els.promotionOverlay.hidden = true;
  state.historyRenderedCount = -1;
  renderAll();
  maybeAutoSuggest();
}

/** Avanza o retrocede por la partida sin tocarla. */
function stepReview(delta) {
  const ply = currentPly() + delta;
  if (ply < 0 || ply > state.history.length) return;
  setReview(ply);
}

/* -------------------------------------------------------------------------- */
/* Empezar desde una imagen                                                   */
/* -------------------------------------------------------------------------- */

const PALETTE = ['wK', 'wQ', 'wR', 'wB', 'wN', 'wP', 'bK', 'bQ', 'bR', 'bB', 'bN', 'bP'];
const CASTLING_LABELS = { K: 'Blancas, corto', Q: 'Blancas, largo', k: 'Negras, corto', q: 'Negras, largo' };
const MAX_IMAGE_SIDE = 1600;
let templatesPromise = null;

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('imagen'));
    image.src = src;
  });
}

function drawToCanvas(image, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  // El fondo gris evita que un PNG transparente se lea como negro.
  context.fillStyle = '#88a090';
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0, width, height);
  return { canvas, pixels: context.getImageData(0, 0, width, height) };
}

/** Las piezas de la app sirven de referencia para reconocer las de la imagen. */
function pieceTemplates() {
  templatesPromise ||= Promise.all(Object.entries(PIECE_SVGS).map(async ([code, svg]) => {
    const image = await loadImage(`data:image/svg+xml,${encodeURIComponent(svg)}`);
    return makeTemplate(code[1].toLowerCase(), drawToCanvas(image, 96, 96).pixels);
  })).then((own) => [
    own.filter(Boolean),
    ...Object.values(PIECE_STYLES).map((masks) => (
      Object.entries(masks).map(([role, mask]) => templateFromMask(role, mask))
    )),
  ]);
  return templatesPromise;
}

function pickImage() {
  els.imageInput.value = '';
  els.imageInput.click();
}

async function readImageFile(file) {
  if (!file) return;
  showToast('Leyendo la imagen…');
  const url = URL.createObjectURL(file);
  try {
    const image = await loadImage(url);
    const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
    const { canvas, pixels } = drawToCanvas(
      image,
      Math.max(1, Math.round(image.naturalWidth * scale)),
      Math.max(1, Math.round(image.naturalHeight * scale)),
    );
    const templates = await pieceTemplates();
    // Un respiro para que el aviso llegue a pintarse antes de calcular.
    await new Promise((resolve) => setTimeout(resolve, 30));
    const box = findBoard(pixels);
    openSetup(canvas, box, box ? readBoard(pixels, box, templates) : null);
  } catch (error) {
    console.warn('No se pudo leer la imagen.', error);
    showToast('No pude abrir esa imagen. Prueba con una captura en PNG o JPG.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

function openSetup(canvas, box, reading) {
  const squares = reading?.squares || new Array(64).fill(null);
  const cells = squares.map((square) => square && `${square.color}${square.role.toUpperCase()}`);
  const bottom = guessBottom(cells);
  // Turno: manda el jaque; luego, la última jugada resaltada; si no, tú.
  const lastMover = reading?.lastMove ? cells[reading.lastMove.to][0] : null;
  const turn = sideInCheck(cells, bottom) || (lastMover ? (lastMover === 'w' ? 'b' : 'w') : bottom);
  state.setup = {
    cells,
    unsure: new Set(squares.flatMap((square, i) => (square && !square.sure ? [i] : []))),
    selected: null,
    bottom,
    player: bottom,
    turn,
    noCastling: new Set(),
    found: Boolean(box),
  };

  const context = els.setupPhoto.getContext('2d');
  const { width, height } = els.setupPhoto;
  context.clearRect(0, 0, width, height);
  if (box) {
    context.drawImage(canvas, box.x, box.y, box.size, box.size, 0, 0, width, height);
  } else {
    const fit = Math.min(width / canvas.width, height / canvas.height);
    context.drawImage(canvas, (width - canvas.width * fit) / 2, (height - canvas.height * fit) / 2, canvas.width * fit, canvas.height * fit);
  }
  els.toast.classList.remove('is-visible');
  // Si se venía del diálogo de partida nueva, se respeta el rival ya elegido.
  if (!els.sideDialog.open && !els.setupDialog.open) state.pendingRival = state.rival;
  renderRivalPickers();
  closeSideDialog();
  if (!els.setupDialog.open) els.setupDialog.showModal();
  els.setupDialog.focus();
  renderSetup();
}

function currentSetup() {
  const { cells, bottom, turn, noCastling } = state.setup;
  const castling = possibleCastling(cells, bottom).filter((flag) => !noCastling.has(flag));
  return { cells, bottom, turn, castling };
}

function setupSquareName(index) {
  const real = state.setup.bottom === 'w' ? index : 63 - index;
  return BOARD_ORDER_WHITE[real];
}

function pieceLabel(code) {
  const type = code[1].toLowerCase();
  const feminine = FEMININE_PIECES.has(type);
  const color = code[0] === 'w' ? (feminine ? 'blanca' : 'blanco') : (feminine ? 'negra' : 'negro');
  return `${PIECE_NAMES[type]} ${color}`;
}

function renderSetup() {
  const { setup } = state;
  const focused = document.activeElement?.dataset?.cell;
  els.setupBoard.innerHTML = setup.cells.map((code, i) => {
    const classes = ['setup-cell', ((i >> 3) + (i & 7)) % 2 === 0 ? 'light' : 'dark'];
    if (setup.unsure.has(i)) classes.push('is-unsure');
    if (setup.selected === i) classes.push('is-selected');
    const label = `${setupSquareName(i)}, ${code ? pieceLabel(code) : 'vacía'}${setup.unsure.has(i) ? ', por revisar' : ''}`;
    return `<button class="${classes.join(' ')}" type="button" data-cell="${i}" aria-pressed="${setup.selected === i}" aria-label="${label}">${code ? pieceMarkup(code) : ''}</button>`;
  }).join('');
  if (focused !== undefined) els.setupBoard.querySelector(`[data-cell="${focused}"]`)?.focus({ preventScroll: true });

  const none = setup.selected === null;
  els.setupPalette.innerHTML = PALETTE.map((code) => (
    `<button type="button" data-piece="${code}" aria-label="${pieceLabel(code)}" ${none ? 'disabled' : ''}>${pieceMarkup(code)}</button>`
  )).join('') + `<button class="setup-erase" type="button" data-piece="" ${none ? 'disabled' : ''}>Vaciar</button>`;

  for (const [group, value] of [[els.setupPlayer, setup.player], [els.setupTurn, setup.turn], [els.setupBottom, setup.bottom]]) {
    for (const button of group.children) button.setAttribute('aria-pressed', String(button.dataset.value === value));
  }

  const options = possibleCastling(setup.cells, setup.bottom);
  els.setupCastlingField.hidden = options.length === 0;
  els.setupCastling.innerHTML = options.map((flag) => (
    `<label><input type="checkbox" data-castling="${flag}" ${setup.noCastling.has(flag) ? '' : 'checked'}> ${CASTLING_LABELS[flag]}</label>`
  )).join('');

  const result = checkSetup(currentSetup());
  els.setupStart.disabled = Boolean(result.error);
  let message = 'Compárala con tu imagen. Si algo no coincide, toca la casilla y elige la pieza.';
  if (!setup.found) {
    message = 'No encontré un tablero en la imagen. Prueba con una captura recta y completa, o coloca las piezas a mano.';
  } else if (result.error) {
    message = `${result.error} Toca la casilla y elige la pieza correcta.`;
  } else if (setup.unsure.size > 0) {
    message = `Revisa ${setup.unsure.size === 1 ? 'la casilla marcada' : `las ${setup.unsure.size} casillas marcadas`} en naranja: no estoy seguro.`;
  }
  els.setupMessage.textContent = message;
  els.setupMessage.classList.toggle('is-error', !setup.found || Boolean(result.error));
}

function startFromSetup() {
  const result = checkSetup(currentSetup());
  if (result.error) return;
  const { player } = state.setup;
  if (gameInProgress() && !window.confirm('¿Empezar desde esta posición? Se perderá la partida actual.')) return;
  state.needsSide = false;
  els.setupDialog.close();
  applyPendingRival();
  startNewGameAs(player, result.fen);
}

function wireSetupEvents() {
  els.imageBtn.addEventListener('click', pickImage);
  els.sideDialogImage.addEventListener('click', pickImage);
  els.setupOther.addEventListener('click', pickImage);
  els.imageInput.addEventListener('change', () => readImageFile(els.imageInput.files[0]));
  els.setupCancel.addEventListener('click', () => els.setupDialog.close());
  els.setupStart.addEventListener('click', startFromSetup);
  els.setupDialog.addEventListener('close', () => {
    state.setup = null;
    // Si se canceló antes de la primera partida, falta elegir color.
    if (state.needsSide) openSideDialog('initial');
  });
  els.setupBoard.addEventListener('click', (event) => {
    const cell = event.target.closest?.('[data-cell]');
    if (!cell) return;
    const index = Number(cell.dataset.cell);
    state.setup.selected = state.setup.selected === index ? null : index;
    renderSetup();
  });
  els.setupPalette.addEventListener('click', (event) => {
    const button = event.target.closest?.('[data-piece]');
    if (!button || state.setup.selected === null) return;
    state.setup.cells[state.setup.selected] = button.dataset.piece || null;
    state.setup.unsure.delete(state.setup.selected);
    state.setup.selected = null;
    renderSetup();
  });
  for (const [group, key] of [[els.setupPlayer, 'player'], [els.setupTurn, 'turn'], [els.setupBottom, 'bottom']]) {
    group.addEventListener('click', (event) => {
      const button = event.target.closest?.('[data-value]');
      if (!button) return;
      state.setup[key] = button.dataset.value;
      renderSetup();
    });
  }
  els.setupCastling.addEventListener('change', (event) => {
    const flag = event.target.dataset.castling;
    if (event.target.checked) state.setup.noCastling.delete(flag);
    else state.setup.noCastling.add(flag);
    renderSetup();
  });
  // En el ordenador también vale pegar una captura.
  document.addEventListener('paste', (event) => {
    const file = [...(event.clipboardData?.files || [])].find((item) => item.type.startsWith('image/'));
    if (!file) return;
    event.preventDefault();
    readImageFile(file);
  });
}

/* -------------------------------------------------------------------------- */
/* Arrastrar y soltar (ratón / trackpad)                                      */
/* -------------------------------------------------------------------------- */

function clearDragOver() {
  if (state.dragOver) {
    const previous = squareEls.get(state.dragOver);
    if (previous) previous.classList.remove('drag-over');
    state.dragOver = null;
  }
}

function handleDragStart(event) {
  if (state.promotion || state.reviewIndex !== null) {
    event.preventDefault();
    return;
  }
  const squareEl = event.target.closest?.('.square');
  if (!squareEl) return;
  const square = squareEl.dataset.square;
  if (!square) return;
  const view = getView();
  if (!canMoveNow(view)) {
    event.preventDefault();
    return;
  }
  const piece = state.game.get(square);
  if (!piece || piece.color !== view.game.turn()) {
    event.preventDefault();
    return;
  }

  state.selected = square;
  state.targets = new Map();
  for (const move of state.game.moves({ square, verbose: true })) {
    if (!state.targets.has(move.to)) state.targets.set(move.to, []);
    state.targets.get(move.to).push(move);
  }
  state.dragging = square;
  clearDragOver();
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', square);
  }
  renderBoard(view, { updateContent: false });
}

function handleDragOver(event) {
  if (!state.dragging) return;
  const squareEl = event.target.closest?.('.square');
  if (!squareEl) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
  const square = squareEl.dataset.square;
  if (square && state.dragOver !== square) {
    clearDragOver();
    state.dragOver = square;
    squareEl.classList.add('drag-over');
  }
}

function handleDrop(event) {
  if (!state.dragging) return;
  event.preventDefault();
  const squareEl = event.target.closest?.('.square');
  const from = state.dragging;
  const to = squareEl?.dataset.square || null;
  state.dragging = null;
  clearDragOver();
  state.suppressClickUntil = performance.now() + 220;
  // Quitamos las marcas de arrastre antes de abrir una promoción o de pintar
  // la jugada; así no queda ninguna casilla atenuada.
  renderBoard(getView(), { updateContent: false });
  if (to && to !== from) {
    const played = attemptMove(from, to);
    if (played) return;
  }
  renderBoard(getView());
}

function handleDragEnd() {
  state.suppressClickUntil = performance.now() + 220;
  if (state.dragging) {
    state.dragging = null;
    renderBoard(getView());
  }
  clearDragOver();
}

/* -------------------------------------------------------------------------- */
/* Eventos                                                                    */
/* -------------------------------------------------------------------------- */

function onToggleAggressive() {
  if (state.suggestReq || state.promotion) {
    els.aggressiveToggle.checked = state.aggressive;
    return;
  }
  const hadSuggestion = showsSuggestion(getView());
  state.aggressive = els.aggressiveToggle.checked;
  writeAggressivePreference(state.aggressive);
  state.suggestion = null;
  state.triedIdeas = [];
  state.suggestReq = null;
  renderAll();
  announce(state.aggressive
    ? 'Modo agresivo activado: puede asumir más riesgos.'
    : 'Modo agresivo desactivado: precisión máxima.');
  if (hadSuggestion && canSuggest(getView())) requestSuggestion(false);
  else maybeAutoSuggest();
}

function wireEvents() {
  wireSetupEvents();
  els.settingsBtn.addEventListener('click', () => {
    els.settingsDialog.showModal();
    els.settingsDialog.focus();
  });
  els.settingsClose.addEventListener('click', () => els.settingsDialog.close());
  document.addEventListener('click', (event) => {
    const button = event.target.closest?.('[data-rival]');
    if (!button) return;
    if (button.parentElement.id === 'live-rival') {
      setRival(button.dataset.rival);
      return;
    }
    state.pendingRival = button.dataset.rival;
    renderRivalPickers();
  });
  els.prevBtn.addEventListener('click', () => stepReview(-1));
  els.nextBtn.addEventListener('click', () => stepReview(1));
  els.entryToggle.addEventListener('click', () => {
    const open = document.body.classList.toggle('entry-open');
    els.entryToggle.setAttribute('aria-expanded', String(open));
    if (open) els.moveInput.focus();
  });
  els.newGameBtn.addEventListener('click', newGame);
  els.undoBtn.addEventListener('click', undoMove);
  els.returnLiveBtn.addEventListener('click', returnToLive);
  els.aggressiveToggle.addEventListener('change', onToggleAggressive);
  els.sidePicker.addEventListener('click', (event) => {
    const button = event.target.closest?.('[data-side]');
    if (!button) return;
    setPlayerColor(button.dataset.side);
  });
  els.sideDialog.addEventListener('click', (event) => {
    const choice = event.target.closest?.('[data-choice]');
    if (!choice) return;
    chooseSideFromDialog(choice.dataset.choice);
  });
  els.sideDialogCancel.addEventListener('click', closeSideDialog);
  els.sideDialog.addEventListener('cancel', (event) => {
    if (state.sideDialogMode === 'initial') event.preventDefault();
  });
  els.sideDialog.addEventListener('close', () => {
    if (!els.sideDialog.open) state.sideDialogMode = null;
  });
  els.moveEntry.addEventListener('submit', submitMoveEntry);
  els.moveInput.addEventListener('input', () => {
    if (els.moveFeedback.classList.contains('is-error') || els.moveFeedback.classList.contains('is-success')) {
      resetMoveFeedback();
    }
  });

  els.suggestBtn.addEventListener('click', () => {
    const hasSuggestion = showsSuggestion(getView());
    requestSuggestion(hasSuggestion);
  });
  els.mobileSuggestionPlay.addEventListener('click', playSuggestion);
  els.mobileSuggestionOther.addEventListener('click', () => requestSuggestion(showsSuggestion(getView())));
  els.mobileSuggestionDetailToggle.addEventListener('click', () => {
    if (!showsSuggestion(getView())) return;
    state.mobileDetailOpen = !state.mobileDetailOpen;
    renderMobileSuggestion(getView());
    els.mobileSuggestionDetailToggle.focus({ preventScroll: true });
  });
  if ('ResizeObserver' in window) {
    mobileSuggestionObserver = new ResizeObserver(syncMobileSuggestionSpace);
    mobileSuggestionObserver.observe(els.mobileSuggestion);
  }
  window.addEventListener('resize', syncMobileSuggestionSpace);

  els.suggestionContent.addEventListener('click', (event) => {
    const button = event.target.closest?.('[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    if (action === 'play-suggestion') playSuggestion();
    else if (action === 'new-game') newGame();
    else if (action === 'return-live') returnToLive();
  });

  els.moveList.addEventListener('click', (event) => {
    const button = event.target.closest?.('[data-ply]');
    if (!button) return;
    setReview(Number(button.dataset.ply));
  });

  els.promotionOptions.addEventListener('click', (event) => {
    const button = event.target.closest?.('[data-promotion]');
    if (!button) return;
    choosePromotion(button.dataset.promotion);
  });
  els.promotionCancel.addEventListener('click', cancelPromotion);

  els.board.addEventListener('click', (event) => {
    const squareEl = event.target.closest?.('.square');
    if (!squareEl) return;
    handleSquareClick(squareEl.dataset.square);
  });

  els.board.addEventListener('dragstart', handleDragStart);
  els.board.addEventListener('dragover', handleDragOver);
  els.board.addEventListener('drop', handleDrop);
  els.board.addEventListener('dragend', handleDragEnd);
  els.board.addEventListener('dragleave', (event) => {
    if (event.relatedTarget && els.board.contains(event.relatedTarget)) return;
    clearDragOver();
  });

  document.addEventListener('keydown', (event) => {
    if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') &&
      !event.target.closest?.('input, dialog') && !state.promotion) {
      event.preventDefault();
      stepReview(event.key === 'ArrowLeft' ? -1 : 1);
      return;
    }
    if (event.key !== 'Escape') return;
    if (state.promotion) {
      cancelPromotion();
    } else if (state.selected) {
      clearSelection();
      renderBoard(getView());
    }
  });
}


/* -------------------------------------------------------------------------- */
/* Gancho de pruebas (solo se activa si la página lo pide antes de cargar)    */
/* -------------------------------------------------------------------------- */

function installTestHook() {
  if (!window.__ATAQUE_TEST_HOOK__) return;
  window.__ataque = {
    getFen: () => state.game.fen(),
    getHistory: () => state.history.map(({ san, uci }) => ({ san, uci })),
    getRival: () => state.rival,
    getPlayerColor: () => state.playerColor,
    getSuggestion: () => (state.suggestion ? { ...state.suggestion } : null),
    setPosition(fen) {
      const game = new Chess(fen);
      state.rivalReq = null;
      state.suggestReq = null;
      state.suggestion = null;
      state.triedIdeas = [];
      state.promotion = null;
      clearSelection();
      state.game = game;
      state.startFen = game.fen();
      state.history = [];
      state.reviewIndex = null;
      state.historyRenderedCount = -1;
      clearSavedGame();
      els.promotionOverlay.hidden = true;
      renderAll();
    },
  };
}

function registerOfflineCache() {
  if (location.protocol === 'file:') return;
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  const register = () => {
    navigator.serviceWorker.register('./sw.js').catch((error) => {
      console.warn('No se pudo activar el modo sin conexión.', error);
    });
  };
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}

/* -------------------------------------------------------------------------- */
/* Inicio                                                                     */
/* -------------------------------------------------------------------------- */

installTestHook();
registerOfflineCache();
setupWorker();
buildBoard();
wireEvents();
const restoredGame = restoreSavedGame();
renderAll();
if (restoredGame) {
  announce('Partida recuperada.');
  maybeAutoSuggest();
} else {
  state.needsSide = true;
  openSideDialog('initial');
}
