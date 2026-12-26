/**
 * Lee una posición de ajedrez en una captura de pantalla. Todo ocurre en el
 * dispositivo: la imagen no se envía a ningún sitio.
 *
 * Trabaja con píxeles RGBA ({ data, width, height }) para no depender del DOM:
 *   1. findBoard localiza la cuadrícula de 8 × 8.
 *   2. readBoard recorta cada casilla, separa la silueta de la pieza y la
 *      compara con siluetas de referencia.
 *
 * Es una ayuda, no una verdad: la interfaz siempre deja corregir el resultado.
 */
const CELL = 48;
const SHAPE_W = 40;
const SHAPE_H = 32;
export const ROLES = ['p', 'n', 'b', 'r', 'q', 'k'];

const luminance = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

function median(values) {
  if (values.length === 0) return 0;
  const sorted = Float64Array.from(values).sort();
  return sorted[sorted.length >> 1];
}

/** Gris reducido por promedio de áreas, para buscar sin mirar cada píxel. */
function shrinkGray(image, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const sums = new Float64Array(width * height);
  const counts = new Uint32Array(width * height);
  for (let y = 0; y < image.height; y++) {
    const ty = Math.min(height - 1, Math.floor(y * scale));
    for (let x = 0; x < image.width; x++) {
      const target = ty * width + Math.min(width - 1, Math.floor(x * scale));
      const i = (y * image.width + x) * 4;
      sums[target] += luminance(image.data[i], image.data[i + 1], image.data[i + 2]);
      counts[target]++;
    }
  }
  const gray = new Float32Array(width * height);
  for (let i = 0; i < gray.length; i++) gray[i] = counts[i] ? sums[i] / counts[i] : 0;
  return { gray, width, height, scale: width / image.width };
}

/**
 * Cuántas de las 256 muestras (cuatro esquinas por casilla) caen del lado
 * claro u oscuro que les toca. Las esquinas casi nunca las tapa una pieza.
 */
function checkerScore(source, x, y, size, samples) {
  const { gray, width, height } = source;
  const cell = size / 8;
  let n = 0;
  let light = 0;
  let dark = 0;
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const isLight = (row + col) % 2 === 0;
      for (let corner = 0; corner < 4; corner++) {
        const px = Math.min(width - 1, Math.floor(x + (col + (corner & 1 ? 0.88 : 0.12)) * cell));
        const py = Math.min(height - 1, Math.floor(y + (row + (corner & 2 ? 0.88 : 0.12)) * cell));
        const value = gray[py * width + px];
        samples[n++] = value;
        if (isLight) light += value;
        else dark += value;
      }
    }
    // Tras dos filas ya se sabe si aquello se parece a un tablero.
    if (row === 1 && light - dark < 64 / 2 * 8) return 0;
  }
  const middle = (light + dark) / 256;
  if ((light - dark) / 128 < 10) return 0;
  let good = 0;
  for (let i = 0; i < 256; i++) {
    const square = i >> 2;
    const isLight = ((square >> 3) + (square & 7)) % 2 === 0;
    if (samples[i] > middle === isLight) good++;
  }
  return good / 256;
}

/** Ajusta la cuadrícula a los bordes reales entre casillas. */
function refineBoard(source, rough) {
  const { gray, width, height } = source;
  const x0 = Math.max(1, Math.floor(rough.x));
  const x1 = Math.min(width - 2, Math.ceil(rough.x + rough.size));
  const y0 = Math.max(1, Math.floor(rough.y));
  const y1 = Math.min(height - 2, Math.ceil(rough.y + rough.size));
  const columns = new Float64Array(width + 1);
  const rows = new Float64Array(height + 1);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = y * width + x;
      // Diferencia entre un píxel y el anterior: el borde está justo antes.
      columns[x] += Math.min(60, Math.abs(gray[i] - gray[i - 1]));
      rows[y] += Math.min(60, Math.abs(gray[i] - gray[i - width]));
    }
  }
  const at = (profile, position) => {
    const i = Math.round(position);
    if (i < 1 || i >= profile.length - 1) return 0;
    return profile[i] + 0.5 * (profile[i - 1] + profile[i + 1]);
  };
  const cell = rough.size / 8;
  const reach = Math.max(2, cell * 0.16);
  const step = 0.5;
  let best = { ...rough, edge: -1 };
  for (let c = cell * 0.97; c <= cell * 1.03; c += 1 / 16) {
    const fit = (profile, start) => {
      let top = { value: -1, start };
      for (let offset = -reach; offset <= reach; offset += step) {
        let value = 0;
        for (let line = 1; line < 8; line++) value += at(profile, start + offset + line * c);
        if (value > top.value) top = { value, start: start + offset };
      }
      return top;
    };
    const fx = fit(columns, rough.x + (cell - c) * 4);
    const fy = fit(rows, rough.y + (cell - c) * 4);
    if (fx.value + fy.value > best.edge) {
      best = { x: fx.start, y: fy.start, size: c * 8, edge: fx.value + fy.value };
    }
  }
  return best;
}

