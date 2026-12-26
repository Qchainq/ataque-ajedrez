/**
 * Motor táctico local para "Ataque".
 *
 * La búsqueda usa la librería chessops (reglas y generación de jugadas) y una
 * evaluación propia. No es un motor de nivel Stockfish: es un entrenador
 * rápido, legible y con personalidad. El "modo agresivo" añade a la evaluación
 * la presión sobre el rey contrario (proximidad de las piezas e iniciativa).
 */
import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { makeUci, opposite, squareFile, squareRank } from 'chessops/util';
import { makeSan } from 'chessops/san';

export const MATE = 100_000;

const VALUE = { pawn: 100, knight: 320, bishop: 330, rook: 500, queen: 900, king: 0 };
const PROMOTIONS = ['queen', 'rook', 'bishop', 'knight'];
const VALUE_BY_COLOR = { white: 1, black: -1 };

// Tablas desde la perspectiva de las blancas. El índice 0 es a8 y el 63 es h1.
const PST = {
  pawn: [
    0, 0, 0, 0, 0, 0, 0, 0,
    50, 50, 50, 50, 50, 50, 50, 50,
    10, 10, 20, 30, 30, 20, 10, 10,
    5, 5, 10, 25, 25, 10, 5, 5,
    0, 0, 0, 20, 20, 0, 0, 0,
    5, -5, -10, 0, 0, -10, -5, 5,
    5, 10, 10, -20, -20, 10, 10, 5,
    0, 0, 0, 0, 0, 0, 0, 0,
  ],
  knight: [
    -50, -40, -30, -30, -30, -30, -40, -50,
    -40, -20, 0, 0, 0, 0, -20, -40,
    -30, 0, 10, 15, 15, 10, 0, -30,
    -30, 5, 15, 20, 20, 15, 5, -30,
    -30, 0, 15, 20, 20, 15, 0, -30,
    -30, 5, 10, 15, 15, 10, 5, -30,
    -40, -20, 0, 5, 5, 0, -20, -40,
    -50, -40, -30, -30, -30, -30, -40, -50,
  ],
  bishop: [
    -20, -10, -10, -10, -10, -10, -10, -20,
    -10, 0, 0, 0, 0, 0, 0, -10,
    -10, 0, 5, 10, 10, 5, 0, -10,
    -10, 5, 5, 10, 10, 5, 5, -10,
    -10, 0, 10, 10, 10, 10, 0, -10,
    -10, 10, 10, 10, 10, 10, 10, -10,
    -10, 5, 0, 0, 0, 0, 5, -10,
    -20, -10, -10, -10, -10, -10, -10, -20,
  ],
  rook: [
    0, 0, 0, 0, 0, 0, 0, 0,
    5, 10, 10, 10, 10, 10, 10, 5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    0, 0, 0, 5, 5, 0, 0, 0,
  ],
  queen: [
    -20, -10, -10, -5, -5, -10, -10, -20,
    -10, 0, 0, 0, 0, 0, 0, -10,
    -10, 0, 5, 5, 5, 5, 0, -10,
    -5, 0, 5, 5, 5, 5, 0, -5,
    0, 0, 5, 5, 5, 5, 0, -5,
    -10, 5, 5, 5, 5, 5, 0, -10,
    -10, 0, 5, 0, 0, 0, 0, -10,
    -20, -10, -10, -5, -5, -10, -10, -20,
  ],
  king: [
    -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -20, -30, -30, -40, -40, -30, -30, -20,
    -10, -20, -20, -20, -20, -20, -20, -10,
    20, 20, 0, 0, 0, 0, 20, 20,
    20, 30, 10, 0, 0, 10, 30, 20,
  ],
};

const TROPISM = {
  queen: { reach: 6, weight: 12 },
  rook: { reach: 5, weight: 9 },
  bishop: { reach: 5, weight: 8 },
  knight: { reach: 4, weight: 8 },
};

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

class SearchTimeout extends Error {}

export function positionFromFen(fen) {
  const setup = parseFen(fen);
  if (setup.isErr) throw new Error('FEN inválida');
  const position = Chess.fromSetup(setup.unwrap());
  if (position.isErr) throw new Error('Posición inválida');
  return position.unwrap();
}

