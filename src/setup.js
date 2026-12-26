/**
 * Posición de partida elegida por el usuario (leída de una imagen o corregida
 * a mano). `cells` son 64 casillas tal como se ven, de arriba a la izquierda a
 * abajo a la derecha, con códigos como 'wK' o null.
 */
import { Chess } from 'chess.js';
import { positionFromFen } from './engine.js';

const SIDE = { w: 'blancas', b: 'negras' };
const CASTLING = [
  { flag: 'K', king: 60, rook: 63, color: 'w' },
  { flag: 'Q', king: 60, rook: 56, color: 'w' },
  { flag: 'k', king: 4, rook: 7, color: 'b' },
  { flag: 'q', king: 4, rook: 0, color: 'b' },
];

/** Casillas en orden a8…h1, sea cual sea el bando que está abajo. */
export function orientCells(cells, bottom) {
  return bottom === 'w' ? cells : [...cells].reverse();
}

/** Enroques que permite la colocación de rey y torres. */
export function possibleCastling(cells, bottom) {
  const board = orientCells(cells, bottom);
  return CASTLING
    .filter(({ king, rook, color }) => board[king] === `${color}K` && board[rook] === `${color}R`)
    .map(({ flag }) => flag);
}

/** Quién está abajo: sus piezas ocupan, de media, filas más bajas. */
export function guessBottom(cells) {
  const mean = (color) => {
    const rows = cells.flatMap((code, i) => (code?.[0] === color ? [i >> 3] : []));
    return rows.length ? rows.reduce((a, b) => a + b, 0) / rows.length : 3.5;
  };
  return mean('w') >= mean('b') ? 'w' : 'b';
}

export function buildFen({ cells, bottom, turn, castling = [] }) {
  const board = orientCells(cells, bottom);
  const rows = [];
  for (let row = 0; row < 8; row++) {
    rows.push(board.slice(row * 8, row * 8 + 8)
      .map((code) => (code ? (code[0] === 'w' ? code[1] : code[1].toLowerCase()) : '1'))
      .join('')
      .replace(/1+/g, (empty) => String(empty.length)));
  }
  const allowed = possibleCastling(cells, bottom).filter((flag) => castling.includes(flag));
  return `${rows.join('/')} ${turn} ${allowed.join('') || '-'} - 0 1`;
}

/** Bando en jaque, si hay exactamente uno. */
export function sideInCheck(cells, bottom) {
  const inCheck = ['w', 'b'].filter((turn) => {
    try {
      return new Chess(buildFen({ cells, bottom, turn })).inCheck();
    } catch {
      return false;
    }
  });
  return inCheck.length === 1 ? inCheck[0] : null;
}

/** Devuelve { fen } si se puede jugar desde ahí, o { error } con el motivo. */
export function checkSetup(setup) {
  const board = orientCells(setup.cells, setup.bottom);
  const count = (code) => board.filter((cell) => cell === code).length;
  for (const color of ['w', 'b']) {
    const kings = count(`${color}K`);
    if (kings === 0) return { error: `Falta el rey de las ${SIDE[color]}.` };
    if (kings > 1) return { error: `Hay más de un rey de las ${SIDE[color]}.` };
    if (count(`${color}P`) > 8) return { error: `Hay más de ocho peones de las ${SIDE[color]}.` };
    if (board.filter((cell) => cell?.[0] === color).length > 16) {
      return { error: `Hay más de dieciséis piezas de las ${SIDE[color]}.` };
    }
  }
  if ([...board.slice(0, 8), ...board.slice(56)].some((cell) => cell?.[1] === 'P')) {
    return { error: 'No puede haber peones en la primera ni en la última fila.' };
  }
  const [white, black] = [board.indexOf('wK'), board.indexOf('bK')];
  if (Math.max(Math.abs((white >> 3) - (black >> 3)), Math.abs((white & 7) - (black & 7))) <= 1) {
    return { error: 'Los dos reyes no pueden estar juntos.' };
  }

  const fen = buildFen(setup);
  const waiting = setup.turn === 'w' ? 'b' : 'w';
  try {
    if (new Chess(buildFen({ ...setup, turn: waiting })).inCheck()) {
      return { error: `Las ${SIDE[waiting]} están en jaque: tiene que tocarles a ellas.` };
    }
    positionFromFen(fen);
    const game = new Chess(fen);
    if (game.isGameOver()) return { error: 'En esa posición la partida ya ha terminado.' };
    return { fen: game.fen() };
  } catch {
    return { error: 'Esa posición no es posible. Revisa las piezas.' };
  }
}
