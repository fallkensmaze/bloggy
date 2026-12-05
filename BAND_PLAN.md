# Plan de bandas 2 m / 70 cm (`/plan-bandas`)

Consulta rápida del plan de bandas IARU Región 1 / URE para 144–146 MHz y 430–440 MHz:
frecuencias de llamada FM y voz digital, SOTA, modos digitales (FT8, MSK144, JS8Call, Q65,
WSPR, APRS), canales símplex de 12,5 kHz con su estado y pares de repetidores RV/RU.

- Datos y lógica: `src/utils/bandPlan.js` (puro, frecuencias en hercios enteros).
- Página: `src/pages/BandPlan.jsx`, estilos en `src/styles/bandplan.css`.
- Pruebas: `npm run test:bandplan`.

## Canalización

`Vnn = 145,000 + nn × 12,5 kHz` (V40 = 145,500) y `Unnn = 430,000 + nnn × 12,5 kHz`
(U280 = 433,500). RVnn/RUnnn nombran el repetidor por su salida; desplazamiento −600 kHz
en 2 m y −1,6 MHz en 70 cm.

## Cambios respecto al resumen de partida (revisión de diciembre de 2026)

- **Salidas DV 145,575 / 145,5875**: caen dentro del segmento símplex IARU (145,206–145,5935),
  no en el de salidas de repetidores, que empieza en 145,5935. La suite lo comprueba.
- **JS8Call en 2 m**: 144,178 (lista de frecuencias de JS8Call), no 144,170. Marcado como uso habitual.
- **Q65 / JT65 EME en 2 m**: 144,116 y 144,120 son frecuencias habituales del software dentro del
  segmento EME/MGM 144,110–144,160, no asignaciones puntuales del plan.
- **432,500**: las copias recientes del plan IARU R1 lo listan como nueva frecuencia APRS; ya no se
  muestra como SSTV de banda estrecha.
- **WSPR 70 cm**: 432,300 (dial USB), en el segmento de banda estrecha. Se elimina
  «432,490–432,493», que no tiene respaldo.
- **SOTA en 70 cm «438,050 SOTA-U»**: eliminado; no aparece en ninguna fuente. SOTA no tiene canal oficial.
- **«Prohibida la FM 432–433»**: se expresa como «sin FM de voz» (segmento de banda estrecha y todos
  los modos) en lugar de una prohibición literal, que no se pudo confirmar en el texto del plan.

## Pendiente de verificar

Durante la revisión no se pudo descargar el VHF Managers Handbook (V10.03, febrero de 2026) ni el
plan de la URE: la red del entorno bloqueaba iaru-r1.org, ure.es y sus espejos. Solo hubo
fragmentos de búsqueda, que confirman 432,400–432,490 balizas, 433,400 SSTV, 433,450 llamada DV,
433,500 llamada FM, 430,400–430,575 enlaces digitales y 430,600–430,925 repetidores digitales
(URE). Hay que contrastar con el texto completo, sobre todo los límites exactos del segmento
digital de 2 m (144,794–144,9695), las subdivisiones URE de 438–440 MHz y el estatuto de 430–440
en el CNAF.
