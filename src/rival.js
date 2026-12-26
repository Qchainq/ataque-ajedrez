/**
 * El rival automático y sus niveles. Aquí se decide qué jugada hace la app
 * cuando juega contra ti; las sugerencias no pasan por este módulo.
 */
import { makeUci } from 'chessops/util';
import { findBestMove, legalMoves, positionFromFen } from './engine.js';

/** 'replica' significa que no hay rival: el usuario anota ambos bandos. */
export const RIVALS = ['replica', 'easy', 'medium', 'pro'];
export const RIVAL_NAMES = { replica: 'Réplica', easy: 'Principiante', medium: 'Medio', pro: 'Pro' };

/**
 * - depth / lines: cuánto mira Stockfish y cuántas jugadas compara. Pro no los
 *   usa: gasta todo su tiempo en la mejor.
 * - mistake: probabilidad de equivocarse a propósito, y cuánto puede costar el
 *   error en centipeones.
 * - spread: variedad entre jugadas parecidas cuando no se equivoca.
 */
export const LEVELS = {
  easy: { depth: 4, lines: 60, mistake: 0.28, cost: [120, 500], spread: 60 },
  medium: { depth: 8, lines: 10, mistake: 0.14, cost: [70, 220], spread: 18 },
  pro: null,
};

const MATE_VALUE = 3000;

function valueOf(candidate) {
  if (candidate.mateIn) {
    return candidate.mateIn > 0 ? MATE_VALUE - candidate.mateIn : -MATE_VALUE - candidate.mateIn;
  }
  return Math.max(-2000, Math.min(2000, candidate.cp ?? -2000));
}

function weightedPick(options, weight, random) {
  const weights = options.map(weight);
  let ticket = random() * weights.reduce((sum, value) => sum + value, 0);
  for (let i = 0; i < options.length; i++) {
    ticket -= weights[i];
    if (ticket <= 0) return options[i];
  }
  return options[options.length - 1];
}

/** Elige la jugada del rival entre las candidatas de Stockfish. */
export function chooseRivalMove(candidates, level, random = Math.random) {
  const settings = LEVELS[level];
  if (!settings) return candidates.find((candidate) => candidate.isBest) || candidates[0] || null;

  // Si la búsqueda deja una jugada repetida, vale su línea más profunda.
  const byMove = new Map();
  for (const candidate of candidates) {
    const known = byMove.get(candidate.uci);
    if (!known || (candidate.depth ?? 0) > (known.depth ?? 0)) byMove.set(candidate.uci, candidate);
  }
  const options = [...byMove.values()]
    .map((candidate) => ({ candidate, value: valueOf(candidate) }))
    .sort((a, b) => b.value - a.value);
  if (options.length === 0) return null;
  for (const option of options) option.loss = options[0].value - option.value;

  // El nivel medio no perdona un mate corto.
  if (level === 'medium' && options[0].candidate.mateIn > 0 && options[0].candidate.mateIn <= 2) {
    return options[0].candidate;
  }

  if (random() < settings.mistake) {
    const [least, most] = settings.cost;
    const mistakes = options.filter(({ loss }) => loss >= least && loss <= most);
    if (mistakes.length > 0) return mistakes[Math.floor(random() * mistakes.length)].candidate;
  }
  const decent = options.filter(({ loss }) => loss <= settings.spread * 3);
  return weightedPick(decent, ({ loss }) => Math.exp(-loss / settings.spread), random).candidate;
}

/** Rival con el motor propio, para navegadores donde Stockfish no arranca. */
export function fallbackRivalMove(fen, level, { timeMs = 1500, random = Math.random } = {}) {
  if (level === 'easy' && random() < LEVELS.easy.mistake) {
    const moves = legalMoves(positionFromFen(fen)).map(makeUci);
    const chosen = moves[Math.floor(random() * moves.length)];
    // Excluir todas las demás hace que el motor devuelva justo esa.
    return findBestMove(fen, { aggressive: false, timeMs: 200, maxDepth: 1, exclude: moves.filter((uci) => uci !== chosen) });
  }
  const maxDepth = { easy: 1, medium: 2, pro: 6 }[level];
  return findBestMove(fen, { aggressive: false, timeMs, maxDepth });
}
