import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import {
  describeEntryError,
  detectNotation,
  extractEntryTokens,
  moveInputFromMove,
  resolveEntryMove,
} from '../src/move-input.js';

test('extrae secuencias con numeración, comentarios, resultados y guiones', () => {
  assert.deepEqual(
    extractEntryTokens('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6'),
    ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'],
  );
  assert.deepEqual(extractEntryTokens('1...e5 2.Nf3 Nc6'), ['e5', 'Nf3', 'Nc6']);
  assert.deepEqual(
    extractEntryTokens('[Event "Local"] 1. e4 e5 {idea} 2. Nf3 Nc6 1-0'),
    ['e4', 'e5', 'Nf3', 'Nc6'],
  );
  assert.deepEqual(extractEntryTokens('e2-e4 e7-e5'), ['e2-e4', 'e7-e5']);
  assert.deepEqual(extractEntryTokens('   '), []);
});

test('acepta SAN inglés, SAN español y coordenadas', () => {
  const game = new Chess();
  for (const token of ['e4', 'e5']) {
    const result = resolveEntryMove(game, token);
    assert.equal(result.status, 'ok');
    game.move(result.move);
  }

  const knight = resolveEntryMove(game, 'Cf3');
  assert.equal(knight.status, 'ok');
  assert.equal(knight.move.san, 'Nf3');
  game.move(knight.move);

  const knightReply = resolveEntryMove(game, 'Cc6');
  assert.equal(knightReply.status, 'ok');
  assert.equal(knightReply.move.san, 'Nc6');
  game.move(knightReply.move);

  assert.equal(resolveEntryMove(game, 'Ab5').move.san, 'Bb5');
  assert.equal(resolveEntryMove(game, 'Nf3').status, 'none');

  const coordinates = new Chess();
  let result = resolveEntryMove(coordinates, 'e2-e4');
  assert.equal(result.status, 'ok');
  assert.equal(result.move.san, 'e4');
  coordinates.move(result.move);
  result = resolveEntryMove(coordinates, 'e7e5');
  assert.equal(result.status, 'ok');
  assert.equal(result.move.san, 'e5');
  coordinates.move(result.move);
  result = resolveEntryMove(coordinates, 'g1f3');
  assert.equal(result.status, 'ok');
  assert.equal(result.move.san, 'Nf3');
});

test('resuelve enroques, promociones y ambigüedades con ayuda clara', () => {
  const castling = new Chess('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  assert.equal(resolveEntryMove(castling, '0-0').move.san, 'O-O');
  assert.equal(resolveEntryMove(castling, 'e1c1').move.san, 'O-O-O');
  // Rf1 puede ser torre (inglés) o rey (español): hay que desambiguar.
  const ambiguous = resolveEntryMove(castling, 'Rf1');
  assert.equal(ambiguous.status, 'ambiguous');
  assert.deepEqual(ambiguous.moves.map((move) => move.san).sort(), ['Kf1', 'Rf1']);
  assert.match(describeEntryError(ambiguous, 'Rf1'), /casillas/);

  const promotion = new Chess('4k3/P7/8/8/8/8/8/4K3 w - - 0 1');
  assert.equal(resolveEntryMove(promotion, 'a8=Q+').move.san, 'a8=Q+');
  assert.equal(resolveEntryMove(promotion, 'a7a8q').move.san, 'a8=Q+');
  const missingPiece = resolveEntryMove(promotion, 'a7a8');
  assert.equal(missingPiece.status, 'promotion');
  assert.match(describeEntryError(missingPiece, 'a7a8'), /a8=Q/);
});

test('una secuencia española se aplica de principio a fin', () => {
  const game = new Chess();
  const tokens = extractEntryTokens('1. e4 e5 2. Cf3 Cc6 3. Ab5 a6');
  const played = [];

  for (const token of tokens) {
    const result = resolveEntryMove(game, token);
    assert.equal(result.status, 'ok', `No se pudo resolver ${token}`);
    game.move(moveInputFromMove(result.move));
    played.push(game.history().at(-1));
  }

  assert.deepEqual(played, ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6']);
  const invalid = resolveEntryMove(game, 'e5');
  assert.equal(invalid.status, 'none');
  assert.match(describeEntryError(invalid, 'e5'), /No pude anotar «e5»/);
});

test('de un PGN con variantes y anotaciones se queda con la línea principal', () => {
  assert.deepEqual(
    extractEntryTokens('1. e4 $1 (1. d4 d5 (1... Nf6 2. c4) 2. c4) 1... e5 $14 2. Nf3 {idea (buena)} Nc6 *'),
    ['e4', 'e5', 'Nf3', 'Nc6'],
  );
  assert.deepEqual(extractEntryTokens('1. e4 (1. d4 d5'), ['e4', '(1', 'd4', 'd5']);
});

test('distingue peón y alfil, coronación española y la R de cada idioma', () => {
  const both = '4k3/8/8/8/8/2n5/1P1B4/4K3 w - - 0 1';
  assert.equal(resolveEntryMove(new Chess(both), 'bxc3').move.san, 'bxc3');
  assert.equal(resolveEntryMove(new Chess(both), 'Bxc3').move.san, 'Bxc3');
  assert.equal(resolveEntryMove(new Chess(both), 'Axc3').move.san, 'Bxc3');
  const promotion = '8/4P1k1/8/8/8/8/8/4K3 w - - 0 1';
  assert.equal(resolveEntryMove(new Chess(promotion), 'e8=D').move.san, 'e8=Q');
  assert.equal(resolveEntryMove(new Chess(promotion), 'e8=T').move.san, 'e8=R');

  const rook = '4k3/8/8/8/8/8/8/R3K3 w - - 0 1';
  assert.equal(resolveEntryMove(new Chess(rook), 'Rd1').status, 'ambiguous');
  assert.equal(resolveEntryMove(new Chess(rook), 'Rd1', detectNotation(['e4', 'Nf3'])).move.san, 'Rd1');
  assert.equal(resolveEntryMove(new Chess(rook), 'Rd1', detectNotation(['e4', 'Cf3'])).move.san, 'Kd1');
});