/** Devuelve todas las jugadas legales, incluidas las cuatro promociones. */
export function legalMoves(pos) {
  const ctx = pos.ctx();
  const moves = [];
  for (const [from, dests] of pos.allDests(ctx)) {
    const role = pos.board.getRole(from);
    const own = pos.board[pos.turn];
    for (const dest of dests) {
      // chessops expresa el enroque como «rey a su torre». Aquí se usa la
      // casilla real del rey (g1, c1…), que es la que entiende la interfaz.
      const castles = role === 'king' && own.has(dest);
      const to = castles ? from - squareFile(from) + (dest > from ? 6 : 2) : dest;
      const promotes = role === 'pawn' && (squareRank(to) === 0 || squareRank(to) === 7);
      if (promotes) {
        for (const promotion of PROMOTIONS) moves.push({ from, to, promotion });
      } else {
        moves.push({ from, to });
      }
    }
  }
  return moves;
}

function capturedRole(pos, move) {
  const target = pos.board.get(move.to);
  if (target) return target.role;
  if (pos.epSquare === move.to && pos.board.getRole(move.from) === 'pawn') return 'pawn';
  return undefined;
}

function isCastle(pos, move) {
  const piece = pos.board.get(move.from);
  return !!piece && piece.role === 'king' && Math.abs(move.to - move.from) === 2;
}

function pstIndex(square, color) {
  const row = color === 'white' ? 7 - squareRank(square) : squareRank(square);
  return row * 8 + squareFile(square);
}

function positionalGain(pos, move) {
  const piece = pos.board.get(move.from);
  if (!piece) return 0;
  const table = PST[piece.role];
  return table[pstIndex(move.to, piece.color)] - table[pstIndex(move.from, piece.color)];
}

function moveOrderScore(pos, move, aggressive) {
  const piece = pos.board.get(move.from);
  let score = 0;
  const captured = capturedRole(pos, move);
  if (captured) score += 1000 + VALUE[captured] * 10 - (VALUE[piece?.role] || 0);
  if (move.promotion) score += 800 + VALUE[move.promotion];
  if (isCastle(pos, move)) score += 70;

  // Las jugadas que mejoran de verdad la posición se miran primero. Esto es
  // clave en la raíz: en posiciones casi simétricas decide entre jugadas
  // igualadas en evaluación.
  if (piece) score += positionalGain(pos, move) * 2;

  if (aggressive && piece && piece.role !== 'king') {
    const enemyKing = pos.board.kingOf(opposite(piece.color));
    if (enemyKing !== undefined) {
      const distance = Math.max(
        Math.abs(squareFile(move.to) - squareFile(enemyKing)),
        Math.abs(squareRank(move.to) - squareRank(enemyKing)),
      );
      const reach = { queen: 6, rook: 5, bishop: 5, knight: 4, pawn: 4 }[piece.role] || 0;
      const weight = { queen: 12, rook: 9, bishop: 8, knight: 8, pawn: 5 }[piece.role] || 0;
      score += Math.max(0, reach - distance) * weight;
    }
    // Un peón que ocupa el centro es una invitación a la iniciativa.
    const toFile = squareFile(move.to);
    const toRank = squareRank(move.to);
    if (piece.role === 'pawn' && (toFile === 3 || toFile === 4) && (toRank === 3 || toRank === 4)) {
      score += toFile === 4 ? 72 : 66;
    }
  }
  return score;
}

function orderedMoves(pos, aggressive) {
  const moves = legalMoves(pos);
  for (const move of moves) move._order = moveOrderScore(pos, move, aggressive);
  moves.sort((a, b) => b._order - a._order);
  return moves;
}

function createContext({ aggressive, timeMs }) {
  return { aggressive, deadline: now() + timeMs, nodes: 0 };
}

function tick(ctx) {
  ctx.nodes++;
  if ((ctx.nodes & 127) === 0 && now() > ctx.deadline) throw new SearchTimeout();
}

