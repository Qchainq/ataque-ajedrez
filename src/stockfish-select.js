/**
 * Utilidades para leer la salida UCI de Stockfish y escoger una jugada con
 * estilo. Stockfish decide la calidad; el modo agresivo sólo reordena, dentro
 * de un margen pequeño de centipeones, las candidatas que ya son buenas.
 */
import { Chess } from 'chess.js';
import { evaluate, positionFromFen } from './engine.js';

const MATE_RANK = 1_000_000;

/** Extrae la información útil de una línea "info ..." de UCI. */
export function parseInfoLine(line) {
  if (typeof line !== 'string' || !line.startsWith('info ')) return null;
  if (/\b(?:lowerbound|upperbound)\b/.test(line)) return null;

  const multipv = /\bmultipv (\d+)\b/.exec(line);
  const score = /\bscore (cp|mate) (-?\d+)\b/.exec(line);
  const pvMatch = /\bpv (.+)$/.exec(line);
  if (!score || !pvMatch) return null;

  const depth = /\bdepth (\d+)\b/.exec(line);
  const nodes = /\bnodes (\d+)\b/.exec(line);
  const pv = pvMatch[1].trim().split(/\s+/).filter(Boolean);
  if (pv.length === 0) return null;

  return {
    // Con MultiPV=1 Stockfish omite "multipv 1"; sigue siendo la línea principal.
    multipv: multipv ? Number(multipv[1]) : 1,
    depth: depth ? Number(depth[1]) : null,
    nodes: nodes ? Number(nodes[1]) : null,
    scoreType: score[1],
    scoreValue: Number(score[2]),
    uci: pv[0],
    pv,
  };
}

/** Convierte una línea UCI en el candidato que usamos para elegir. */
export function candidateFromInfo(info) {
  if (!info) return null;
  const isMate = info.scoreType === 'mate';
  return {
    uci: info.uci,
    cp: isMate ? null : info.scoreValue,
    mateIn: isMate ? info.scoreValue : null,
    depth: info.depth,
    nodes: info.nodes,
    pv: info.pv,
    multipv: info.multipv,
  };
}

/**
 * Puntuación de fuerza según Stockfish. Los mates positivos van por delante
 * de todo; los mates negativos (nos matan) son peores que cualquier cp.
 */
export function stockfishRank(candidate) {
  if (candidate.mateIn !== null && candidate.mateIn !== undefined) {
    return candidate.mateIn > 0
      ? MATE_RANK - candidate.mateIn
      : -MATE_RANK - candidate.mateIn;
  }
  return candidate.cp ?? -Infinity;
}

function parseUciSquarePair(uci) {
  const match = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/.exec(uci);
  if (!match) return null;
  const move = { from: match[1], to: match[2] };
  if (match[3]) move.promotion = match[3];
  return move;
}

function fenAfterUci(fen, uci) {
  const move = parseUciSquarePair(uci);
  if (!move) return null;
  try {
    const game = new Chess(fen);
    game.move(move);
    return game.fen();
  } catch {
    return null;
  }
}

/**
 * Diferencia entre la evaluación agresiva y la equilibrada de la posición
 * resultante. Mide ataque al rey, jaques e iniciativa sin incluir material.
 */
export function aggressionDelta(fen, uci) {
  const afterFen = fenAfterUci(fen, uci);
  if (!afterFen) return -Infinity;
  try {
    const position = positionFromFen(afterFen);
    return -(evaluate(position, true) - evaluate(position, false));
  } catch {
    return -Infinity;
  }
}

/**
 * Elige una candidata de Stockfish.
 *
 * - Si alguna es mate forzado, escoge el mate más corto.
 * - En modo equilibrado, la mejor de Stockfish.
 * - En modo agresivo, entre las que están a menos de `margin` centipeones de
 *   la mejor, prefiere la que más presión ejerce sobre el rey rival.
 *
 * @param {Array} candidates
 * @param {{fen: string, aggressive?: boolean, exclude?: string[], margin?: number}} options
 */
export function chooseStockfishCandidate(candidates, {
  fen,
  aggressive = true,
  exclude = [],
  margin = 40,
}) {
  const excluded = new Set(exclude);
  const allowed = candidates
    .filter((candidate) => candidate && candidate.uci && !excluded.has(candidate.uci))
    .sort((a, b) => stockfishRank(b) - stockfishRank(a));
  if (allowed.length === 0) return null;

  const forcedMates = allowed.filter((candidate) => (
    candidate.mateIn !== null && candidate.mateIn !== undefined && candidate.mateIn > 0
  ));
  if (forcedMates.length > 0) {
    return [...forcedMates].sort((a, b) => {
      const byLength = a.mateIn - b.mateIn;
      if (byLength !== 0) return byLength;
      if (!aggressive) return stockfishRank(b) - stockfishRank(a);
      return aggressionDelta(fen, b.uci) - aggressionDelta(fen, a.uci);
    })[0];
  }

  if (!aggressive) {
    // Para máxima precisión usamos literalmente el bestmove de Stockfish.
    return allowed.find((candidate) => candidate.isBest) || allowed[0];
  }

  const bestCp = allowed[0].cp;
  if (bestCp === null) return allowed[0];

  const window = allowed.filter((candidate) => (
    candidate.cp !== null && candidate.cp >= bestCp - margin
  ));
  if (window.length <= 1) return allowed[0];

  return window
    .map((candidate) => ({ candidate, style: aggressionDelta(fen, candidate.uci) }))
    .sort((a, b) => (
      b.style - a.style ||
      (b.candidate.cp ?? -Infinity) - (a.candidate.cp ?? -Infinity) ||
      a.candidate.multipv - b.candidate.multipv
    ))[0].candidate;
}
