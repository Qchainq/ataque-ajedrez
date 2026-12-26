import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFen, checkSetup, guessBottom, possibleCastling, sideInCheck } from '../src/setup.js';

/** Casillas a partir de la parte de piezas de una FEN, con blancas abajo. */
function cellsOf(placement) {
  return placement.split('/').flatMap((row) => [...row].flatMap((char) => (
    /\d/.test(char) ? new Array(Number(char)).fill(null) : [`${char === char.toUpperCase() ? 'w' : 'b'}${char.toUpperCase()}`]
  )));
}

const CASTLE = 'r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R';

test('la posición se convierte en FEN desde los dos lados del tablero', () => {
  const cells = cellsOf(CASTLE);
  const castling = ['K', 'q'];
  assert.equal(guessBottom(cells), 'w');
  assert.deepEqual(possibleCastling(cells, 'w'), ['K', 'Q', 'k', 'q']);
  assert.equal(buildFen({ cells, bottom: 'w', turn: 'b', castling }), `${CASTLE} b Kq - 0 1`);
  const turned = [...cells].reverse();
  assert.equal(guessBottom(turned), 'b');
  assert.equal(buildFen({ cells: turned, bottom: 'b', turn: 'w', castling }), `${CASTLE} w Kq - 0 1`);
  // No se conserva un enroque imposible.
  assert.equal(buildFen({ cells: cellsOf('4k3/8/8/8/8/8/8/4K2R'), bottom: 'w', turn: 'w', castling: ['K', 'Q', 'k'] }), '4k3/8/8/8/8/8/8/4K2R w K - 0 1');
});

test('explica por qué una posición no vale', () => {
  const check = (placement, turn = 'w') => checkSetup({ cells: cellsOf(placement), bottom: 'w', turn, castling: [] });
  assert.match(check('8/8/8/8/8/8/8/4K3').error, /Falta el rey de las negras/);
  assert.match(check('4k3/8/8/8/8/8/8/K3K3').error, /más de un rey de las blancas/);
  assert.match(check('P3k3/8/8/8/8/8/8/4K3').error, /peones en la primera/);
  assert.match(check('8/8/8/3kK3/8/8/8/8').error, /juntos/);
  assert.match(check('4k3/8/8/8/8/8/4Q3/4K3', 'w').error, /negras están en jaque/);
  assert.match(check('7k/6Q1/5K2/8/8/8/8/8', 'b').error, /ya ha terminado/);
  assert.equal(sideInCheck(cellsOf('4k3/8/8/8/8/8/4Q3/4K3'), 'w'), 'b');
  assert.equal(check('4k3/8/8/8/8/8/4Q3/4K3', 'b').fen, '4k3/8/8/8/8/8/4Q3/4K3 b - - 0 1');
});
