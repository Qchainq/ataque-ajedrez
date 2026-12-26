/**
 * Entrada rápida de jugadas: traduce lo que el usuario escribe al formato que
 * entiende chess.js, sin dejar de aceptar la notación española y las casillas.
 */
const SPANISH_TO_ENGLISH = { C: 'N', A: 'B', D: 'Q', T: 'R', R: 'K' };
const PROMOTION_LETTERS = { q: 'q', r: 'r', b: 'b', n: 'n', d: 'q', t: 'r', a: 'b', c: 'n' };
const RESULT_TOKENS = /^(?:1-0|0-1|1\/2-1\/2|\*)$/;

function sanKey(value) {
  return String(value)
    .replace(/[+#]/g, '')
    .replace(/=/g, '')
    .replace(/[!?]+$/g, '')
    .toLowerCase();
}

/** Quita numeración, adornos y formas de enroque con ceros. */
export function cleanEntryToken(raw) {
  let token = String(raw ?? '').trim();
  if (!token) return '';
  token = token.replace(/^\d+\.{1,3}/, '');
  token = token.replace(/[!?]+$/g, '');
  token = token.replace(/e\.p\.?$/i, '');
  token = token.replace(/[–—−]/g, '-');
  token = token.replace(/0/g, 'O');
  token = token.replace(/\.+$/g, '');
  return token.trim();
}

/**
 * Acepta jugadas sueltas o secuencias tipo PGN:
 * "e4 e5 Nf3", "1. e4 e5 2. Nf3 Nc6", "e2e4 e7e5". De un PGN sólo se queda
 * con la línea principal: ignora comentarios, variantes y marcas como $1.
 */
export function extractEntryTokens(text) {
  let cleaned = String(text ?? '')
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/;[^\n]*/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\$\d+/g, ' ')
    .replace(/[–—−]/g, '-');

  // Variantes de PGN: se quitan de dentro afuera porque pueden ir anidadas.
  let previous;
  do {
    previous = cleaned;
    cleaned = cleaned.replace(/\([^()]*\)/g, ' ');
  } while (cleaned !== previous);

  const tokens = [];
  for (const raw of cleaned.split(/[\s,;]+/)) {
    if (!raw || RESULT_TOKENS.test(raw)) continue;
    const token = cleanEntryToken(raw);
    if (token) tokens.push(token);
  }
  return tokens;
}

function spanishSanToEnglish(token) {
  return token
    .replace(/^([CDTRAcdtra])/, (letter) => SPANISH_TO_ENGLISH[letter.toUpperCase()] || letter)
    // La pieza de coronación también va en español: e8=D.
    .replace(/([18])=?([DTAC])(?=[+#]*$)/, (_, rank, piece) => `${rank}=${SPANISH_TO_ENGLISH[piece]}`);
}

/**
 * Idioma de una secuencia según sus letras inequívocas. Hace falta porque «R»
 * es torre en inglés y rey en español.
 */
export function detectNotation(tokens) {
  const english = tokens.some((token) => /^[NBQK]/.test(token) || /=[NBQ]/.test(token));
  const spanish = tokens.some((token) => /^[CDTA]/.test(token) || /=[CDTA]/.test(token));
  if (english === spanish) return null;
  return english ? 'en' : 'es';
}

/** Jugadas que coinciden con el texto; «bxc3» y «Bxc3» no son lo mismo. */
function matchSan(legal, text) {
  const matches = legal.filter((move) => sanKey(move.san) === sanKey(text));
  if (matches.length < 2) return matches;
  const strip = (value) => value.replace(/[+#=]/g, '');
  const exact = matches.filter((move) => strip(move.san) === strip(text));
  return exact.length > 0 ? exact : matches;
}

function coordinateForm(token) {
  return token
    .replace(/[+#!?]/g, '')
    .replace(/=/g, '')
    .replace(/-/g, '')
    .toLowerCase();
}

function dedupeMoves(moves) {
  const seen = new Set();
  return moves.filter((move) => {
    const key = move.lan || `${move.from}${move.to}${move.promotion || ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Devuelve { status: 'ok' | 'promotion' | 'ambiguous' | 'none', move?, moves? }.
 * Acepta SAN inglés (Nf3, Bxf7+), SAN español (Cf3, Axf7+), enroques (O-O,
 * 0-0) y coordenadas (e2e4, e2-e4, e7e8q, e1g1).
 */
export function resolveEntryMove(chess, rawToken, notation = null) {
  const token = cleanEntryToken(rawToken);
  if (!token) return { status: 'none' };

  const legal = chess.moves({ verbose: true });

  // Casillas: e2e4 / e2-e4 / e7e8q / e7e8=D.
  const coord = coordinateForm(token);
  const coordMatch = /^([a-h][1-8])([a-h][1-8])([a-z])?$/.exec(coord);
  if (coordMatch) {
    const [, from, to, promo] = coordMatch;
    const wantedPromotion = promo ? PROMOTION_LETTERS[promo] : null;
    const candidates = dedupeMoves(
      legal.filter((move) => (
        move.from === from &&
        move.to === to &&
        (!wantedPromotion || move.promotion === wantedPromotion)
      )),
    );
    if (candidates.length === 1) return { status: 'ok', move: candidates[0] };
    if (candidates.length > 1) return { status: 'promotion', moves: candidates };
    return { status: 'none' };
  }

  // SAN estándar y SAN en español. "R" es la única letra ambigua entre ambos
  // idiomas (torre en inglés, rey en español), así que si las dos lecturas dan
  // jugadas distintas pedimos la forma con casillas.
  let english = matchSan(legal, token);
  const translated = spanishSanToEnglish(token);
  // Las letras de pieza en español son mayúsculas (Cf3, Ab5, Txe1). Si la
  // primera letra es minúscula y ya existe lectura inglesa (a6, exd5), se
  // respeta esa lectura para no confundir un peón con una pieza.
  const couldBeSpanish = token.length >= 3 &&
    (english.length === 0 || /^[CDTRA]/.test(token));
  let spanish = couldBeSpanish && sanKey(translated) !== sanKey(token)
    ? matchSan(legal, translated)
    : [];
  if (notation === 'en' && english.length > 0) spanish = [];
  if (notation === 'es' && spanish.length > 0) english = [];
  const candidates = dedupeMoves([...english, ...spanish]);
  if (candidates.length === 1) return { status: 'ok', move: candidates[0] };
  if (candidates.length > 1) return { status: 'ambiguous', moves: candidates };

  // Un destino de coronación sin pieza ("e8") también merece una ayuda clara.
  if (/^[a-h][1-8]$/.test(coord)) {
    const promotions = legal.filter((move) => move.promotion && move.to === coord);
    if (promotions.length > 0) return { status: 'promotion', moves: promotions };
  }

  return { status: 'none' };
}

export function moveInputFromMove(move) {
  const input = { from: move.from, to: move.to };
  if (move.promotion) input.promotion = move.promotion;
  return input;
}

export function describeEntryError(result, token) {
  if (result.status === 'promotion') {
    const alternatives = [...new Set(result.moves.map((move) => (
      move.san.replace(/[+#]/g, '')
    )))].join(', ');
    return `¿Qué pieza coronas? Escribe ${alternatives}.`;
  }
  if (result.status === 'ambiguous') {
    const examples = result.moves.slice(0, 4).map((move) => move.lan).join(', ');
    return `«${token}» puede ser más de una jugada. Usa las casillas: ${examples}.`;
  }
  return `No pude anotar «${token}». Prueba con e4, Cf3 o e2e4, y revisa de quién es el turno.`;
}
