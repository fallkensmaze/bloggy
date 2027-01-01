# Estación SSTV · `/sstv`

Página para recibir y enviar imágenes por televisión de barrido lento (SSTV)
con el audio del dispositivo. Recibe del micrófono (o de un cable desde el
receptor) y de grabaciones; envía por el altavoz (o un cable hacia el
transmisor) y como WAV. Todo ocurre en el navegador: ni el audio ni las
imágenes salen del equipo; el búfer de rescate post-recepción vive únicamente
en memoria RAM mientras la pestaña está abierta.

La página **no controla el PTT** ni habla con ninguna emisora: solo produce
audio. Emitir por radio exige licencia de radioaficionado, una banda y modo
permitidos para la clase de licencia y la identificación con el indicativo.

## Modos soportados

| Modo | VIS (byte paridad) | Tamaño | Línea | Duración |
| --- | --- | --- | --- | --- |
| Robot 36 Color | 8 (`0x88`) | 320×240 | 150 ms | 36,91 s |
| Robot 72 Color | 12 (`0x0C`) | 320×240 | 300 ms | 72,91 s |
| Martin M1 | 44 (`0xAC`) | 320×256 | 446,446 ms | 115,20 s |
| Martin M2 | 40 (`0x28`) | 320×256 | 226,798 ms | 58,97 s |
| Scottie S1 | 60 (`0x3C`) | 320×256 | 428,220 ms (+ 9 ms sync inicial) | 110,54 s |
| Scottie S2 | 56 (`0xB8`) | 320×256 | 277,692 ms (+ 9 ms sync inicial) | 72,01 s |
| PD 120 (ISS) | 95 (`0x5F`) | 640×496 | 508,480 ms (2 filas/línea × 248) | 127,01 s |

- Píxel: 1500 Hz (negro) … 2300 Hz (blanco), `1500 + 800·v`.
- Cabecera VIS: 300 ms a 1900 Hz, 10 ms a 1200 Hz, 300 ms a 1900 Hz, bit de
  inicio de 30 ms a 1200 Hz, 7 bits LSB primero (1 = 1100 Hz, 0 = 1300 Hz),
  paridad par y bit de parada a 1200 Hz (0,91 s).
- **Robot 36 / 72**: Y/R-Y/B-Y BT.601 de rango reducido. Robot 36 alterna R-Y
  (separador 1500 Hz, líneas pares) y B-Y (2300 Hz, impares) en submuestreo
  2×2; Robot 72 envía Y (138 ms), R-Y (69 ms) y B-Y (69 ms) en cada línea.
- **Martin M1 / M2**: sync 4,862 ms, porche 0,572 ms y canales G, B, R
  separados por 0,572 ms a 1500 Hz.
- **Scottie S1 / S2**: pulso inicial único de 9 ms a 1200 Hz antes de la línea
  0, y en cada línea: sep 1,5 ms + G + sep 1,5 ms + B + **sync 9 ms a 1200 Hz**
  + porche 1,5 ms + R.
- **PD 120**: sync 20 ms a 1200 Hz, porche 2,08 ms y cuatro barridos de
  121,6 ms (`Y0`, `R-Y`, `B-Y`, `Y1`) para cada pareja de filas de 640 píxeles.

## Emisor (`encodeSstv`)

Síntesis FM de fase continua con límites de tramo calculados en coma flotante
acumulado exacto y rampa coseno final de 3 ms para evitar chasquidos. En
emisión por altavoz añade opcionalmente un preámbulo de despertar (`0,35 s`)
para abrir amplificadores Bluetooth, altavoces móviles en ahorro de energía y
VOX antes del líder VIS, codificando directamente a la frecuencia nativa de un
único `AudioContext`.

## Receptor (`SstvReceiver`)

Un solo módulo puro (`src/utils/sstvModem.js`) compartido por el Web Worker de recepción en vivo,
la decodificación de archivos, el rescate post-recepción y las pruebas de Node.

1. **Doble rama DSP (nitidez limpia + inmunidad acústica).**
   - **Rama ancha limpia**: paso alto Butterworth de 2.º orden a 400 Hz,
     mezcla a 1700 Hz y FIR complejo simétrico Blackman (corte ≈ 1000 Hz,
     1,5 ms: 73 tomas a 48 kHz, 67 a 44,1 kHz, calculado en la mitad de
     multiplicaciones por simetría) con retardo compensado al guardar `freq[]`.
     Mantiene intacta la modulación de barras de 2 px (≥ 54 % Robot 36, ≥ 77 %
     Martin M1) y error < 1 Hz entre 1100 y 2300 Hz.
   - **Rama paralela de FI acústica (`sig[]`)**: paso banda `820–2650 Hz` (dos
     biquads) seguido de un AGC RMS silábico (`140 Hz`) que elimina retumbe de
     sala/voz (`400–820 Hz`), armónicos altos, pendientes de respuesta de
     altavoz y bombeo de AGC/fading, conservando `rawPow` sin normalizar para
     la puerta de silencio y fin de transmisión.