/**
 * Evaluación desde el punto de vista del bando que mueve, en centipeones.
 */
export function evaluate(pos, aggressive = false) {
  let white = 0;
  let whiteBishops = 0;
  let blackBishops = 0;
  const pawnFiles = { white: new Array(8).fill(0), black: new Array(8).fill(0) };
  const pawnRanks = { white: [], black: [] };
  const rooks = [];
  const pressure = { white: 0, black: 0 };
  const pieces = [];
  const kings = {};

  for (const [square, piece] of pos.board) {
    const { role, color } = piece;
    const file = squareFile(square);
    const rank = squareRank(square);
    const sign = VALUE_BY_COLOR[color];

    // Para las blancas, la fila 0 de la tabla es la fila 8. Para las negras se
    // refleja verticalmente.
    const pstRow = color === 'white' ? 7 - rank : rank;
    const pstIndex = pstRow * 8 + file;
    white += sign * (VALUE[role] + PST[role][pstIndex]);

    pieces.push({ role, color, file, rank });

    if (role === 'bishop') color === 'white' ? whiteBishops++ : blackBishops++;
    if (role === 'pawn') {
      pawnFiles[color][file]++;
      pawnRanks[color].push({ file, rank });
    }
    if (role === 'rook') rooks.push({ color, file });
    if (role === 'king') kings[color] = { file, rank };
  }

  if (whiteBishops >= 2) white += 28;
  if (blackBishops >= 2) white -= 28;

  // Desarrollo: las piezas menores en su casilla inicial no participan.
  // Penalizamos también las salidas prematuras de dama para evitar jugadas
  // excéntricas cuando todavía no hay ataque real.
  const undeveloped = { white: 0, black: 0 };
  for (const square of [1, 2, 5, 6]) {
    const piece = pos.board.get(square);
    if (piece && piece.color === 'white' && (piece.role === 'knight' || piece.role === 'bishop')) {
      undeveloped.white++;
    }
  }
  for (const square of [57, 58, 61, 62]) {
    const piece = pos.board.get(square);
    if (piece && piece.color === 'black' && (piece.role === 'knight' || piece.role === 'bishop')) {
      undeveloped.black++;
    }
  }
  for (const color of ['white', 'black']) {
    const sign = VALUE_BY_COLOR[color];
    white -= sign * 11 * undeveloped[color];
    const queen = pos.board.queen.intersect(pos.board[color]).first();
    const home = color === 'white' ? 3 : 59;
    if (queen !== undefined && queen !== home && undeveloped[color] >= 2) {
      white -= sign * (aggressive ? 18 : 24);
    }
  }

  // Los derechos de enroque y un rey ya enrocado valen algo, sobre todo cuando
  // la partida aún no ha entrado en el final.
  if (pos.castles.castlingRights.has(7) || pos.castles.castlingRights.has(0)) {
    white += pos.castles.castlingRights.has(7) ? 8 : 0;
    white += pos.castles.castlingRights.has(0) ? 8 : 0;
  }
  if (pos.castles.castlingRights.has(63) || pos.castles.castlingRights.has(56)) {
    white -= pos.castles.castlingRights.has(63) ? 8 : 0;
    white -= pos.castles.castlingRights.has(56) ? 8 : 0;
  }
  {
    const whiteKing = kings.white;
    const blackKing = kings.black;
    if (whiteKing && (whiteKing.file === 6 || whiteKing.file === 2) && whiteKing.rank === 0) white += 14;
    if (blackKing && (blackKing.file === 6 || blackKing.file === 2) && blackKing.rank === 7) white -= 14;
  }

  for (const color of ['white', 'black']) {
    const sign = VALUE_BY_COLOR[color];
    for (let file = 0; file < 8; file++) {
      if (pawnFiles[color][file] > 1) {
        white -= sign * 14 * (pawnFiles[color][file] - 1);
      }
      const adjacent = (pawnFiles[color][file - 1] || 0) + (pawnFiles[color][file + 1] || 0);
      if (pawnFiles[color][file] && !adjacent) white -= sign * 12;
    }
  }

  for (const rook of rooks) {
    const sign = VALUE_BY_COLOR[rook.color];
    const own = pawnFiles[rook.color][rook.file];
    const enemy = pawnFiles[opposite(rook.color)][rook.file];
    if (!own && !enemy) white += sign * 18;
    else if (!own) white += sign * 9;
  }

  for (const color of ['white', 'black']) {
    const king = kings[color];
    if (!king) continue;
    const sign = VALUE_BY_COLOR[color];
    const pawnRank = king.rank + (color === 'white' ? 1 : -1);
    let shield = 0;
    for (let df = -1; df <= 1; df++) {
      const file = king.file + df;
      if (file < 0 || file > 7) continue;
      if (pawnRanks[color].some((p) => p.file === file && p.rank === pawnRank)) shield += 8;
    }
    white += sign * shield;
  }

  if (aggressive) {
    for (const piece of pieces) {
      // Un peón de rey en el centro abre líneas y suele ser el mejor prólogo
      // para una partida de ataque. Es una preferencia de estilo, no una regla.
      if (piece.role === 'pawn' && piece.file === 4) {
        if (piece.color === 'white' && piece.rank === 3) white += 14;
        if (piece.color === 'black' && piece.rank === 4) white -= 14;
      }

      const tropism = TROPISM[piece.role];
      if (!tropism) continue;
      const enemyKing = kings[opposite(piece.color)];
      if (!enemyKing) continue;
      const distance = Math.max(
        Math.abs(piece.file - enemyKing.file),
        Math.abs(piece.rank - enemyKing.rank),
      );
      // En la apertura, con muchas piezas menores sin desarrollar, la dama
      // todavía no tiene un ataque real: descontamos buena parte de su presión.
      const developmentFactor = undeveloped[piece.color] >= 3 ? 0.45 : undeveloped[piece.color] === 2 ? 0.7 : 1;
      pressure[piece.color] += Math.max(0, tropism.reach - distance) * tropism.weight * developmentFactor;
    }
    white += pressure.white - pressure.black;

    // Estar en jaque obliga a responder: es una señal de iniciativa rival.
    if (pos.isCheck()) white += pos.turn === 'white' ? -34 : 34;
  }

  return pos.turn === 'white' ? white : -white;
}

