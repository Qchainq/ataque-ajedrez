/**
 * Convierte una jugada del motor en una explicación breve para el panel.
 * Trabaja con la posición de chess.js que usa la interfaz.
 */
const FILE_NAMES = 'abcdefgh';
const PIECE_NAMES = { p: 'peón', n: 'caballo', b: 'alfil', r: 'torre', q: 'dama', k: 'rey' };
const PIECE_ARTICLES = { p: 'el peón', n: 'el caballo', b: 'el alfil', r: 'la torre', q: 'la dama', k: 'el rey' };
const DE_PIECE = { p: 'del peón', n: 'del caballo', b: 'del alfil', r: 'de la torre', q: 'de la dama', k: 'del rey' };
const PROMOTION_CHARS = { queen: 'q', rook: 'r', bishop: 'b', knight: 'n' };

/** Convierte una casilla numérica de chessops (a1 = 0) a algebraica. */
export function engineSquareToAlgebraic(square) {
  return FILE_NAMES[square & 7] + ((square >> 3) + 1);
}

export function promotionToChar(role) {
  return role ? PROMOTION_CHARS[role] || 'q' : undefined;
}

function kingInfo(chess, color) {
  for (const row of chess.board()) {
    for (const piece of row) {
      if (piece && piece.type === 'k' && piece.color === color) return piece.square;
    }
  }
  return null;
}

function toCoords(square) {
  return { file: square.charCodeAt(0) - 97, rank: Number(square[1]) - 1 };
}

function movedPieceThreatensKingZone(after, move, moverColor) {
  const enemyKing = kingInfo(after, moverColor === 'w' ? 'b' : 'w');
  if (!enemyKing) return false;
  const { file, rank } = toCoords(enemyKing);
  for (let dr = -1; dr <= 1; dr++) {
    for (let df = -1; df <= 1; df++) {
      if (df === 0 && dr === 0) continue;
      const f = file + df;
      const r = rank + dr;
      if (f < 0 || f > 7 || r < 0 || r > 7) continue;
      const target = FILE_NAMES[f] + (r + 1);
      const attackers = after.attackers(target, moverColor);
      if (attackers.includes(move.to)) return true;
    }
  }
  return false;
}

function movedPieceNearKing(after, move, moverColor) {
  const enemyKing = kingInfo(after, moverColor === 'w' ? 'b' : 'w');
  if (!enemyKing) return false;
  const a = toCoords(move.to);
  const b = toCoords(enemyKing);
  return Math.max(Math.abs(a.file - b.file), Math.abs(a.rank - b.rank)) <= 3;
}

/**
 * @param {import('chess.js').Chess} before Posición antes de la jugada.
 * @param {{from:number,to:number,promotion?:string|null}} suggestion Resultado del motor.
 * @param {{aggressive?: boolean}} options
 * @returns {{tag:string,text:string,legal:boolean,san?:string}}
 */
export function describeSuggestion(before, suggestion, { aggressive = true } = {}) {
  let after;
  let move;
  try {
    after = new before.constructor(before.fen());
    const input = {
      from: engineSquareToAlgebraic(suggestion.from),
      to: engineSquareToAlgebraic(suggestion.to),
    };
    if (suggestion.promotion) input.promotion = promotionToChar(suggestion.promotion);
    move = after.move(input);
  } catch {
    return { tag: 'Sugerencia', text: 'Esta jugada no es válida en la posición actual.', legal: false };
  }

  const san = move.san;
  const wasInCheck = before.inCheck();
  const givesMate = san.includes('#');
  const givesCheck = !givesMate && san.includes('+');
  const isCastle = san === 'O-O' || san === 'O-O-O';
  const isPromotion = Boolean(move.promotion);
  const mover = move.color;
  const movingPiece = PIECE_ARTICLES[move.piece] || 'la pieza';
  const capturedPiece = move.captured ? PIECE_ARTICLES[move.captured] : null;

  const canRecapture = Boolean(capturedPiece) && after.moves({ verbose: true }).some((reply) => reply.to === move.to);

  let tag = 'Sugerencia';
  let text = '';

  if (givesMate) {
    tag = 'Jaque mate';
    text = 'La partida queda decidida: no hay defensa posible.';
  } else if (isPromotion) {
    tag = 'Coronación';
    text = `Corona el peón en ${PIECE_NAMES[move.promotion]}${givesCheck ? ', con jaque' : ''}.`;
  } else if (capturedPiece) {
    if (aggressive) {
      tag = 'Captura';
      text = `Captura ${capturedPiece}${givesCheck ? ' con jaque' : ''}${canRecapture ? '. El rival puede recapturar' : ' y mantiene la iniciativa'}.`;
    } else {
      tag = 'Táctica';
      text = `Se lleva ${capturedPiece}${givesCheck ? ' con jaque' : ''}${canRecapture ? '. El rival puede recapturar' : ' y suma material'}.`;
    }
  } else if (givesCheck) {
    tag = 'Jaque';
    text = aggressive
      ? 'Obliga al rival a responder y no le deja respirar.'
      : 'Obliga al rival a responder y gana tiempo.';
  } else if (isCastle) {
    tag = aggressive ? 'Preparación' : 'Seguridad';
    text = aggressive
      ? 'Pone el rey a salvo y prepara la siguiente acometida.'
      : 'Pone el rey a resguardo y conecta las torres.';
  } else if (wasInCheck) {
    tag = 'Defensa';
    text = aggressive
      ? 'Sale del jaque sin regalar la iniciativa y busca contraatacar.'
      : 'Sale del jaque y recupera la coordinación.';
  } else if (aggressive) {
    const threatensZone = movedPieceThreatensKingZone(after, move, mover);
    const nearKing = movedPieceNearKing(after, move, mover);
    const toFile = move.to[0];
    const toRank = Number(move.to[1]);
    const centralPawn = move.piece === 'p' &&
      (toFile === 'd' || toFile === 'e') &&
      ((mover === 'w' && toRank === 4) || (mover === 'b' && toRank === 5));
    if (centralPawn) {
      tag = 'Centro';
      text = 'Avanza el peón al centro, abre líneas y gana espacio para atacar.';
    } else if (threatensZone) {
      tag = 'Iniciativa';
      text = `Apunta al entorno del rey rival con ${movingPiece} y le obliga a defenderse.`;
    } else if (nearKing) {
      tag = 'Presión';
      text = `Acerca ${movingPiece} a la zona del rey contrario y aumenta la presión.`;
    } else if (move.piece === 'p') {
      tag = 'Espacio';
      text = 'Avanza el peón y gana espacio para las piezas.';
    } else {
      tag = 'Desarrollo';
      text = `Saca ${movingPiece} y prepara la próxima acometida.`;
    }
  } else {
    const toFile = move.to[0];
    const toRank = Number(move.to[1]);
    const centralPawn = move.piece === 'p' &&
      (toFile === 'd' || toFile === 'e') &&
      ((mover === 'w' && toRank === 4) || (mover === 'b' && toRank === 5));
    tag = centralPawn ? 'Centro' : 'Posición';
    text = centralPawn
      ? 'Ocupa el centro con el peón y gana espacio.'
      : `Mejora la posición ${DE_PIECE[move.piece]}.`;
  }

  return { tag, text, legal: true, san };
}
