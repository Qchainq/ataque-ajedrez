# Terceros y atribuciones

Ataque se distribuye bajo GPL-3.0-or-later. El archivo `index.html` incorpora el código y los recursos que se indican a continuación.

## Stockfish 10 (compilación de stockfish.js 10.0.2)

- Uso: análisis de posiciones y sugerencias; compilado a WebAssembly e incrustado en `index.html`.
- Autores: T. Romstad, M. Costalba, J. Kiiski, G. Linscott y colaboradores de Stockfish; variantes y compilación de Niklas Fiekas con aportes de Daniel Dugovic.
- Licencia: GPL-3.0-or-later.
- Origen: <https://github.com/niklasf/stockfish.js>
- Texto: [`licenses/stockfish-GPL-3.0.txt`](licenses/stockfish-GPL-3.0.txt).

## chessops 0.15.2

- Uso: reglas de ajedrez, generación de jugadas legales y notación SAN del motor.
- Autor: Niklas Fiekas y colaboradores.
- Licencia: GPL-3.0-or-later.
- Origen: <https://github.com/niklasf/chessops>
- Texto: [`licenses/chessops-GPL-3.0.txt`](licenses/chessops-GPL-3.0.txt).

## @badrap/result 0.3.1

- Uso: tipo `Result` del que depende chessops.
- Licencia: MIT.
- Origen: <https://github.com/badrap/result>
- Texto: [`licenses/badrap-result-MIT.txt`](licenses/badrap-result-MIT.txt).

## chess.js 1.4.0

- Uso: estado de la partida, historial y validación de jugadas en la interfaz.
- Autor: Jeff Hlywa y colaboradores.
- Licencia: BSD-2-Clause.
- Origen: <https://github.com/jhlywa/chess.js>
- Texto: [`licenses/chess.js-BSD-2-Clause.txt`](licenses/chess.js-BSD-2-Clause.txt).

## Piezas de ajedrez Cburnett

- Autor: Colin M.L. Burnett.
- Archivos: `src/pieces/*.svg`, descargados de <https://lichess1.org/assets/piece/cburnett/>.
- Procedencia y licencia: Lichess las distribuye como GPL-2.0-or-later según su [COPYING.md](https://github.com/lichess-org/lila/blob/master/COPYING.md); el autor las publicó también bajo otras licencias, entre ellas CC BY-SA 3.0.
- Texto de GPL-2.0: [`licenses/GPL-2.0.txt`](licenses/GPL-2.0.txt).

## Herramientas de desarrollo

No forman parte del `index.html` distribuido:

- esbuild (MIT) — empaquetado.
- playwright-core (Apache-2.0) — pruebas de interfaz.

Sus licencias están en `node_modules` tras ejecutar `npm install`.