2. **Anillo dinámico con `sampleRate`.** Potencia de dos de al menos ≥ 6 s
   (`2^18` a 48 kHz, `2^19` a 88,2/96 kHz, `2^20` a 192 kHz), evitando el
   desbordamiento circular que impedía decodificar en tarjetas a ≥ 88,2 kHz.
3. **Cabecera VIS inmune a 2.º armónico de micro-altavoz y líder recortado.**
   - Cola FIFO de candidatos VIS (`visQueue`) para que un falso candidato en el
     corte de 10 ms nunca bloquee el bit de inicio real, y aceptación de
     líderes truncados desde ~144 ms (cuando el micro o Bluetooth abre tarde).
   - Cuando un micro-altavoz atenúa < 1400 Hz y satura asimétricamente, el 2.º
     armónico de 1100–1200 Hz cae en 2200–2400 Hz. El receptor re-evalúa los
     bloques no-líder con un filtro estrecho de banda baja (`1200 ± 320 Hz`,
     3 ms, rechazo > 45 dB a 1900–2400 Hz) y lee los 8 bits VIS con
     **correladores FSK ortogonales con ventana Hann** (`1100 + off` vs
     `1300 + off`, exigiendo coherencia `≥ 0,25`).
   - La ganancia de contraste `g < 1` bajo umbral FM solo se activa si la SNR
     medida sobre el líder limpio es `< 9 dB`, evitando que el eco o los
     armónicos quemen el contraste o inventen una desintonía falsa.
4. **Sincronía, microcortes y enganche ciego sin VIS (`blindSync`).**
   - Al validar el VIS, engancha `lineStart` cuando ≥ 2 de los 3 primeros
     pulsos de sincronía coinciden en ≤ 1,5 ms (corrige deslizamientos de
     `+10..15 ms` del VIS bajo eco).
   - `findEdge` solo cree la lectura de la banda de 1200 Hz si contiene al menos
     el 20 % de la potencia (`SYNC_SHARE`): con ruido solo también lee ≈ 1200 Hz
     y cualquier zona clara parecía una sincronía.
   - Si los primeros flancos no concuerdan, busca con `syncContrast` los pulsos
     de las líneas 1 y 2 hasta un pulso entero antes: hay emisores que omiten el
     primer pulso de sincronía y adelantan así toda la imagen. Otros lo envían
     pero acortan la línea 0 (22 ms en una recepción PD 90 real): esa línea se
     dibuja desde la cabecera y su pulso no entra en el ajuste de las demás.
   - `fit` somete los últimos 16 pulsos a una votación antes de los mínimos
     cuadrados y deja fuera los que se apartan más de 3 ms de la recta que apoya
     la mayoría. Un solo pulso malo torcía las 16 líneas siguientes.
   - Con señal débil y sin enganche firme, `findCombEdge` desliza juntas las
     últimas líneas (hasta 6). Un reenganche se acepta solo si los pulsos
     destacan más en el sitio nuevo que en el previsto.
   - Si ocurre un microcorte de audio (*xrun* de 5–15 ms en móvil/Bluetooth) y
     se acumulan ≥ 4 fallos de sync, reabre la ventana a ±12 ms y exige dos
     aciertos coherentes consecutivos para reanclar la recta sin caminar por
     ruido.
   - Con `blindSync: true` (activo en micrófono y rescate) o `forceStart`, un
     **peine correlador en cuadratura a 1200 Hz** antes del discriminador
     detecta el periodo de línea y engancha transmisiones ya empezadas cuya
     cabecera VIS se perdió por completo.