/** Devuelve { x, y, size, score } en píxeles de la imagen, o null. */
export function findBoard(image) {
  const small = shrinkGray(image, 420);
  const shortest = Math.min(small.width, small.height);
  const samples = new Float32Array(256);
  let best = null;
  const consider = (x, y, size) => {
    const score = checkerScore(small, x, y, size, samples);
    // A igualdad de aciertos gana el centro de la zona buena, no su borde.
    if (!best || score > best.score + 1e-9) best = { x, y, size, score, sx: x, sy: y, ss: size, n: 1 };
    else if (score > 0 && Math.abs(score - best.score) < 1e-9 && Math.abs(size - best.size) < best.size * 0.06 &&
      Math.abs(x - best.x) < best.size * 0.04 && Math.abs(y - best.y) < best.size * 0.04) {
      best.sx += x; best.sy += y; best.ss += size; best.n++;
    }
  };
  for (let size = shortest; size >= Math.max(56, shortest * 0.25); size -= Math.max(1, size / 90)) {
    const step = Math.max(1, size / 80);
    for (let y = 0; y <= small.height - size + 0.01; y += step) {
      for (let x = 0; x <= small.width - size + 0.01; x += step) consider(x, y, size);
    }
  }
  if (!best || best.score < 0.86) return null;

  const { scale } = small;
  const rough = {
    x: best.sx / best.n / scale,
    y: best.sy / best.n / scale,
    size: best.ss / best.n / scale,
  };
  const fine = shrinkGray(image, 1600);
  const refined = refineBoard(fine, {
    x: rough.x * fine.scale,
    y: rough.y * fine.scale,
    size: rough.size * fine.scale,
  });
  return {
    x: refined.x / fine.scale,
    y: refined.y / fine.scale,
    size: refined.size / fine.scale,
    score: best.score,
  };
}

/** Casilla de CELL × CELL en RGB, por promedio de áreas. */
export function sampleCell(image, x, y, size) {
  const out = new Float32Array(CELL * CELL * 3);
  const step = size / CELL;
  const per = Math.max(1, Math.min(4, Math.round(step)));
  for (let row = 0; row < CELL; row++) {
    for (let col = 0; col < CELL; col++) {
      const o = (row * CELL + col) * 3;
      for (let a = 0; a < per; a++) {
        for (let b = 0; b < per; b++) {
          const px = Math.max(0, Math.min(image.width - 1, Math.floor(x + (col + (b + 0.5) / per) * step)));
          const py = Math.max(0, Math.min(image.height - 1, Math.floor(y + (row + (a + 0.5) / per) * step)));
          const i = (py * image.width + px) * 4;
          out[o] += image.data[i];
          out[o + 1] += image.data[i + 1];
          out[o + 2] += image.data[i + 2];
        }
      }
      for (let c = 0; c < 3; c++) out[o + c] /= per * per;
    }
  }
  return out;
}

const colorDistance = (pixels, i, color) => Math.abs(pixels[i * 3] - color[0]) +
  Math.abs(pixels[i * 3 + 1] - color[1]) + Math.abs(pixels[i * 3 + 2] - color[2]);

/**
 * Cuánto puede variar el fondo sin dejar de serlo. En un tablero liso es poco,
 * y así una pieza blanca no se confunde con una casilla color crema; en uno con
 * vetas o muy comprimido hace falta más margen.
 */
