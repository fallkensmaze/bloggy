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

## Fuentes

- URE, página «Bandas atribuidas» (https://www.ure.es/bandas-atribuidas/), secciones de 144 y 432 MHz.
- IARU Región 1, VHF Managers Handbook V10.03 (febrero de 2026), tablas de 144–146 y 430–440 MHz.

Donde difieren, el segmento lleva una nota. Las frecuencias de software (FT8, MSK144, JS8Call,
Q65/JT65, WSPR en 70 cm) no aparecen en ninguna de las dos fuentes y se marcan como `custom`.

## Correcciones al resumen de partida (comprobadas con la URE, diciembre de 2026)

- **FM prohibida**: en 144,000–144,500 y 432,000–432,500, no en 432–433. De 432,600 a 432,975 hay
  entradas de repetidor (25 kHz, +2 MHz).
- **Símplex de 70 cm cada 25 kHz** (433,400–433,575), según la URE y la IARU. U273, U275… son
  intermedios, no canales del plan.
- **Repetidores españoles de 70 cm**: analógicos con salida 438,650–439,425 y entrada
  431,050–431,825 (−7,6 MHz); digitales con salida 438,200–438,525 y entrada 430,600–430,925.
- **Salidas de repetidor en 2 m desde 145,575 (RV46)**, con entrada 144,975. Ya no son canales
  «solo DV»: el handbook V10.03 y la URE ponen el límite del símplex en 145,5625.
- **Segmento digital de 2 m**: 144,794–144,9695 (URE; el handbook pone 144,9625), con APRS en 144,800
  y pasarelas DV a Internet de 144,8125 a 144,8625.
- **WSPR en 2 m**: 144,491–144,493 son balizas personales MGM (URE: 144,4920 ± 500 Hz).
- **MGM en 2 m**: 144,170 es la llamada MGM alternativa de la URE; FT8 (144,174) y JS8Call (144,178)
  son costumbre de software. La llamada de meteor scatter MGM es 144,370.
- **Digital por excepción en 70 cm**: 434,450–434,575, no 434,5475.
- **433,800 APRS**: solo si no se puede usar 144,800. La alternativa oficial es 432,500.
- **SOTA**: sin canal oficial. El handbook pide no usar las frecuencias de llamada para actividades
  como SOTA. Se ha quitado «438,050 SOTA-U», que no aparece en ninguna fuente.
- **Atribución en España**: 2 m a título primario, 600 W; 70 cm a título primario compartido con
  radiolocalización e ICM, 300 W; 433,050–434,790 es banda ICM.

## Criterio: manda la URE

Si la página de la URE y el handbook IARU difieren, la app sigue a la URE y deja la diferencia en la
nota del segmento. Los usos que solo figuran en la IARU llevan la etiqueta «solo IARU»; las
frecuencias de software, «uso habitual». Por la URE:

- 2 m arranca con 144,000–144,110 CW/EME, a 500 Hz y con satélites en 144,0025–144,025. Siguen
  144,110–144,150, 144,150–144,180, 144,180–144,360 y 144,360–144,399.
- Las entradas y salidas de repetidor 433/434 van en canales de 25 kHz. Los canales intermedios
  RU369, RU371… se muestran atenuados.
- La llamada de voz digital 145,375 no aparece en la página de la URE. Se conserva porque está en el
  plan IARU y la URE no la contradice.