5. **Estimación robusta de píxeles, SNR y croma.**
   - `robustMean`: mediana exacta + recorte `±2,2·IQR` ignorando muestras
     mudas (`f = 0`), inmune al sesgo asimétrico del batido de 2.º armónico.
   - Con `SNR < 16 dB` los píxeles salen del **seguidor de
     cresta** (`trackRidge`), que mira la línea entera antes de decidir: banda
     base a 1900 Hz con FIR de 5 ms (1300–2500 Hz) tomada **antes del AGC**,
     espectros de 4 ms cada 1 ms en pasos de 25 Hz con +6 dB de negro a blanco,
     camino de Viterbi con coste de salto acotado y discriminador residual a
     ±300 Hz de ese camino, promediado por potencia (`ridgeMean`). El
     discriminador simple seguía en cada instante lo más fuerte: cuando el
     blanco llega débil (altavoz pequeño y sala) saltaba al eco y pintaba negro.
   - Entre 16 y 28 dB los dibuja `cleanLine`. El discriminador simple admite todo
     lo que hay entre 700 y 2700 Hz, y el zumbido, las voces y sobre todo la cola
     que deja en la sala cada pulso de 1200 Hz baten con el tono y pintan franjas
     finas en las zonas lisas. Mide y resta el resto a 1200 Hz entre pulsos
     (±10 ms, nunca a través de uno) y demodula con un filtro más estrecho que
     sigue al tono (±600 Hz en PD 90, hasta ±950 Hz con píxeles más cortos). Por
     encima de 28 dB sigue el discriminador simple, el más nítido. Una línea llena
     de detalle fino se mide como 17 dB aunque la señal sea perfecta: si el pulso de
     sincronía, que siempre es un tono puro, está limpio (`cleanSync`), tampoco se
     usa `cleanLine`.
   - `measureSnr` se colapsa con un zumbido tan fuerte como el tono. Por debajo
     de −10 dB no se muestra (`shownSnrDb`, `end.snrDb = null`): no dice nada de
     la imagen.
   - `measureSnr` toma la mediana de `M4/M2²` en sub-bloques estacionarios de
     4 ms, manteniéndose precisa bajo fading lento (`±65 %`) y pendientes de
     altavoz.
   - En Robot 36, un acumulador de paridad con histéresis (`sepPol`) elimina
     las inversiones `R-Y / B-Y` bajo eco, combinado con interpolación lineal
     horizontal y filtro mediano vertical suave de 3 parejas a baja SNR.

## Navegador, cascada y rescate post-recepción

- **Protección estéreo y móvil (`sstvBrowser.js` + `sstvCapture.worklet.js`)**:
  `latencyHint: 'balanced'`, `voiceIsolation: false`, aviso explícito en UI si
  el SO mantiene activo `echoCancellation`, `noiseSuppression`,
  `autoGainControl` o `voiceIsolation`, y combinación estéreo adaptativa en el
  worklet (elige el canal activo o invierte fase si `R ≈ -L` para evitar la
  cancelación en cables TRRS).
- **Cascada espectral en vivo (`900–2600 Hz`)**: `AnalyserNode` en paralelo
  (sin salida a altavoz) con marcas en `1200`, `1500`, `1900` y `2300 Hz`,
  nivel en banda SSTV y lectura de frecuencia instantánea.
- **Rescate / Re-decodificación (`AudioRingRecorder` + `redecodeSstvAudio`)**:
  conserva en RAM los últimos 165 s recibidos por micrófono (o el último
  archivo abierto con `OfflineAudioContext` a 48 kHz) para ajustar **modo**,
  **instante de inicio**, **inclinación (*slant* en ppm)**, **fase horizontal
  (ms)** y **desintonía (Hz)**, o descargar el `.wav` recibido.
- **Inclinación automática (`estimateSstvSlant`)**: el receptor en vivo sigue
  el periodo con los últimos pulsos de sincronía; esta función mira la
  grabación entera de una vez. Discriminador FM muestreado cada ~0,1 ms →
  indicador de sincronía (+1 por debajo de 1350 Hz, −1 por encima, tolera
  ±100 Hz de desintonía) → contraste de un pulso frente a sus vecinos → fase
  óptima del pulso, módulo el periodo nominal, en tramos de ~1,2 s → ajuste
  por mínimos cuadrados recortados de la posición de sincronía frente al
  número de línea en la racha más larga de tramos coherentes. La pendiente es
  el periodo real; su diferencia con el nominal, en ppm, es el `slantPpm` del
  receptor. Con `Automático` prueba todos los modos y descarta el que tenga un
  segundo pulso igual de fuerte a media línea (Robot 36 oído como Robot 72).
  El botón del rescate rellena la inclinación, fija la pendiente
  (sin `lockSlant`: los pulsos siguen afinando la fase; fijarla arrancaría solo desde el VIS, ~0,5 ms tarde y 2 px desplazada), adelanta el inicio a 1,6 s antes de la imagen medida y
  re-decodifica. Es la misma idea que `CorrectSlant` de MMSSTV y la regresión
  de QSSTV (reimplementada, no copiada: ambos son GPL). Error ≤ 5 ppm en las
  pruebas con ±1500 ppm, ruido y eco de sala; devuelve `null` con ruido, un
  tono fijo o menos de 12 líneas. No corrige saltos (pérdida de muestras):
  usa solo la racha coherente más larga.