function backgroundTolerance(pixels, background) {
  const spread = [];
  for (let i = 0; i < CELL; i++) {
    for (const j of [CELL * 2 + i, CELL * (CELL - 3) + i, CELL * i + 2, CELL * i + CELL - 3]) {
      spread.push(colorDistance(pixels, j, background));
    }
  }
  spread.sort((a, b) => a - b);
  return Math.max(28, Math.min(66, 20 + 3 * spread[Math.floor(spread.length * 0.7)]));
}

/** Color de la casilla, medido en un anillo junto al borde. */
function cellBackground(pixels) {
  const ring = [[], [], []];
  for (let i = 0; i < CELL; i++) {
    for (const [col, row] of [[i, 2], [i, CELL - 3], [2, i], [CELL - 3, i]]) {
      const o = (row * CELL + col) * 3;
      for (let c = 0; c < 3; c++) ring[c].push(pixels[o + c]);
    }
  }
  return ring.map(median);
}

/**
 * ¿Es parte de una coordenada (a-h, 1-8)? Van en las esquinas, pintadas con el
 * color de las casillas contrarias, y a veces tocan la base de la pieza.
 */
function isCoordinate(pixels, i, background, { color: opposite, letters, digits }) {
  const col = i % CELL;
  const row = (i - col) / CELL;
  if (col >= CELL * 0.18 && col < CELL * 0.82) return false;
  if (!(letters && row >= CELL * 0.73) && !(digits && row < CELL * 0.27)) return false;
  // Los bordes suavizados de la letra mezclan los dos colores.
  let along = 0;
  let length = 0;
  for (let c = 0; c < 3; c++) {
    const span = opposite[c] - background[c];
    along += (pixels[i * 3 + c] - background[c]) * span;
    length += span * span;
  }
  const mix = length ? Math.max(0, Math.min(1, along / length)) : 0;
  let distance = 0;
  for (let c = 0; c < 3; c++) {
    distance += Math.abs(pixels[i * 3 + c] - background[c] - mix * (opposite[c] - background[c]));
  }
  return distance < 30;
}

/**
 * Separa la pieza del fondo. Devuelve su silueta normalizada o null. `marks`
 * dice qué coordenadas puede llevar la casilla y de qué color.
 */
