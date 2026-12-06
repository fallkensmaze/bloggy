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

1. **Discriminador.** Paso alto Butterworth de 2.º orden a 400 Hz (el FIR
   corto solo atenúa unos 16 dB el zumbido de red de 50 Hz, que tras la mezcla
   cae a 1650 Hz, y un móvil en una habitación recoge zumbido y retumbe), mezcla
   con un oscilador de 1700 Hz, FIR complejo paso
   bajo (sinc enventanado con Blackman, corte ≈1000 Hz, 1,5 ms: 73 tomas a
   48 kHz, 67 a 44,1 kHz) y frecuencia instantánea
   `arg(z[n]·conj(z[n−1]))·fs/2π + 1700`. El retardo de grupo, `(N−1)/2`
   muestras más 2 del paso alto (a 48 kHz; medido con escalones de tono), se
   compensa al guardar en el búfer, de modo que un salto de tono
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
   (1900 ± 200 Hz), B (900–1500 Hz) u otro, en un anillo de 512 ms. Un
   candidato a bit de inicio es el comienzo de una racha de dos bloques B
   precedida por un líder casi todo L: ≥ 70 % de los últimos 300 ms y ≥ 50 %
   de los 100 ms inmediatos. **El corte de 10 ms entre los dos líderes no se
   exige**: con el altavoz y el micrófono en una habitación, el eco lo emborrona
   y la cola de 1200 Hz salpica de bloques B y X el comienzo del segundo líder,
   y la versión anterior (líder, corte de 3–14 bloques B, líder, con reinicio
   tras 4 bloques sueltos) descartaba la cabecera entera. El historial no se
   borra con un candidato falso, así que uno dentro del líder (que rechaza el
   VIS) no tapa el bit de inicio real. Lo que rechaza una cabecera falsa son
   las comprobaciones del VIS. El inicio se afina en el cruce de 1550 Hz. Los
   bits se leen en ±10 ms del centro. Si el VIS no cuadra ahí, se vuelve a leer
   en la alineación que hace más decididos los bits (±12 ms en pasos de
   0,5 ms) y luego un bit antes (el eco del líder de 600 ms, o una muesca del
   eco en 1200 Hz, puede tapar el bit de inicio entero y la racha B empieza en
   el primer bit de datos); cada intento pasa las mismas comprobaciones.
   Por debajo del umbral de FM toda lectura se desplaza hacia el centro del
   filtro: `f_leída ≈ 1700 + g·(f + desintonía − 1700)` con una ganancia de
   contraste `g < 1` (a 0 dB, 1100 Hz se lee como ~1330). Por eso los bits se
   cortan en el punto medio de sus propias lecturas, y `g` y la desintonía
   salen del líder frente a la media de los bits ya decididos (sin ruido,
   `g = 1` y es la lectura de siempre). La decisión es blanda entre los VIS
   conocidos: puntuación de cada código con su paridad, como mucho un bit de
   distancia a la decisión dura y ese bit dudoso, y el segundo código claramente
   por detrás; si Robot 36 y Martin M1 (a dos bits) quedan cerca, deciden los
   sincronismos de las tres primeras líneas de cada modo, pero solo si la
   evidencia es clara (puntuación > −0,5 y 0,2 por encima de la del modo de
   los bits: con eco los sincronismos se pierden y ambos modos dan ≈ −1). Se
   exigen además el bit de parada a 1200 ± 500 Hz y el de inicio o el de
   parada a 1200 ± 250 Hz (el de inicio puede quedar tapado por el eco del
   líder), y bits de datos en 950–1450 Hz (ya
   corregidos con `g` y la desintonía). La desintonía se acota a ±150 Hz y se
   resta a partir de ahí; `g` corrige también el contraste de los píxeles. La
   imagen empieza a recibirse ~1,25 s después del bit de inicio (lo que tarda
   en llegar la tercera línea de Martin).