## Medidas en el banco de ruido y canal acústico (`npm run test:sstv`)

Error medio absoluto (0–255) de luma / media RGB (y bloques 8×8) sobre la carta
de prueba a 48 kHz, semilla 11:

| Caso | Robot 36 anterior | Robot 36 actual | Martin M1 anterior | Martin M1 actual |
| --- | --- | --- | --- | --- |
| Limpio | 1,31 / 3,11 | 1,39 / 3,27 | 0,46 / 0,53 | 0,52 / 0,61 |
| Blanco 10 dB | 23,7 / 37,8 (blk 7,15) | **18,0 / 24,6 (blk 4,88)** | 11,4 / 16,5 | **9,35 / 13,7** |
| Blanco 6 dB | 31,8 / 49,9 (blk 11,5) | **24,4 / 32,6 (blk 6,30)** | 14,1 / 20,2 | **12,2 / 17,5** |
| Blanco 3 dB | 40,9 / 63,3 (blk 18,2) | **32,4 / 43,0 (blk 9,49)** | 20,9 / 29,2 | **17,4 / 24,4** |
| Habitación (zumbido, retumbe, sat.) | 49,3 / 75,0 (blk 26,7) | **36,5 / 47,6 (blk 10,9)** | 32,3 / 42,8 (blk 20,9) | **20,3 / 28,1 (blk 9,53)** |
| Micro-altavoz 2.º armónico (`HPF 1450 + sat.`) | sin cabecera (0 %) | **11,0 / 16,9** | sin cabecera (0 %) | **7,8 / 9,5** |
| Tarjetas `88,2 / 96 kHz` | sin cabecera (0 %) | **1,38 / 3,25** | sin cabecera (0 %) | **0,52 / 0,61** |
| Eco de sala `0 dB` (cabeceras, 16 salas) | 13/16 | **14/16** | 13/16 | **14/16** |

Con el seguidor de cresta y la sincronía por contraste (luma / media RGB):
Robot 36 a 10, 6 y 3 dB 9,8 / 14,8, 13,4 / 19,5 y 17,4 / 24,9; Martin M1 5,6 / 7,8,
7,7 / 10,8 y 9,9 / 14,1; habitación 17,0 / 24,3 y 9,7 / 13,7.

El caso «altavoz pequeño, sala y zumbido» reproduce una recepción PD 90 real
(blanco 5,5 dB más débil que el negro, eco, zumbido de 520 Hz como el tono, voces
alrededor de 1200 Hz): luma 20,4 → 11,5 (PD 90), 37,1 → 11,7 (Martin M1, que
además perdía la sincronía hasta 68 ms) y 32,7 → 16,2 (Robot 36). En la grabación
real el desfase máximo de línea bajó de 91 a 0,7 ms. Un golpe o una voz más fuerte
que el tono sigue estropeando las líneas en que ocurre.

El caso «buena señal en una sala» reproduce otra recepción PD 90 real (19 dB, cola
de sincronía, ruido de 200–700 Hz): rizado en blanco 10,0 → 3,3 y en negro
6,8 → 4,3, a cambio de bajar las barras de 2 px del 74 al 65 %. Antes una señal de
15 dB se veía peor que una de 12 dB (PD 90, luma 12,7 frente a 6,4; ahora 5,0).
Queda sin corregir el eco corto de los cambios de tramo: unos píxeles de color en
el borde izquierdo cuando la sala devuelve el tono anterior con mucha fuerza.

## Pendiente

- Añadir `npm run test:sstv` a `.github/workflows/deploy.yml` (lo hace el
  propietario: los agentes no tocan `.github/`).

## Recepción en vivo y audio perdido

El AudioWorklet solo copia muestras; la decodificación va en un Web Worker
(`sstvDecoder.worker.js` → `sstvDecodeSession.js`), al que el audio llega por un
`MessagePort`. Si aun así se pierde audio, tras cuatro líneas sin sincronía el
receptor la busca en todo el periodo de línea y se vuelve a enganchar. Las líneas
del corte salen mal; las siguientes, no.