export function analyzeCell(pixels, marks = null) {
  const total = CELL * CELL;
  const background = cellBackground(pixels);
  const tolerance = backgroundTolerance(pixels, background);
  const isBackground = (i) => {
    if (marks && isCoordinate(pixels, i, background, marks)) return true;
    return colorDistance(pixels, i, background) < tolerance;
  };

  // El fondo es lo que se alcanza desde el borde: así el interior de una pieza
  // blanca sobre casilla clara cuenta como pieza.
  const outside = new Uint8Array(total);
  const stack = [];
  const push = (i) => {
    if (!outside[i] && isBackground(i)) {
      outside[i] = 1;
      stack.push(i);
    }
  };
  // El borde mezcla el color de la casilla vecina: siempre cuenta como fondo.
  for (let i = 0; i < CELL; i++) {
    for (const j of [i, (CELL - 1) * CELL + i, i * CELL, i * CELL + CELL - 1]) {
      if (outside[j]) continue;
      outside[j] = 1;
      stack.push(j);
    }
  }
  while (stack.length) {
    const i = stack.pop();
    const col = i % CELL;
    if (col > 0) push(i - 1);
    if (col < CELL - 1) push(i + 1);
    if (i >= CELL) push(i - CELL);
    if (i < total - CELL) push(i + CELL);
  }

  // Se conserva la mancha principal y las que la acompañan; se descartan las
  // coordenadas, que son manchas pequeñas pegadas a una esquina.
  const label = new Int32Array(total);
  const parts = [];
  for (let i = 0; i < total; i++) {
    if (outside[i] || label[i]) continue;
    const part = { id: parts.length + 1, area: 0, central: 0 };
    label[i] = part.id;
    stack.push(i);
    while (stack.length) {
      const j = stack.pop();
      const col = j % CELL;
      const row = (j - col) / CELL;
      part.area++;
      if (col > CELL * 0.25 && col < CELL * 0.75 && row > CELL * 0.03 && row < CELL * 0.97) part.central++;
      for (const k of [col > 0 ? j - 1 : -1, col < CELL - 1 ? j + 1 : -1, j - CELL, j + CELL]) {
        if (k >= 0 && k < total && !outside[k] && !label[k]) {
          label[k] = part.id;
          stack.push(k);
        }
      }
    }
    parts.push(part);
  }
  const main = parts.reduce((a, b) => (b.central > (a?.central ?? 0) ? b : a), null);
  if (!main || main.area < total * 0.06) return { background, piece: null };
  const keep = new Set(parts.filter((part) => part === main || (part.central > part.area * 0.6 && part.area > total * 0.004)).map((part) => part.id));

  let left = CELL;
  let right = -1;
  let top = CELL;
  let bottom = -1;
  let area = 0;
  for (let i = 0; i < total; i++) {
    if (!keep.has(label[i])) continue;
    const col = i % CELL;
    const row = (i - col) / CELL;
    if (col < left) left = col;
    if (col > right) right = col;
    if (row < top) top = row;
    if (row > bottom) bottom = row;
    area++;
  }
  const width = right - left + 1;
  const height = bottom - top + 1;
  // Los puntos de «jugada legal» son bajitos; una mancha que llena la casilla
  // no es una pieza.
  if (height < CELL * 0.42 || width < CELL * 0.2 || area > width * height * 0.93) {
    return { background, piece: null };
  }

  const shape = new Uint8Array(SHAPE_W * SHAPE_H);
  const unit = height / SHAPE_H;
  const middle = (left + right + 1) / 2;
  for (let row = 0; row < SHAPE_H; row++) {
    const y = Math.floor(top + (row + 0.5) * unit);
    for (let col = 0; col < SHAPE_W; col++) {
      const x = Math.floor(middle + (col + 0.5 - SHAPE_W / 2) * unit);
      if (x >= 0 && x < CELL && y < CELL && keep.has(label[y * CELL + x])) shape[row * SHAPE_W + col] = 1;
    }
  }
  return { background, piece: { shape, tone: fillTone(pixels, (i) => keep.has(label[i])), height: height / CELL, aspect: width / height } };
}

/**
 * Tono del relleno de la pieza. Las zonas lisas pesan mucho más que las líneas:
 * si no, una pieza blanca de contorno grueso parece oscura.
 */
function fillTone(pixels, isPiece) {
  const gray = new Float32Array(CELL * CELL);
  for (let i = 0; i < gray.length; i++) gray[i] = luminance(pixels[i * 3], pixels[i * 3 + 1], pixels[i * 3 + 2]);
  let sum = 0;
  let weights = 0;
  for (let row = 0; row < CELL; row++) {
    for (let col = 0; col < CELL; col++) {
      if (!isPiece(row * CELL + col)) continue;
      let low = 255;
      let high = 0;
      for (let y = Math.max(0, row - 1); y <= Math.min(CELL - 1, row + 1); y++) {
        for (let x = Math.max(0, col - 1); x <= Math.min(CELL - 1, col + 1); x++) {
          const i = y * CELL + x;
          if (!isPiece(i)) continue;
          if (gray[i] < low) low = gray[i];
          if (gray[i] > high) high = gray[i];
        }
      }
      const weight = 1 / (high - low + 10) ** 2;
      sum += gray[row * CELL + col] * weight;
      weights += weight;
    }
  }
  return sum / weights;
}

function mirrored(shape) {
  const out = new Uint8Array(shape.length);
  for (let row = 0; row < SHAPE_H; row++) {
    for (let col = 0; col < SHAPE_W; col++) out[row * SHAPE_W + col] = shape[row * SHAPE_W + SHAPE_W - 1 - col];
  }
  return out;
}

export function shapeSimilarity(a, b) {
  let both = 0;
  let any = 0;
  for (let i = 0; i < a.length; i++) {
    both += a[i] & b[i];
    any += a[i] | b[i];
  }
  return any ? both / any : 0;
}

