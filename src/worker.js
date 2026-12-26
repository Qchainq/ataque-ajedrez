/**
 * Hilo de cálculo. Usa Stockfish 10 (WASM) integrado para las sugerencias y
 * deja el motor propio como respaldo si el navegador no puede con el WASM.
 */
import { parseUci } from 'chessops/util';
import { makeSan } from 'chessops/san';
import stockfishWorkerSource from 'virtual:stockfish-worker-source';
import { findBestMove, positionFromFen } from './engine.js';
import { chooseRivalMove, fallbackRivalMove, LEVELS } from './rival.js';
import {
  candidateFromInfo,
  chooseStockfishCandidate,
  parseInfoLine,
} from './stockfish-select.js';

// El modo agresivo es opcional y muy conservador: sólo puede desempatar entre
// jugadas que Stockfish considera prácticamente equivalentes.
const AGGRESSIVE_MARGIN_CP = 10;

let stockfish = null;
let stockfishReady = false;
let stockfishBroken = false;
let readyWaiters = [];
let activeSearch = null;
let queue = [];
let processing = false;

function setStockfishBroken() {
  if (stockfishBroken) return;
  stockfishBroken = true;
  stockfishReady = false;
  const failed = activeSearch;
  activeSearch = null;
  if (failed) {
    clearTimeout(failed.timer);
    failed.resolve(null);
  }
  const waiters = readyWaiters;
  readyWaiters = [];
  for (const waiter of waiters) waiter(false);
  try {
    stockfish?.terminate();
  } catch {
    /* nada que limpiar */
  }
  stockfish = null;
}

function startStockfish() {
  if (stockfish || stockfishBroken) return;
  try {
    if (typeof Worker === 'undefined' || typeof Blob === 'undefined') {
      throw new Error('Web Workers no disponibles');
    }
    const blob = new Blob([stockfishWorkerSource], { type: 'text/javascript' });
    const url = URL.createObjectURL(blob);
    stockfish = new Worker(url);
    stockfish.onmessage = (event) => onStockfishLine(String(event.data));
    stockfish.onerror = () => setStockfishBroken();
    stockfish.postMessage('uci');
  } catch {
    setStockfishBroken();
  }
}

function waitForStockfish(timeoutMs = 6000) {
  if (stockfishReady) return Promise.resolve(true);
  if (stockfishBroken || !stockfish) return Promise.resolve(false);
  return new Promise((resolve) => {
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      readyWaiters = readyWaiters.filter((waiter) => waiter !== done);
      resolve(value);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    readyWaiters.push(done);
  });
}

function onStockfishLine(line) {
  if (!stockfish) return;

  if (line === 'uciok') {
    stockfish.postMessage('setoption name Hash value 32');
    stockfish.postMessage('setoption name MultiPV value 4');
    stockfish.postMessage('isready');
    return;
  }
  if (line === 'readyok') {
    stockfishReady = true;
    const waiters = readyWaiters;
    readyWaiters = [];
    for (const waiter of waiters) waiter(true);
    void processQueue();
    return;
  }
  if (line.startsWith('info ')) {
    if (!activeSearch) return;
    const info = parseInfoLine(line);
    if (info) activeSearch.candidates.set(info.multipv, candidateFromInfo(info));
    return;
  }
  if (line.startsWith('bestmove')) {
    if (!activeSearch) return;
    const search = activeSearch;
    activeSearch = null;
    clearTimeout(search.timer);

    const raw = line.split(/\s+/);
    const best = raw[1];
    const candidates = [...search.candidates.values()]
      .sort((a, b) => a.multipv - b.multipv);
    // El bestmove puede no estar entre las líneas completas si la búsqueda se
    // cortó a mitad de una profundidad: se añade para no perderlo.
    if (best && best !== '(none)' && !candidates.some((candidate) => candidate.uci === best)) {
      candidates.push({
        uci: best,
        cp: null,
        mateIn: null,
        depth: null,
        nodes: null,
        pv: [best],
        multipv: 1,
        isBest: true,
      });
    }
    const bestCandidate = candidates.find((candidate) => candidate.uci === best);
    if (bestCandidate) bestCandidate.isBest = true;
    search.resolve(candidates);
  }
}

function stockfishSearch(request) {
  return new Promise((resolve) => {
    if (!stockfish || stockfishBroken) {
      resolve(null);
      return;
    }
    // En modo preciso basta una línea (más profundidad por segundo); el modo
    // agresivo necesita varias para poder elegir con estilo. "Otra idea" pide
    // una línea extra por cada sugerencia ya descartada.
    const baseMultiPv = request.aggressive ? 4 : 1;
    const level = request.type === 'rival' ? LEVELS[request.level] : null;
    const multiPv = level
      ? level.lines
      : Math.min(16, Math.max(baseMultiPv, (request.exclude?.length || 0) + baseMultiPv));
    const search = {
      candidates: new Map(),
      resolve,
      stopSent: false,
      timer: 0,
    };
    activeSearch = search;
    stockfish.postMessage(`setoption name MultiPV value ${multiPv}`);
    // Con las jugadas, Stockfish sabe qué posiciones ya se han repetido.
    const moves = request.moves?.length ? ` moves ${request.moves.join(' ')}` : '';
    stockfish.postMessage(`position fen ${moves ? request.startFen : request.fen}${moves}`);
    const time = Math.max(60, Math.floor(request.timeMs || 1500));
    stockfish.postMessage(level ? `go depth ${level.depth} movetime ${time}` : `go movetime ${time}`);

    search.timer = setTimeout(() => {
      if (activeSearch !== search) return;
      // Si ni siquiera responde a stop, el protocolo UCI ya no es fiable:
      // pasamos definitivamente al motor de respaldo.
      setStockfishBroken();
    }, Math.max(60, request.timeMs || 1500) + 5000);
  });
}

