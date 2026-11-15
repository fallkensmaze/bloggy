# Estación SSTV · `/sstv`

Página para recibir y enviar imágenes por televisión de barrido lento (SSTV)
con el audio del dispositivo. Recibe del micrófono (o de un cable desde el
receptor) y de grabaciones; envía por el altavoz (o un cable hacia el
transmisor) y como WAV. Todo ocurre en el navegador: no se sube ni se graba
nada. Las únicas preferencias guardadas en `localStorage` son el micrófono, el
modo, el ajuste de la imagen y el texto superpuesto.

La página **no controla el PTT** ni habla con ninguna emisora: solo produce
audio. Emitir por radio exige licencia de radioaficionado, una banda y modo
permitidos para la clase de licencia y la identificación con el indicativo.

## Modos (fase 1)

| Modo | VIS | Tamaño | Línea | Duración |
| --- | --- | --- | --- | --- |
| Robot 36 Color | 8 (byte con paridad 0x88) | 320×240 | 150 ms | 36,91 s |
| Martin M1 | 44 (0xAC) | 320×256 | 446,446 ms | 115,20 s |

- Píxel: 1500 Hz (negro) … 2300 Hz (blanco), `1500 + 800·v`.
- Cabecera: 300 ms a 1900 Hz, 10 ms a 1200 Hz, 300 ms a 1900 Hz, bit de inicio
  de 30 ms a 1200 Hz, 7 bits LSB primero (1 = 1100 Hz, 0 = 1300 Hz), paridad
  par y bit de parada a 1200 Hz: 0,91 s en total.
- Robot 36: sync 9 ms a 1200, porche 3 ms a 1500, Y 88 ms, separador 4,5 ms
  (1500 Hz en las líneas pares, que llevan R-Y; 2300 Hz en las impares, B-Y),
  porche 1,5 ms a 1900 y croma 44 ms (160 muestras). Y/R-Y/B-Y BT.601 de rango
  reducido; el croma de cada par de líneas es la media de 2 filas × 2 píxeles.
- Martin M1: sync 4,862 ms, porche 0,572 ms, y G, B, R de 146,432 ms cada uno
  separados por 0,572 ms a 1500 Hz.

Fuera de alcance por ahora: Scottie, Martin M2, Robot 72, PD, PTT/CAT y
corrección manual de la inclinación.

## Emisor (`encodeSstv`)

Síntesis FM de fase continua. Los límites de cada tramo salen del tiempo
acumulado exacto en coma flotante, sin redondear por tramo, así que una imagen
Martin de casi dos minutos no acumula deriva. `encodeWav` escribe PCM de 16
bits mono. En la página se codifica a la frecuencia de salida del navegador
para que ningún remuestreo toque los tonos; el WAV descargable va a 48 kHz.

## Receptor (`SstvReceiver`)

Un solo módulo puro (`src/utils/sstvModem.js`) que comparten el AudioWorklet,
la decodificación de archivos, la autoprueba de la página y las pruebas de Node.

1. **Discriminador.** Mezcla con un oscilador de 1700 Hz, FIR complejo paso
   bajo (sinc enventanado con Blackman, corte ≈1000 Hz, 1,5 ms: 73 tomas a
   48 kHz, 67 a 44,1 kHz) y frecuencia instantánea
   `arg(z[n]·conj(z[n−1]))·fs/2π + 1700`. El retardo de grupo, `(N−1)/2`
   muestras, se compensa al guardar en el búfer, de modo que un salto de tono
   aparece donde el emisor lo puso. El error en régimen estacionario entre 1100
   y 2300 Hz es inferior a 1 Hz (la prueba exige < 15 Hz). Una media móvil
   dejaba cientos de hercios de rizado por la imagen de 3400 Hz.
2. **Silencio.** Si la potencia del filtro cae por debajo de un umbral relativo
   al nivel reciente (o absoluto muy bajo), la muestra vale 0 («otro»): el
   silencio no se convierte en tonos aleatorios.
3. **Búfer.** Anillo `Float32Array` de 2^17 muestras (≈2,7 s a 48 kHz) con
   índices absolutos; la entrada se procesa en trozos de 2048 muestras, así que
   da igual el tamaño de bloque con que se alimente.
