import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { findBestMove, evaluate, legalMoves, positionFromFen } from '../src/engine.js';
import { describeSuggestion, engineSquareToAlgebraic, promotionToChar } from '../src/coach.js';

const START = new Chess().fen();

function toInput(result) {
  const input = {
    from: engineSquareToAlgebraic(result.from),
    to: engineSquareToAlgebraic(result.to),
  };
  if (result.promotion) input.promotion = promotionToChar(result.promotion);
  return input;
}

function assertLegalResult(fen, result) {
  const game = new Chess(fen);
  const input = toInput(result);
  const legal = game.moves({ verbose: true }).some((move) => (
    move.from === input.from &&
    move.to === input.to &&
    (move.promotion || null) === (input.promotion || null)
  ));
  assert.equal(legal, true, `${result.san} debería ser legal en ${fen}`);
  const applied = game.move(input);
  assert.equal(applied.san, result.san);
}

test('general legal del inicio y evaluación simétrica', () => {
  const start = positionFromFen(START);
  assert.equal(legalMoves(start).length, 20);

  // Perft de profundidad 2 desde la posición inicial.
  let leaves = 0;
  const walk = (pos, depth) => {
    if (depth === 0) {
      leaves += 1;
      return;
    }
    for (const move of legalMoves(pos)) {
      const child = pos.clone();
      child.play(move);
      walk(child, depth - 1);
    }
  };
  walk(start, 2);
  assert.equal(leaves, 400);
  assert.equal(evaluate(start, false), 0);
  assert.equal(evaluate(start, true), 0);
});

test('sugiere una jugada legal para blancas y para negras', () => {
  const start = findBestMove(START, { aggressive: true, timeMs: 1000, maxDepth: 4 });
  assert.equal(start.gameOver, false);
  assertLegalResult(START, start);

  const afterE4 = new Chess();
  afterE4.move('e4');
  const reply = findBestMove(afterE4.fen(), { aggressive: true, timeMs: 1000, maxDepth: 4 });
  assert.equal(reply.gameOver, false);
  assertLegalResult(afterE4.fen(), reply);
});

test('modo agresivo y modo equilibrado proponen aperturas razonables', () => {
  const aggressive = findBestMove(START, { aggressive: true, timeMs: 3000, maxDepth: 6 });
  const balanced = findBestMove(START, { aggressive: false, timeMs: 3000, maxDepth: 6 });
  const sensible = ['e4', 'd4', 'c4', 'Nf3', 'Nc3', 'e3', 'd3'];
  assert.ok(sensible.includes(aggressive.san), aggressive.san);
  assert.ok(sensible.includes(balanced.san), balanced.san);
  assertLegalResult(START, aggressive);
  assertLegalResult(START, balanced);
});

test('encuentra mates en una y capturas evidentes', () => {
  const mateFen = '6k1/5ppp/8/8/8/8/5PPP/3Q2K1 w - - 0 1';
  const mate = findBestMove(mateFen, { aggressive: true, timeMs: 800, maxDepth: 4 });
  assert.equal(mate.san, 'Qd8#');
  assert.ok(mate.score >= 99000);
  assert.equal(mate.mateIn, 1);
  assertLegalResult(mateFen, mate);

  const queenFen = '4k3/8/8/3q4/4P3/8/8/4K3 w - - 0 1';
  const capture = findBestMove(queenFen, { aggressive: false, timeMs: 800, maxDepth: 4 });
  assert.equal(capture.san, 'exd5');
  assertLegalResult(queenFen, capture);
});

test('reconoce mates forzados en dos y tres jugadas', () => {
  const mateInTwoFen = 'rn1qkbnr/1p2p1p1/p3bp1p/3pN3/3P4/3BP3/PP3PPP/RNBQK2R w KQkq - 0 1';
  const mateInTwo = findBestMove(mateInTwoFen, { aggressive: true, timeMs: 1500, maxDepth: 6 });
  assert.equal(mateInTwo.san, 'Bg6+');
  assert.equal(mateInTwo.mateIn, 2);
  assertLegalResult(mateInTwoFen, mateInTwo);

  const mateInThreeFen = '2bq1k1r/r5pp/p2b1Pn1/1p1Q4/3P4/1B6/PP3PPP/2R1R1K1 w - - 0 1';
  const mateInThree = findBestMove(mateInThreeFen, { aggressive: true, timeMs: 1500, maxDepth: 6 });
  assert.equal(mateInThree.san, 'Qxd6+');
  assert.equal(mateInThree.mateIn, 3);
  assertLegalResult(mateInThreeFen, mateInThree);
});