/** Referencia a partir de una pieza dibujada sobre fondo liso. */
export function makeTemplate(role, image) {
  const { piece } = analyzeCell(sampleCell(image, 0, 0, image.width));
  return piece ? { role, shape: piece.shape, flipped: mirrored(piece.shape) } : null;
}

/** Referencia guardada como silueta: un bit por punto, en base64. */
export function templateFromMask(role, mask) {
  const bytes = atob(mask);
  const shape = new Uint8Array(SHAPE_W * SHAPE_H);
  for (let i = 0; i < shape.length; i++) shape[i] = (bytes.charCodeAt(i >> 3) >> (7 - (i & 7))) & 1;
  return { role, shape, flipped: mirrored(shape) };
}

/**
 * El juego de piezas que mejor encaja con todo el tablero. Se elige uno y no se
 * mezclan: el alfil de un estilo puede parecerse al peón de otro. El primero es
 * el general; los demás son concretos y sólo valen si encajan de verdad.
 */
const STYLE_FIT = 0.87;
// Por debajo de esto puede ser un juego parecido: se avisa de lo dudoso.
const STYLE_SURE = 0.92;

function chooseStyle(pieces, styles) {
  const fits = styles.map((templates) => (
    pieces.reduce((sum, piece) => sum + Math.max(...Object.values(roleScores(piece, templates))), 0) / pieces.length
  ));
  let best = 0;
  for (let i = 1; i < styles.length; i++) {
    if (fits[i] > STYLE_FIT && fits[i] > fits[best]) best = i;
  }
  return { templates: styles[best], known: best > 0, certain: best > 0 && fits[best] > STYLE_SURE };
}

function roleScores(piece, templates) {
  const scores = {};
  for (const role of ROLES) scores[role] = 0;
  for (const template of templates) {
    const value = Math.max(
      shapeSimilarity(piece.shape, template.shape),
      template.role === 'n' ? shapeSimilarity(piece.shape, template.flipped) : 0,
    );
    if (value > scores[template.role]) scores[template.role] = value;
  }
  return scores;
}

/** Corte entre claras y oscuras: separa dos grupos y cae en un hueco amplio. */
function toneThreshold(tones) {
  const sorted = [...tones].sort((a, b) => a - b);
  const total = sorted.reduce((sum, tone) => sum + tone, 0);
  let cut = 128;
  let best = 0;
  let below = 0;
  for (let i = 1; i < sorted.length; i++) {
    below += sorted[i - 1];
    const distance = (total - below) / (sorted.length - i) - below / i;
    const spread = distance * distance * i * (sorted.length - i) * (sorted[i] - sorted[i - 1]);
    if (distance > 40 && spread > best) {
      best = spread;
      cut = (sorted[i - 1] + sorted[i]) / 2;
    }
  }
  return cut;
}

/**
 * Lee las 64 casillas, de arriba a la izquierda a abajo a la derecha tal como
 * se ven. Cada una es null o { color, role, sure }. `styles` es una lista de
 * juegos de piezas; cada juego, una lista de referencias.
 */
