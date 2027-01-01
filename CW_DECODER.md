# Decodificador Morse · `/decodificador-morse`

Lee CW desde el micrófono, una grabación o una señal de prueba. Todo ocurre en el
navegador: no se envía audio. Implementación propia con técnicas estándar.

## Piezas

- `src/utils/cwDecoder.js`: decodificador puro (sin DOM ni Web Audio).
- `src/utils/cwSignal.js`: generador de señal con ruido, QSB, QRM, deriva,
  impulsos y ritmo irregular. Lo usan la página y las pruebas.
- `src/utils/cwDecodeSession.js` y `src/workers/cwDecoder.worker.js`: sesión en un Worker.
- `src/utils/cwBrowser.js`: grafo de audio. Reutiliza `sstvCapture.worklet.js` y `micCapture.js`.
- `src/utils/cwHeardAudio.js`: últimos 10 minutos del micrófono, en memoria. «Guardar WAV»
  los descarga en cualquier momento, sin haberlo previsto ni parar la escucha: son las
  muestras que recibe el decodificador, a 16-24 kHz, sin filtro ni cambio de nivel.
- `src/pages/CwDecoder.jsx` y `src/styles/cw-decoder.css`.

## Método

1. **Diezmado** a unos 8 kHz.
2. **Blanker** opcional: busca el impulso en el residuo de una predicción lineal,
   así que no necesita conocer el tono y vale con audio ya recortado a 2,7 kHz.
   Lo borrado lleva peso 0 en los filtros; no se sustituye por ceros.
3. **Búsqueda de tono**: espectro de los últimos 5 s; se descartan portadoras
   fijas y cada candidato se decodifica desde los 12 s guardados. Se repite hasta
   que uno da evidencia de Morse; por eso no se pierde el principio.
4. **Banda base I/Q** a 1 kHz con seguimiento de la frecuencia por la fase.
5. **Banco de 25 velocidades** (5-50 WPM). Cada una tiene filtro adaptado (Hann de
   0,9 puntos), ruido por cuantil bajo, nivel local en ±5 puntos y un Viterbi de
   segmentos: punto, raya, hueco, pausa, silencio y portadora.
6. **Elección de velocidad**: evidencia acumulada penalizada por duraciones
   forzadas (`quality()`). La evidencia sola no sirve: con señal fuerte, una
   velocidad triple también lo cubre todo.
7. **Silenciador**: el silencio puntúa 0, luego la puntuación es la evidencia de
   que hay Morse. Por debajo de `OPEN_EVIDENCE` no se escribe nada.

El texto definitivo sale unos 15 puntos después (0,9 s a 20 WPM; 3,6 s a 5 WPM);
antes se enseña atenuado y puede cambiar. Una letra es dudosa si `conf < 0.4`.

## Pruebas

- `npm run test:cw`: banco sintético (unos 5 minutos) y página en jsdom, con el
  worklet y el Worker reales y Web Audio simulado.
- `npm run test:cw:browser`: página en Chrome, a 1200 y 500 px. Necesita poder
  lanzar `google-chrome`.

La S/R es la potencia del tono con la llave pulsada frente al ruido en 2500 Hz.

## Límites

- Una sola estación a la vez. Dos señales a menos de unos 50 Hz se mezclan.
- El umbral depende de la velocidad: unos −9 dB a 12 WPM, −6 dB a 20, −3 dB a 40-50.
- QSB de 20 dB más rápido que un segundo rompe letras.
- Los archivos se limitan a 150 MB y 30 minutos; de la escucha se conservan los últimos 10.
- En automático se ignoran señales 30 dB más flojas que la más fuerte de la banda; a mano, no.
- El tono manual se centra solo en la señal que haya a menos de 30 Hz.
- Con ruido solo puede escapar alguna letra suelta, sobre todo con sensibilidad alta.
- Las cifras son de señales sintéticas; no hay banco con grabaciones reales.
- Falta añadir `npm run test:cw` a `.github/workflows/deploy.yml` (lo hace el dueño).
