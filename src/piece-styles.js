/**
 * Siluetas de otros juegos de piezas, para reconocerlos en una captura. Las de
 * Ataque se calculan a partir de sus propios dibujos.
 *
 * Cada silueta mide 40 × 32 puntos, un bit por punto, en base64. No contienen
 * el dibujo original: sólo su contorno relleno, reducido.
 */
export const PIECE_STYLES = {
  // Piezas clásicas de Chess.com.
  neo: {
    p: 'AAB+AAAAAf+AAAAD/8AAAAP/wAAAA//gAAAH/+AAAAf/4AAAB//gAAAH/+AAAAP/wAAAA//AAAAD/8AAAAf/4AAAD//wAAAP//AAAA//8AAAB//gAAAB/4AAAAH/gAAAA//AAAAD/8AAAAf/4AAAH//4AAA///wAAH///gAA////AAD///8AAP///wAB////gAH///+AAf///4AB////gA==',
    n: 'AAHAAAAAAeAAAAAD/AAAAAP/gAAAB//AAAAP/+AAAB//8AAAH//4AAAf//wAAB///AAAP//+AAB///8AAP///wAB////AAH///8AA////4AD/5//gAP+P/+AAfx//4AAeP//AAAB//8AAAP//wAAA//+AAAH//4AAAf//gAAH///gAAf//+AAD///8AAP///wAA////AAD///8AAP///wA==',
    b: 'AAA8AAAAAH4AAAAA/wAAAAD/AAAAAP4AAAAA/AAAAAH5gAAAAfnAAAAD++AAAAfz4AAAD/fwAAAP9/AAAA/3+AAAD/f4AAAf9/wAAB/3/AAAH//8AAAf//wAAB///AAAH//4AAAP//gAAA//+AAAD//wAAAP//AAAAf/8AAAP//8AAB///8AAH///wAA////AAD///8AAP///wAA////AA==',
    r: 'AA7/cAAAfv9+AAB+/34AAH///gAAf//+AAB///4AAH///gAAf//+AAB///4AAD///AAAH//8AAAP//AAAA//8AAAD//wAAAP//AAAA//+AAAD//4AAAf//gAAB//+AAAH//4AAAf//gAAB//+AAAH//4AAAf//gAAH///gAA////AAD///8AAf///wAB////AAH///+AAf///4AB////AA==',
    q: 'AAfD4AAAB8PgAAAP5/AAAA/n8AAAD+fwAAAH4/AAAIfD4YAH5+Pn8A/35+fwD/fn5/AP9/fn8Af3/+/wA////+AB////gAD///+AAP///wAAf//+AAB///4AAH///gAAf//+AAA///4AAB///AAAH//8AAAf//gAAA//+AAAf//+AAB///4AAH///gAAf///AAB///8AAH///wAAf//+AA==',
    k: 'AAA8AAAAADwAAAAAPgAAAAH/gAAAAf+AAAAB/4AAAAH/gAAAAf+AAAAf//gAAP///wAB////gAP////AA////+AH////4Af////gB////+AH////4AP////gA////+AD////wAD///+AAP///wAAf///AAAf//gAAB//+AAAH//4AAA///wAAH///wAAf///AAB///8AAH///wAAf///AA==',
  },
};