export function readBoard(image, box, styles) {
  const size = box.size / 8;
  const cells = [];
  for (let i = 0; i < 64; i++) {
    const pixels = sampleCell(image, box.x + (i % 8) * size, box.y + (i >> 3) * size, size);
    cells.push({ index: i, parity: ((i >> 3) + (i & 7)) % 2, pixels, background: cellBackground(pixels) });
  }
  const usual = usualBackgrounds(cells);
  for (const cell of cells) {
    // Las letras van en la fila de abajo; los números, en una columna lateral.
    const letters = cell.index >= 56;
    const digits = cell.index % 8 === 0 || cell.index % 8 === 7;
    const marks = letters || digits ? { color: usual[1 - cell.parity], letters, digits } : null;
    cell.piece = analyzeCell(cell.pixels, marks).piece;
  }
  const occupied = cells.filter((cell) => cell.piece);
  const { templates, known, certain } = chooseStyle(occupied.map((cell) => cell.piece), styles);
  const cut = toneThreshold(occupied.map((cell) => cell.piece.tone));

  const toneOf = (light) => median(occupied.map((cell) => cell.piece.tone).filter((tone) => tone > cut === light));
  const contrast = toneOf(true) - toneOf(false);

  // Dos piezas iguales tienen la misma silueta: se deciden juntas, y el rey se
  // reserva para una sola pieza de cada color.
  const groups = [];
  for (const cell of occupied) {
    cell.color = cell.piece.tone > cut ? 'w' : 'b';
    const group = groups.find((other) => (
      other.color === cell.color && shapeSimilarity(other.cells[0].piece.shape, cell.piece.shape) > 0.9
    ));
    if (group) group.cells.push(cell);
    else groups.push({ color: cell.color, cells: [cell] });
  }
  for (const group of groups) {
    group.scores = {};
    const all = group.cells.map((cell) => roleScores(cell.piece, templates));
    for (const role of ROLES) group.scores[role] = all.reduce((sum, s) => sum + s[role], 0) / all.length;
    if (group.cells.length > 1) group.scores.k = 0;
    if (group.cells.some((cell) => cell.index < 8 || cell.index >= 56)) group.scores.p = 0;
  }
  const bestRole = (group, roles) => roles.reduce((a, b) => (group.scores[b] > group.scores[a] ? b : a));
  const others = ROLES.filter((role) => role !== 'k');
  for (const color of ['w', 'b']) {
    const mine = groups.filter((group) => group.color === color);
    const king = mine
      .filter((group) => group.cells.length === 1)
      .map((group) => ({ group, gain: group.scores.k - group.scores[bestRole(group, others)] }))
      .sort((a, b) => b.gain - a.gain)[0]?.group;
    for (const group of mine) group.role = group === king ? 'k' : bestRole(group, others);

    // En un mismo juego, dos alfiles son idénticos. Si dos siluetas distintas
    // acaban con el mismo nombre, una sobra: pasa a su siguiente opción libre.
    const taken = new Set();
    for (const group of [...mine].sort((a, b) => b.scores[b.role] - a.scores[a.role])) {
      const twin = mine.find((other) => other.settled && other.role === group.role);
      // Si encaja de lleno con su referencia, no hay nada que corregir.
      const clear = group.scores[group.role] > STYLE_FIT;
      const likeness = twin && !clear ? shapeSimilarity(twin.cells[0].piece.shape, group.cells[0].piece.shape) : 1;
      // Con un juego conocido manda su silueta: no se busca otro nombre.
      if (likeness < 0.85 && !known) {
        const free = others.filter((role) => !taken.has(role) && !mine.some((other) => other.role === role) && group.scores[role] > 0.5);
        if (free.length > 0) group.role = bestRole(group, free);
      }
      if (likeness < 0.9 && !certain) group.doubtful = true;
      group.settled = true;
      taken.add(group.role);
    }
  }

  const squares = new Array(64).fill(null);
  for (const group of groups) {
    const rest = ROLES.filter((role) => role !== group.role).map((role) => group.scores[role]);
    const own = group.scores[group.role];
    const sure = !group.doubtful && own > 0.72 && own - Math.max(...rest) > 0.04;
    for (const cell of group.cells) {
      // Un tono cercano al corte puede ser del otro color.
      const clearColor = Math.abs(cell.piece.tone - cut) > contrast * 0.25;
      squares[cell.index] = { color: group.color, role: group.role, sure: sure && clearColor };
    }
  }
  return { squares, lastMove: findLastMove(cells, squares, usual) };
}

/** Color habitual de las casillas claras y de las oscuras. */
function usualBackgrounds(cells) {
  return [0, 1].map((parity) => {
    const same = cells.filter((cell) => cell.parity === parity);
    return [0, 1, 2].map((c) => median(same.map((cell) => cell.background[c])));
  });
}

/** Las dos casillas resaltadas de la última jugada, si se distinguen. */
function findLastMove(cells, squares, usual) {
  const odd = [];
  for (const cell of cells) {
    const distance = cell.background.reduce((sum, value, c) => sum + Math.abs(value - usual[cell.parity][c]), 0);
    if (distance > 40) odd.push(cell.index);
  }
  if (odd.length !== 2) return null;
  const [from, to] = squares[odd[0]] ? [odd[1], odd[0]] : odd;
  return !squares[from] && squares[to] ? { from, to } : null;
}
