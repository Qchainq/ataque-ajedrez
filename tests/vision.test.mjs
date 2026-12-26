import test from 'node:test';
import assert from 'node:assert/strict';
import { PIECE_STYLES } from '../src/piece-styles.js';
import { findBoard, readBoard, templateFromMask } from '../src/vision.js';

const CHESS_COM = Object.entries(PIECE_STYLES.neo).map(([role, mask]) => templateFromMask(role, mask));
const LIGHT = [237, 238, 214];
const DARK = [124, 149, 93];

/** Un estilo general que no encaja: las mismas siluetas con los nombres cambiados. */
const DECOY = CHESS_COM.map((template, i) => {
  const shape = template.shape.map((value, j) => (j % 5 === 0 ? 0 : value));
  return { role: CHESS_COM[(i + 1) % 6].role, shape, flipped: shape };
});

/** Dibuja un tablero en píxeles RGBA a partir de la parte de piezas de una FEN. */
function drawBoard(placement, { cell = 60, top = 40, lastMove = [], letters = false } = {}) {
  const width = cell * 8;
  const height = width + top + 70;
  const data = new Uint8ClampedArray(width * height * 4);
  const paint = (x, y, color) => {
    const i = (y * width + x) * 4;
    data.set([...color, 255], i);
  };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) paint(x, y, [38, 36, 33]);
  const cells = placement.split('/').flatMap((row) => [...row].flatMap((c) => (/\d/.test(c) ? new Array(+c).fill('') : [c])));
  cells.forEach((char, index) => {
    const left = (index % 8) * cell;
    const base = top + (index >> 3) * cell;
    const dark = ((index >> 3) + (index % 8)) % 2 === 1;
    const highlight = lastMove.includes(index);
    const ground = highlight ? (dark ? [185, 202, 67] : [245, 246, 130]) : (dark ? DARK : LIGHT);
    for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) paint(left + x, base + y, ground);
    if (char) {
      const { shape } = CHESS_COM.find((template) => template.role === char.toLowerCase());
      const inside = (col, row) => col >= 0 && col < 40 && row >= 0 && row < 32 && shape[row * 40 + col];
      const unit = (cell * 0.8) / 32;
      const fill = char < 'a' ? [248, 248, 248] : [86, 83, 82];
      for (let y = 0; y < cell; y++) {
        for (let x = 0; x < cell; x++) {
          const col = Math.floor((x - cell / 2) / unit + 20);
          const row = Math.floor((y - cell * 0.1) / unit);
          if (!inside(col, row)) continue;
          const edge = !inside(col - 1, row) || !inside(col + 1, row) || !inside(col, row - 1) || !inside(col, row + 1);
          paint(left + x, base + y, edge ? [60, 58, 56] : fill);
        }
      }
    }
    // Una «coordenada» que toca la base de la pieza, del color contrario.
    if (letters && index >= 56) {
      for (let y = Math.floor(cell * 0.78); y < cell * 0.95; y++) {
        for (let x = Math.ceil(cell * 0.84); x < cell * 0.95; x++) paint(left + x, base + y, dark ? LIGHT : DARK);
      }
    }
  });
  return { data, width, height };
}

const read = (image, styles = [DECOY, CHESS_COM]) => {
  const box = findBoard(image);
  assert.ok(box, 'no se encontró el tablero');
  const { squares, lastMove } = readBoard(image, box, styles);
  const rows = squares.map((square) => (square ? (square.color === 'w' ? square.role.toUpperCase() : square.role) : '.'))
    .join('').match(/.{8}/g).join('/').replace(/\.+/g, (dots) => String(dots.length));
  return { rows, lastMove, unsure: squares.filter((square) => square && !square.sure).length };
};

test('las piezas de Chess.com se leen al principio y en partidas avanzadas', () => {
  for (const placement of [
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR',
    'r1bq1rk1/pp2bppp/2n1pn2/3p4/2PP4/2N1PN2/PP2BPPP/R1BQ1RK1',
    '2r3k1/1p3pbp/p2qr1p1/3p4/3P4/1BN1P3/PPQ2PPP/3R1RK1',
    // Final girado, con negras abajo.
    '1K6/PP6/8/5N2/3b4/8/6pp/4r1k1',
  ]) {
    for (const cell of [60, 91]) {
      const result = read(drawBoard(placement, { cell, letters: true }));
      assert.equal(result.rows, placement);
      assert.equal(result.unsure, 0, placement);
    }
  }
});

test('reconoce la última jugada resaltada', () => {
  // …e7-e5: de la casilla 12 a la 28.
  const image = drawBoard('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR', { lastMove: [12, 28] });
  assert.deepEqual(read(image).lastMove, { from: 12, to: 28 });
});

test('un juego concreto no se impone si sus piezas no encajan', () => {
  const placement = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
  // El orden manda: aquí el general es el correcto y el concreto, el señuelo.
  assert.equal(read(drawBoard(placement), [CHESS_COM, DECOY]).rows, placement);
});