function quiescence(pos, alpha, beta, ply, ctx) {
  tick(ctx);

  const inCheck = pos.isCheck();
  if (inCheck) {
    if (ply >= 28) return evaluate(pos, ctx.aggressive);
  } else {
    const standPat = evaluate(pos, ctx.aggressive);
    if (standPat >= beta) return standPat;
    if (standPat > alpha) alpha = standPat;
    if (ply >= 28) return alpha;
  }

  const all = orderedMoves(pos, ctx.aggressive);
  if (all.length === 0) return inCheck ? -MATE + ply : 0; // mate o tablas

  let moves = all;
  if (!inCheck) {
    moves = all.filter((move) => capturedRole(pos, move) || move.promotion);
    if (moves.length === 0) return alpha;
  }

  let best = -Infinity;
  for (const move of moves) {
    const child = pos.clone();
    child.play(move);
    const score = -quiescence(child, -beta, -alpha, ply + 1, ctx);
    if (score > best) best = score;
    if (score > alpha) alpha = score;
    if (alpha >= beta) break;
  }
  return best;
}

function negamax(pos, depth, alpha, beta, ply, ctx) {
  tick(ctx);
  if (depth <= 0) return quiescence(pos, alpha, beta, ply, ctx);

  const moves = orderedMoves(pos, ctx.aggressive);
  if (moves.length === 0) return pos.isCheck() ? -MATE + ply : 0;
  const inCheck = pos.isCheck();

  let best = -Infinity;
  for (let i = 0; i < moves.length; i++) {
    const move = moves[i];
    const child = pos.clone();
    child.play(move);

    let score;
    if (i === 0) {
      score = -negamax(child, depth - 1, -beta, -alpha, ply + 1, ctx);
    } else {
      const loud = inCheck || capturedRole(pos, move) || move.promotion || isCastle(pos, move);
      // Reducción de jugadas tardías y tranquilas: se comprueban antes a poca
      // profundidad y, si prometen, se vuelven a buscar con toda la ventana.
      const reduction = depth >= 3 && i >= 4 && !loud ? 1 : 0;
      score = -negamax(child, depth - 1 - reduction, -alpha - 1, -alpha, ply + 1, ctx);
      if (score > alpha && reduction > 0) {
        score = -negamax(child, depth - 1, -alpha - 1, -alpha, ply + 1, ctx);
      }
      if (score > alpha && score < beta) {
        score = -negamax(child, depth - 1, -beta, -alpha, ply + 1, ctx);
      }
    }

    if (score > best) best = score;
    if (score > alpha) alpha = score;
    if (alpha >= beta) break;
  }
  return best;
}

