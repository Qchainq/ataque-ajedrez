# Ataque · Ajedrez táctico

Réplica manual de ajedrez con sugerencias de Stockfish, instalable como app en el iPhone y utilizable sin conexión después de la primera carga.

**Abrir la app:** <https://qchainq.github.io/ataque-ajedrez/>

## Instalar en el iPhone

1. Abre el enlace en **Safari**.
2. Pulsa **Compartir → Añadir a pantalla de inicio**.
3. Confirma **Ataque** y ábrela desde el icono.

Sigue siendo manual: cambias al icono de Ataque, anotas la jugada y vuelves. No lee la app del ajedrez ni se superpone a ella.

En el pie de la app aparece **Versión X.Y.Z · código de compilación** para comprobar que la actualización se aplicó.

![Barra fija de sugerencia en el iPhone](preview-iphone.png)

Por defecto juega a **máxima precisión**: usa la mejor jugada de Stockfish, con 2,5 s de análisis, sin sesgo de ataque. El modo agresivo es opcional y más arriesgado. Incluye detección de mates forzados y una barra fija en móvil para anotar y consultar sin perder de vista la sugerencia.

## Jugar contra la app

Al empezar una partida, elige quién mueve al rival: tú a mano, o la app en uno de sus tres niveles. También se puede cambiar a mitad de partida en Ajustes.

- **Principiante**: mira poco y comete errores a propósito.
- **Medio**: juega con sentido y castiga los fallos claros, pero a veces se equivoca.
- **Pro**: toda la fuerza de Stockfish, sin errores a propósito.

Contra la app no hay sugerencias automáticas: pide una pista cuando la necesites. Las pistas dan siempre la mejor jugada, sea cual sea el nivel del rival.

## Empezar desde una imagen

Si la partida ya está avanzada, pulsa **Desde imagen** y elige una captura del tablero. La app reconoce las piezas, marca en naranja las que no tiene claras y te deja corregirlas antes de empezar. La imagen se procesa en tu dispositivo: no se envía a ningún sitio.

- Funciona con capturas de tableros digitales vistos de frente. Conoce las piezas clásicas de Chess.com y las más comunes de Lichess; con otros diseños puede fallar más. No reconoce fotos de tableros físicos.
- Una imagen no dice a quién le toca, si aún se puede enrocar ni si hay captura al paso: confirma el turno y los enroques en esa pantalla.

## Desarrollo

El código fuente está en `src/` y las pruebas en `tests/`. El `index.html`, `sw.js`, `manifest.webmanifest` e `icons/` de la raíz los genera el build y son lo que publica GitHub Pages: no los edites a mano.

```bash
npm ci
npm run build      # regenera la app
npm run dev        # build + servidor en http://localhost:4173
npm run test:all   # todas las pruebas; las de interfaz necesitan Chrome
```

## Licencia

**GPL-3.0-or-later**, porque incorpora Stockfish y chessops. Consulta [LICENSE](LICENSE) y [THIRD_PARTY.md](THIRD_PARTY.md).
