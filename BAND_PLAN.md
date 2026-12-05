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

## Fuentes y criterio (revisión de diciembre de 2026)

| Fuente | Fecha | Uso en la app |
|---|---|---|
| IARU R1, VHF Managers Handbook V10.03 | Febrero de 2026 | **Base**: segmentos, canalización y usos |
| URE, «Bandas atribuidas» (ure.es) | Contenido de 2018, editada en junio de 2024 | Lo nacional: atribución, potencias, prohibición de FM, subdivisión de 430–432 y 438–440 |
| PDF de la URE (2006, 2019) y planes sueltos de la IARU (2020–2021) | — | Superados; no se usan |

La URE es la sección española de la IARU y aplica el plan de la Región 1. Su página no se ha
actualizado desde 2018, por eso la canalización sigue el handbook de 2026. Los usos publicados solo
por la URE llevan `ure: true` (etiqueta «URE»); las frecuencias de software, `custom` («habitual»).

### Lo que cambia respecto a la página de la URE
- 2 m: 144,000–144,025 bajada de satélites (2700 Hz) y 144,025–144,100 CW. No se transmite por
  debajo de 144,0025.
- 2 m: 144,150–144,400 es un único segmento CW/SSB/MGM, y el segmento digital acaba en 144,9625.
- 2 m: 144,491–144,493 son balizas personales MGM (WSPR) y 145,375 es la llamada de voz digital.
- 70 cm: 432,000–432,400 es un único segmento de banda estrecha de 2700 Hz; 432,491–432,493 es MGM
  experimental; 432,500 es la nueva frecuencia APRS.
- 70 cm: repetidores de 433/434 cada 12,5 kHz (RU368–RU399, entradas 433,000–433,3875).
- 70 cm: **la ATV analógica no está permitida en 430–440 MHz desde 2021**. La DATV estrecha va en
  436–438 MHz, con prioridad de los satélites.
- 70 cm: pasarelas FM símplex a Internet en 433,950–434,050, y LoRa/datos hasta 125 kHz cerca de 434,000.

### Lo nacional que se mantiene (URE / CNAF)
- 2 m a título primario, 600 W; 70 cm a título primario compartido con radiolocalización e ICM, 300 W;
  hasta 1000 W para EME o MS fuera de entornos urbanos.
- Sin FM en 144,000–144,500 y 432,000–432,500. 433,050–434,790 es banda ICM.
- Repetidores españoles de 70 cm con −7,6 MHz: analógicos 438,650–439,425 / 431,050–431,825;
  digitales 438,200–438,525 / 430,600–430,925.
- Símplex de 70 cm cada 25 kHz (433,400–433,575), en lo que coinciden la URE y la IARU.

### Revisión externa (diciembre de 2026)
- Anchos en 70 cm: el handbook pone «No limit» en casi todas las filas y la URE fija 12 o 20 kHz.
  Se muestra el de la URE como norma nacional, con la nota «IARU: sin límite».
- 144,100–144,110: la fila del handbook dice CW y MGM, pero su nota a hace exclusiva la telegrafía
  hasta 144,110. Se explica en el segmento en lugar de mover el límite.
- Los topes de fila se muestran en 431,9875 y 432,9875, el último canal que cita el handbook, aunque
  la tabla rotula los bordes como 431,975 y 432,975.