function buildStockfishResult(request, candidates) {
  let position;
  try {
    position = positionFromFen(request.fen);
  } catch {
    return null;
  }
  if (position.isEnd()) {
    return {
      move: null,
      san: null,
      uci: null,
      from: null,
      to: null,
      promotion: null,
      score: null,
      depth: 0,
      nodes: 0,
      gameOver: true,
      mateIn: null,
      aggressive: !!request.aggressive,
      engine: 'stockfish',
    };
  }

  const legalCandidates = candidates.filter((candidate) => {
    const move = parseUci(candidate.uci);
    return Boolean(move && position.isLegal(move));
  });
  const chosen = request.type === 'rival'
    ? chooseRivalMove(legalCandidates, request.level)
    : chooseStockfishCandidate(legalCandidates, {
      fen: request.fen,
      aggressive: !!request.aggressive,
      exclude: request.exclude || [],
      margin: AGGRESSIVE_MARGIN_CP,
    });

  if (!chosen) {
    return {
      move: null,
      san: null,
      uci: null,
      from: null,
      to: null,
      promotion: null,
      score: null,
      depth: 0,
      nodes: 0,
      gameOver: false,
      allExcluded: true,
      mateIn: null,
      aggressive: !!request.aggressive,
      engine: 'stockfish',
    };
  }

  const move = parseUci(chosen.uci);
  let san = chosen.uci;
  try {
    san = makeSan(position, move);
  } catch {
    /* el UCI sigue siendo suficiente para la interfaz */
  }

  return {
    move,
    san,
    uci: chosen.uci,
    from: move.from,
    to: move.to,
    promotion: move.promotion || null,
    score: chosen.cp,
    depth: chosen.depth ?? 0,
    nodes: chosen.nodes ?? 0,
    mateIn: chosen.mateIn && chosen.mateIn > 0 ? chosen.mateIn : null,
    // Mate en contra: jugadas que tarda el rival en rematar.
    matedIn: chosen.mateIn && chosen.mateIn < 0 ? -chosen.mateIn : null,
    gameOver: false,
    aggressive: !!request.aggressive,
    engine: 'stockfish',
  };
}

function fallbackSearch(request) {
  if (request.type === 'rival') return fallbackRivalMove(request.fen, request.level, { timeMs: request.timeMs });
  return findBestMove(request.fen, {
    aggressive: request.aggressive,
    timeMs: request.timeMs,
    maxDepth: request.maxDepth,
    exclude: request.exclude || [],
  });
}

async function processQueue() {
  if (processing) return;
  processing = true;
  try {
    while (queue.length > 0) {
      const request = queue.shift();
      let result = null;

      if (!stockfishBroken && stockfish) {
        try {
          const ready = await waitForStockfish(6000);
          if (ready && !stockfishBroken && stockfish) {
            const candidates = await stockfishSearch(request);
            if (candidates) result = buildStockfishResult(request, candidates);
          }
        } catch {
          result = null;
        }
      }

      if (!result) {
        try {
          result = fallbackSearch(request);
        } catch (error) {
          self.postMessage({
            id: request.id,
            type: 'error',
            error: error instanceof Error ? error.message : 'No se pudo analizar la posición.',
          });
          continue;
        }
      }
      self.postMessage({
        id: request.id,
        type: request.type || 'result',
        result,
      });
    }
  } finally {
    processing = false;
    if (queue.length > 0) void processQueue();
  }
}

function emptySupersededResult(request) {
  return {
    move: null,
    san: null,
    uci: null,
    from: null,
    to: null,
    promotion: null,
    score: null,
    depth: 0,
    nodes: 0,
    gameOver: false,
    allExcluded: true,
    mateIn: null,
    aggressive: !!request.aggressive,
    engine: 'stockfish',
  };
}

self.onmessage = (event) => {
  const request = event.data || {};

  // La interfaz sólo espera la última sugerencia: las peticiones viejas que
  // sigan en cola ya no le sirven. Las cerramos para que sus promesas no se
  // queden colgadas y dejamos paso a la más reciente.
  for (const old of queue) {
    self.postMessage({
      id: old.id,
      type: old.type || 'result',
      result: emptySupersededResult(old),
    });
  }
  queue = [request];

  if (activeSearch && !activeSearch.stopSent && stockfish) {
    activeSearch.stopSent = true;
    try {
      stockfish.postMessage('stop');
    } catch {
      /* se resolverá por tiempo de espera */
    }
  }
  void processQueue();
};

startStockfish();