4. **Cabecera.** Bloques de 2 ms (media recortada) clasificados en L
   (1900 ± 200 Hz), B (900–1500 Hz) u otro. Hace falta ≥100 ms de L, un corte
   de 3 a 12 bloques B, ≥100 ms de L y la entrada en B (bit de inicio), con hasta
   2 bloques «otro» tolerados en las transiciones. La desintonía es la media del
   segundo líder menos 1900 Hz (acotada a ±150 Hz) y se resta a partir de ahí.
   El inicio se afina en el cruce de 1550 Hz. Los bits se leen en ±6 ms del
   centro; se exige bit de inicio y de parada, paridad par y un VIS conocido.
5. **Líneas.** La línea 0 empieza 300 ms después del bit de inicio. En cada
   línea se busca el flanco de subida del sync (cruce de 1350 Hz, desintonía
   restada, precedido por ≥60 % de un sync en la banda del sync y seguido por
   ≥60 % de 0,5 ms por encima) en `[esperado + sync − 6 ms, esperado + sync + 10 ms]`.
   El periodo y el origen de la línea salen de un ajuste por mínimos cuadrados
   sobre los últimos 16 flancos (con menos de 4, el nominal), y un flanco a más
   de 1,5 ms de la recta se descarta: el ruido no hace temblar las líneas y un
   error de reloj del 0,1 % se sigue hasta la última línea. Las posiciones de
   los píxeles dentro de la línea se escalan con el periodo medido. Si no hay
   flanco se usa el esperado; más de 12 seguidas → `lost` y fin incompleto.
6. **Píxeles.** Media recortada del 50 % central de la ventana de cada píxel,
   `v = (f − desintonía − 1500)/800`. Robot 36 decide R-Y/B-Y por el separador
   y emite las dos filas al llegar la línea impar (croma por vecino más
   cercano); Martin emite una fila por línea.

Eventos de `push()`: `start` (modo, tamaño, VIS, desintonía medida), `rows`
(`y0`, `y1` y una vista de `image`), `lost` y `end` (`complete`). El array de
eventos se reutiliza en cada llamada. `finish()` vacía el filtro con 0,2 s de
silencio y cierra como incompleta una imagen a medias.

El worklet no reserva memoria por bloque salvo al enviar filas: las agrupa y
las manda cada 250 ms (o al terminar la imagen) copiadas y transferidas.

## Pruebas (`npm run test:sstv`)

Un lienzo vacío no prueba nada: cada caso codifica una carta sintética
(degradados, formas, barras finas y una franja de colores puros) y exige
recuperarla. Valores fijados a mano, sin usar el decodificador: bytes VIS
(0x88 y 0xAC), duraciones (36,91 s y 115,20 s), frecuencias del emisor medidas
sobre las muestras (líder, corte, bits, sync 1200, porche 1500, negro 1500,
blanco 2300, separadores de Robot) y continuidad de fase. El filtro se verifica
con un barrido de tonos y un escalón.

Recepción: los dos modos a 48 y 44,1 kHz; bloques de 1, 37, 128, 4096 muestras
y el archivo entero (resultado idéntico); parches de colores puros y grises
(±3 por canal); ruido y silencio delante; ruido gaussiano moderado y SNR de
10 dB; desintonía ±60 y ±120 Hz; error de reloj del 0,1 %; desintonía y error
de reloj juntos; amplitud 0,01; señal recortada (×10 saturada); 1 s de
silencio en mitad de un Martin (reemplazando audio: resincroniza; insertado:
termina incompleta y la siguiente imagen se recibe); ruido puro y tonos sueltos
sin imagen; paridad errónea y VIS desconocido rechazados; dos imágenes
seguidas; cabecera cortada y transmisión cortada.

Con ruido, el error por píxel lo fija el discriminador, no el decodificador:
la prueba mide el suelo de ruido con una carta gris uniforme y exige que la
carta de prueba no lo supere más allá del error limpio (+20 %), y que las
medias de bloques de 8×8, donde el ruido se cancela, coincidan con el original.

## Pendiente

- Añadir `npm run test:sstv` a `.github/workflows/deploy.yml` (lo hace el
  propietario: los agentes no tocan `.github/`).
- Prueba real con micrófono y altavoz entre dos dispositivos y con una emisora.