5. **Líneas.** La línea 0 empieza 300 ms después del bit de inicio. Cada
   muestra recibe una «sincronía» blanda `c = clamp((1350 − f)/150, −1, 1)`
   (desintonía restada): +1 en el sync de 1200 Hz, −1 en el porche y la imagen.
   El flanco de subida es donde la media de `c` en la duración de un sync antes
   de él es máxima (un filtro adaptado: el porche, ambiguo con ruido, no lo
   sesga; la versión «escalón», antes menos después, se retrasaba 2 ms a 3 dB)
   y solo vale si supera a la media del mismo tramo después en ≥ 0,6 (2 sin
   ruido, 0 de media con ruido solo). En la línea 0 el bit de parada previo
   también es de 1200 Hz, así que ahí se resta además el primer milisegundo
   tras el flanco. La posición fina es el cruce de 1350 Hz más cercano. Se
   busca en `[esperado + sync − 6 ms, esperado + sync + 10 ms]` hasta tener
   recta, y luego a ±1,5 ms de ella. El periodo y el origen de la línea salen
   de un ajuste por mínimos cuadrados sobre los últimos 16 flancos (con menos
   de 4, el nominal); con flancos ruidosos la pendiente se ata al periodo
   nominal como una creencia previa de ±0,05 % en el reloj frente a la
   dispersión de los flancos (`λ = σ²/σ_b²`, máximo 20 líneas²), de modo que
   pocos flancos con ruido no tuercen la imagen y con flancos limpios queda el
   ajuste libre. Con menos de 8 flancos repartidos en más del doble de líneas
   (sincronismos enterrados en eco que aparecen de vez en cuando) la pendiente
   es el periodo nominal y solo se ajusta el origen: cuatro flancos así
   inclinaban una imagen Robot 36 15 ms al final. Un flanco a más de 1,5 ms de la recta se descarta: el ruido no
   hace temblar las líneas y un error de reloj del 0,1 % se sigue hasta la
   última línea. Las posiciones de
   los píxeles dentro de la línea se escalan con el periodo medido. Si no hay
   flanco se usa el esperado; más de 12 seguidas → `lost` y fin incompleto,
   pero solo si la potencia de la línea ha caído por debajo de −13 dB de la
   medida durante el VIS: en una habitación el eco puede enterrar todos los
   sincronismos de 1200 Hz mientras la imagen sigue llegando, y entonces las
   líneas siguen al periodo ajustado o nominal hasta la última.
6. **Señal/ruido.** Por línea, los momentos de la envolvente tras el FIR
   (`M2 = E|z|²`, `M4 = E|z|⁴`, media móvil de ~3 líneas): con señal de
   envolvente constante S y ruido gaussiano complejo N, `S² = 2·M2² − M4` y
   `N = M2 − S`. Se pasa a SNR en una banda de audio de 3 kHz con ruido blanco
   (`× 2·Σh²·fs/6000`). Medida: error < 1 dB a 0–10 dB; por encima se queda
   corta (13–14 dB para 15 reales, 16–18 para 20) y una señal limpia da
   18–22 dB, porque las transiciones de frecuencia rizan la envolvente. Solo usa
   muestras de la propia línea: no depende del tamaño de bloque. `snrDb` del
   receptor (null si no recibe), el mensaje de nivel del worklet y el evento
   `end` (media de la imagen) la llevan; la página la muestra.
7. **Píxeles.** Media recortada de una ventana centrada en cada píxel,
   `v = (1700 + (f − 1700)/g − desintonía − 1500)/800`. La anchura depende de
   la SNR estimada: el 50 % central (como antes) a ≥ 16 dB, creciendo
   linealmente hasta 2 píxeles a ≤ 4 dB (`pixelWindow`). Con ruido, el error de
   cada píxel lo fija cuántas muestras se promedian, así que se cede nitidez
   solo cuando domina el ruido. Robot 36 decide R-Y/B-Y por el separador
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

Eco de habitación (altavoz → micrófono): sonido directo más una cola difusa
(una reflexión gaussiana cada ~0,5 ms que decae 60 dB en RT60 = 0,4 s) con
relación directo/reverberado de 0 dB, lo normal con un móvil a uno o dos metros
del altavoz. Exige la cabecera en el modo correcto en ≥ 12 de 16 salas por modo
(y nunca en el otro) y que una Robot 36 con los sincronismos enterrados llegue
completa a la línea 240 con la temporización a ±2 ms de la del emisor. Con eco
la imagen en sí se emborrona (el eco de píxeles y líneas anteriores se suma al
tono), así que se comprueba el tiempo, no los píxeles.

| Eco (RT60 0,4 s) | Cabecera antes | Cabecera después |
| --- | --- | --- |
| directo/reverberado +6 dB | 10/12 | 12/12 |
| 0 dB | 5/12 (6/16) | 11/12 (13/16) |
| −3 dB | 1–2/12 | 8/12 |

Antes, además, una imagen encontrada a 0 dB terminaba como `lost` en la línea
13 (Martin M1 en todas las salas probadas); ahora llega completa.

Banco de ruido (SNR en 3 kHz, 48 kHz): ruido blanco a 10, 6, 3 y 0 dB; una
«habitación» (nivel 0,05, ruido blanco a 10 dB, retumbe paso bajo de ~75 Hz
con σ 0,1 cuya cola llega a la banda, zumbido de 50 + 100 Hz por encima de la
señal y saturación suave); y nivel 0,05 a 6 dB cuantificado a 12 bits. Exige
imagen completa en el modo correcto, cotas de luma, RGB y bloques de 8×8
fijadas con margen sobre lo medido, y SNR estimada a ±1,5 dB. 0 dB solo se
imprime (decodifica en aproximadamente la mitad de las realizaciones de
ruido). También: nitidez sin ruido (barras de 2 px), zumbido y retumbe sin
imagen no producen nada, y `pixelWindow`.

