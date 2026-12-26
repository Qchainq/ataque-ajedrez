import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { chooseRivalMove, fallbackRivalMove, LEVELS } from '../src/rival.js';

const line = (uci, cp, extra = {}) => ({ uci, cp, mateIn: null, depth: 8, multipv: 1, ...extra });
const CANDIDATES = [line('a1a2', 50, { isBest: true }), line('b1b2', 45), line('c1c2', -100), line('d1d2', -300), line('e1e2', -1500)];

/** Azar reproducible, para medir proporciones sin pruebas inestables. */
function seeded(seed) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

function shares(level, candidates = CANDIDATES) {
  const random = seeded(7);
  const count = {};
  for (let i = 0; i < 4000; i++) {
    const { uci } = chooseRivalMove(candidates, level, random);
    count[uci] = (count[uci] || 0) + 1 / 4000;
  }
  return count;
}

test('cada nivel se equivoca en su medida y Pro nunca', () => {
  const easy = shares('easy');
  const medium = shares('medium');
  const pro = shares('pro');
  const mistakes = (share) => (share.c1c2 || 0) + (share.d1d2 || 0);
  assert.ok(Math.abs(mistakes(easy) - LEVELS.easy.mistake) < 0.06, JSON.stringify(easy));
  assert.ok(Math.abs(mistakes(medium) - LEVELS.medium.mistake) < 0.04, JSON.stringify(medium));
  // El medio falla menos y menos grave; nadie regala la partida de golpe.
  assert.equal(medium.d1d2, undefined);
  assert.equal(easy.e1e2, undefined);
  assert.deepEqual(Object.keys(pro), ['a1a2']);
});

test('los niveles tratan los mates como corresponde', () => {
  const mates = [line('h5f7', null, { mateIn: 1, isBest: true }), line('a1a2', 300), line('b1b2', -50)];
  assert.deepEqual(Object.keys(shares('medium', mates)), ['h5f7']);
  assert.deepEqual(Object.keys(shares('pro', mates)), ['h5f7']);
  // Con una sola jugada, o si todas pierden, siempre hay respuesta.
  assert.equal(chooseRivalMove([line('a1a2', null, { mateIn: -1 })], 'easy').uci, 'a1a2');
  assert.equal(chooseRivalMove([], 'easy'), null);
});

test('el rival de respaldo da jugadas legales en todos los niveles', () => {
  const fen = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
  const legal = new Chess(fen).moves({ verbose: true }).map((move) => move.lan);
  for (const level of ['easy', 'medium', 'pro']) {
    const random = seeded(3);
    for (let i = 0; i < 6; i++) {
      assert.ok(legal.includes(fallbackRivalMove(fen, level, { timeMs: 100, random }).uci));
    }
  }
});
