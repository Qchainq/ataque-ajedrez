import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggressionDelta,
  candidateFromInfo,
  chooseStockfishCandidate,
  parseInfoLine,
  stockfishRank,
} from '../src/stockfish-select.js';

const AFTER_E4_E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';

function candidate(uci, cp, multipv) {
  return { uci, cp, mateIn: null, depth: 15, nodes: 0, pv: [uci], multipv };
}

test('lee las líneas UCI de Stockfish y descarta cotas imprecisas', () => {
  const info = parseInfoLine(
    'info depth 15 seldepth 22 multipv 2 score cp 66 nodes 90000 nps 1000000 pv e2e4 e7e5 g1f3',
  );
  assert.deepEqual(info, {
    multipv: 2,
    depth: 15,
    nodes: 90000,
    scoreType: 'cp',
    scoreValue: 66,
    uci: 'e2e4',
    pv: ['e2e4', 'e7e5', 'g1f3'],
  });
  assert.equal(parseInfoLine('info depth 5 seldepth 8 multipv 1 score cp 20 upperbound pv e2e4'), null);
  assert.equal(parseInfoLine('info string NNUE evaluation using nn.nnue'), null);
  assert.equal(parseInfoLine('bestmove e2e4'), null);
  assert.equal(parseInfoLine('info depth 12 score cp 30 nodes 1000 pv e2e4 e7e5').multipv, 1);

  const mate = candidateFromInfo(parseInfoLine(
    'info depth 12 multipv 1 score mate 2 nodes 500 pv d1h5 g6h5 g2g4',
  ));
  assert.equal(mate.mateIn, 2);
  assert.equal(mate.cp, null);
  assert.ok(stockfishRank(mate) > stockfishRank({ cp: 600, mateIn: null }));
});

test('el modo agresivo sólo desempata entre jugadas casi equivalentes', () => {
  const candidates = [
    candidate('g1f3', 100, 1),
    candidate('b1c3', 92, 2),
    candidate('f1c4', 85, 3),
    candidate('d2d4', 20, 4),
  ];
  assert.ok(aggressionDelta(AFTER_E4_E5, 'f1c4') > aggressionDelta(AFTER_E4_E5, 'g1f3'));

  const aggressive = chooseStockfishCandidate(candidates, {
    fen: AFTER_E4_E5,
    aggressive: true,
    margin: 25,
  });
  assert.equal(aggressive.uci, 'f1c4');
  assert.equal(chooseStockfishCandidate(candidates, {
    fen: AFTER_E4_E5,
    aggressive: false,
    margin: 25,
  }).uci, 'g1f3');
  // En precisión máxima se respeta literalmente el bestmove que envió Stockfish.
  const markedBest = candidates.map((item) => (
    item.uci === 'b1c3' ? { ...item, isBest: true } : item
  ));
  assert.equal(chooseStockfishCandidate(markedBest, {
    fen: AFTER_E4_E5,
    aggressive: false,
  }).uci, 'b1c3');

  // f1c4 queda fuera si está a más de 25 centipeones: no se acepta por estilo.
  const wideGap = candidates.map((item) => (
    item.uci === 'f1c4' ? { ...item, cp: 50 } : item
  ));
  assert.equal(chooseStockfishCandidate(wideGap, {
    fen: AFTER_E4_E5,
    aggressive: true,
    margin: 25,
  }).uci, 'g1f3');
  assert.equal(chooseStockfishCandidate(candidates, {
    fen: AFTER_E4_E5,
    aggressive: true,
    margin: 25,
    exclude: ['f1c4'],
  }).uci, 'g1f3');
});

test('los mates forzados pasan por delante de la evaluación y de las exclusiones', () => {
  const candidates = [
    { ...candidate('d1h5', null, 1), cp: null, mateIn: 2 },
    { ...candidate('b1c3', null, 2), cp: null, mateIn: 3 },
    candidate('g1f3', 80, 3),
  ];
  assert.equal(chooseStockfishCandidate(candidates, {
    fen: AFTER_E4_E5,
    aggressive: false,
  }).uci, 'd1h5');
  assert.equal(chooseStockfishCandidate(candidates, {
    fen: AFTER_E4_E5,
    aggressive: true,
    exclude: ['d1h5'],
  }).uci, 'b1c3');

  // Un mate en contra no se confunde con un mate forzado propio.
  const losing = candidates.map((item) => (
    item.mateIn > 0 ? { ...item, mateIn: -item.mateIn } : item
  ));
  assert.equal(chooseStockfishCandidate(losing, {
    fen: AFTER_E4_E5,
    aggressive: false,
  }).uci, 'g1f3');
});