Con ruido, el error por píxel lo fija el discriminador, no el decodificador:
la prueba mide el suelo de ruido con una carta gris uniforme y exige que la
carta de prueba no lo supere más allá del error limpio (+20 %), y que las
medias de bloques de 8×8, donde el ruido se cancela, coincidan con el original.

## Ruido: medidas antes y después

Error medio absoluto (0–255) de luma / media de R, G y B sobre la carta de
prueba, semilla 11, 48 kHz. «Antes» es el receptor de la fase 1 (media
recortada del 50 % central, primer cruce como sincronía, cabecera estricta).

| Caso | Robot 36 antes | Robot 36 después | Martin M1 antes | Martin M1 después |
| --- | --- | --- | --- | --- |
| Limpio | 1,14 / 2,79 | 1,31 / 3,11 | 0,39 / 0,45 | 0,46 / 0,53 |
| Blanco 10 dB | 28,1 / 44,6 | 23,7 / 37,8 | 17,4 / 25,1 | 11,4 / 16,5 |
| Blanco 6 dB | pierde la sincronía en la línea 23 | 31,8 / 49,9 | 26,0 / 37,3 | 14,1 / 20,2 |
| Blanco 3 dB | sin imagen | 40,9 / 63,3 | sin imagen | 20,9 / 29,2 |
| Blanco 0 dB | sin imagen | 53,8 / 81,7 (≈ la mitad de las veces) | sin imagen | 34,9 / 47,7 (≈ la mitad) |
| Habitación | sin imagen | 49,3 / 75,0 | sin imagen | 32,3 / 42,8 |
| Nivel 0,05, 6 dB, 12 bits | pierde la sincronía en la línea 23 | 31,8 / 49,9 | 26,0 / 37,3 | 14,1 / 20,2 |

Lo limpio empeora un poco por el paso alto (sigue muy por debajo de las cotas
de 3 y 2); la nitidez de barras de 2 px pasa de 59 a 57 % (Robot) y de 82 a
80 % (Martin). La decodificación va ~10 % más lenta (paso alto y ventanas más
anchas). El error medio favorece suavizar (la carta es casi toda degradados),
así que la ventana se limitó a 2 píxeles y la prueba de nitidez protege lo
limpio. El ruido de Robot 36 sigue siendo sobre todo de croma.

Probado y descartado (medido con el mismo banco):

- **Frecuencia del píxel como argumento de la suma de `z[n]·conj(z[n−1])`**
  (autocorrelación de retardo 1 ponderada por potencia). Tras el FIR el ruido
  está muy correlado entre muestras (ρ₁ ≈ 0,99), así que su término suma una
  parte real positiva que arrastra toda lectura hacia 1700 Hz: el contraste
  cae con la SNR y los bits del VIS se leían mal a 6 dB. Quitar ese sesgo con
  la potencia de ruido estimada dejaba errores de 7–9 sin ruido. La media
  recortada con ventana más ancha da lo mismo o mejor, sin sesgo, y sin las
  sumas prefijas de un anillo complejo.
- **Ventana de Hann** sobre la ventana del píxel: a igual nitidez, igual error
  que la ventana rectangular.
- **FIR más estrecho** (750–850 Hz): baja el ruido como ensanchar la ventana,
  pero a todas las SNR (pierde nitidez también limpio) y con la sincronía
  antigua rompía el seguimiento a 6 dB. La prueba fija además 73/67 tomas.
- **Corrección de contraste por línea con el sync** (ganancia medida en cada
  pulso de 1200 Hz): sin mejora medible a ≥ 3 dB y algo peor a 0 dB; se usa
  solo la `g` de la cabecera.
- Nada mezcla canales ni líneas: las mejoras son solo de estimación.

## Pendiente

- Añadir `npm run test:sstv` a `.github/workflows/deploy.yml` (lo hace el
  propietario: los agentes no tocan `.github/`).
- Con eco fuerte (≤ −3 dB directo/reverberado) la cabecera aún se pierde en
  una de cada tres salas, y la imagen recibida queda muy degradada: acercar
  el micrófono al altavoz (o usar un cable) mejora mucho más que el
  decodificador.
- Prueba real con micrófono y altavoz entre dos dispositivos y con una emisora,
  y comprobar la SNR estimada con grabaciones reales (el ruido real no es
  blanco ni gaussiano; con modulación de amplitud, la estimación se queda corta).