/**
 * Busca una jugada para la posición dada.
 *
 * @param {string} fen
 * @param {{aggressive?: boolean, timeMs?: number, maxDepth?: number, exclude?: string[]}} options
 */
export function findBestMove(fen, options = {}) {
  const { aggressive = true, maxDepth = 5, exclude = [] } = options;
  const timeMs = options.timeMs ?? 1500;

  const pos = positionFromFen(fen);
  if (pos.isEnd()) {
    return {
      move: null, san: null, uci: null, from: null, to: null, promotion: null,
      score: null, depth: 0, nodes: 0, gameOver: true, aggressive: !!aggressive, mateIn: null,
    };
  }

  const excluded = new Set(exclude);
  const initial = orderedMoves(pos, aggressive).filter((move) => !excluded.has(makeUci(move)));
  if (initial.length === 0) {
    return {
      move: null, san: null, uci: null, from: null, to: null, promotion: null,
      score: null, depth: 0, nodes: 0, gameOver: false, allExcluded: true, aggressive: !!aggressive, mateIn: null,
    };
  }

  const ctx = createContext({ aggressive, timeMs });
  let root = initial;
  let best = initial[0];
  let bestScore = -Infinity;
  let completedDepth = 0;

  try {
    for (let depth = 1; depth <= maxDepth; depth++) {
      let alpha = -Infinity;
      const iteration = [];
      for (let i = 0; i < root.length; i++) {
        const move = root[i];
        if (now() > ctx.deadline) throw new SearchTimeout();
        const child = pos.clone();
        child.play(move);
        let score;
        if (i === 0) {
          score = -negamax(child, depth - 1, -Infinity, Infinity, 1, ctx);
        } else {
          score = -negamax(child, depth - 1, -alpha - 1, -alpha, 1, ctx);
          if (score > alpha) {
            score = -negamax(child, depth - 1, -Infinity, -alpha, 1, ctx);
          }
        }
        iteration.push({ move, score });
        if (score > alpha) alpha = score;
      }
      iteration.sort((a, b) => b.score - a.score);
      root = iteration.map((entry) => entry.move);
      best = root[0];
      bestScore = iteration[0].score;
      completedDepth = depth;
      if (bestScore >= MATE - 100) break;
    }
  } catch (error) {
    if (!(error instanceof SearchTimeout)) throw error;
    // Usamos el resultado de la última profundidad completada.
  }

  const uci = makeUci(best);
  let san = `${uci}`;
  try {
    san = makeSan(pos, best);
  } catch {
    // El UCI sigue siendo utilizable por la interfaz.
  }

  const matePlies = bestScore >= MATE - 1000 ? Math.round(MATE - bestScore) : null;
  const mateIn = matePlies && matePlies > 0 ? Math.ceil(matePlies / 2) : null;
  const matedPlies = bestScore <= -(MATE - 1000) ? Math.round(MATE + bestScore) : null;
  const matedIn = matedPlies && matedPlies > 0 ? Math.ceil(matedPlies / 2) : null;

  return {
    move: best,
    san,
    uci,
    from: best.from,
    to: best.to,
    promotion: best.promotion || null,
    score: bestScore,
    depth: completedDepth,
    nodes: ctx.nodes,
    gameOver: false,
    aggressive: !!aggressive,
    mateIn,
    matedIn,
  };
}

export { makeUci, opposite, squareFile, squareRank };