test('reconoce una posición terminada y propone coronaciones', () => {
  const checkmated = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3';
  const ended = findBestMove(checkmated, { aggressive: true, timeMs: 500 });
  assert.equal(ended.gameOver, true);
  assert.equal(ended.move, null);

  const promotionFen = '8/P7/8/8/8/8/8/K6k w - - 0 1';
  const promotion = findBestMove(promotionFen, { aggressive: true, timeMs: 800, maxDepth: 4 });
  assert.equal(promotion.san, 'a8=Q+');
  assert.equal(promotion.promotion, 'queen');
  assertLegalResult(promotionFen, promotion);
});

test('respeta las ideas excluidas para pedir alternativas', () => {
  const first = findBestMove(START, { aggressive: true, timeMs: 1500, maxDepth: 5 });
  const second = findBestMove(START, {
    aggressive: true,
    timeMs: 1500,
    maxDepth: 5,
    exclude: [first.uci],
  });
  assert.notEqual(second.uci, first.uci);
  assertLegalResult(START, second);

  const everyStartMove = new Chess().moves({ verbose: true }).map((move) => move.lan);
  const noMoves = findBestMove(START, {
    aggressive: true,
    timeMs: 200,
    exclude: everyStartMove,
  });
  assert.equal(noMoves.gameOver, false);
  assert.equal(noMoves.move, null);
  assert.equal(noMoves.allExcluded, true);
});

test('las explicaciones son coherentes y no usan «de el»', () => {
  const start = new Chess();
  const suggestion = { from: 12, to: 28, promotion: null }; // e2-e4
  const explained = describeSuggestion(start, suggestion, { aggressive: true });
  assert.equal(explained.legal, true);
  assert.equal(explained.san, 'e4');
  assert.equal(explained.tag, 'Centro');
  assert.match(explained.text, /centro/);

  const balanced = findBestMove(START, { aggressive: false, timeMs: 1000, maxDepth: 4 });
  const explainedBalanced = describeSuggestion(start, balanced, { aggressive: false });
  assert.equal(explainedBalanced.legal, true);
  assert.doesNotMatch(explainedBalanced.text, /de el/);

  const afterE4E5 = new Chess();
  afterE4E5.move('e4');
  afterE4E5.move('e5');
  const attack = findBestMove(afterE4E5.fen(), { aggressive: true, timeMs: 1500, maxDepth: 5 });
  const attackText = describeSuggestion(afterE4E5, attack, { aggressive: true });
  assert.equal(attackText.legal, true);
  assert.equal(attackText.san, attack.san);
  assert.ok(attackText.tag.length > 0);
  assert.ok(attackText.text.length > 10);
});

test('rechaza FEN inválidas con un error claro', () => {
  assert.throws(() => findBestMove('esto no es un fen', { timeMs: 100 }), /FEN inválida/);
});

test('avisa del mate en contra cuando no hay defensa', () => {
  const lost = findBestMove('6k1/8/8/8/8/1r6/r7/7K w - - 0 1', { aggressive: false, timeMs: 1500, maxDepth: 4 });
  assert.equal(lost.san, 'Kg1');
  assert.equal(lost.matedIn, 1);
  assert.equal(lost.mateIn, null);

  const normal = findBestMove(START, { aggressive: false, timeMs: 300, maxDepth: 2 });
  assert.equal(normal.matedIn, null);
});

test('el motor de respaldo prefiere los caballos centralizados', () => {
  const at = (fen) => evaluate(positionFromFen(fen), false);
  assert.ok(at('4k3/8/8/8/3N4/8/8/4K3 w - - 0 1') > at('4k3/8/8/8/8/8/8/N3K3 w - - 0 1'));
});

test('el motor de respaldo expresa el enroque como lo entiende la interfaz', () => {
  for (const [fen, uci, san] of [
    ['r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', 'e1g1', 'O-O'],
    ['r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1', 'e8c8', 'O-O-O'],
  ]) {
    const exclude = new Chess(fen).moves({ verbose: true }).map((move) => move.lan).filter((lan) => lan !== uci);
    const result = findBestMove(fen, { exclude, timeMs: 300, maxDepth: 1 });
    assert.equal(result.uci, uci);
    assert.equal(result.san, san);
    assertLegalResult(fen, result);
  }
});

test('la explicación de una captura avisa si pueden recapturar', () => {
  const game = new Chess();
  game.move('e4');
  game.move('d5');
  const text = describeSuggestion(game, { from: 28, to: 35, promotion: null }, { aggressive: false }).text;
  assert.match(text, /recapturar/);
  assert.doesNotMatch(text, /suma material/);
});
