# Falken's Maze

Blog y herramientas de Física Médica y Medicina Nuclear.

## Tecnologías

- **React 18** - interfaz web
- **Vite 8** - desarrollo y build
- **React Router** - navegación SPA
- **Firebase** - Firestore y autenticación
- **Chart.js** - gráficos
- **dicom-parser** y **dcmjs** - procesamiento DICOM
- **marked**, **highlight.js** y **KaTeX** - contenido técnico

## Instalación

Usa Node.js 24 LTS (también usado en CI).

```bash
npm install
```

## Desarrollo

```bash
npm run dev
```

Abre [http://localhost:5173](http://localhost:5173).

## Build

```bash
npm run build
```

Los archivos compilados se generan en `dist/`. La configuración de producción en `vercel.json` redirige las rutas a `index.html` para que React Router gestione la navegación.

## Herramientas clínicas y técnicas

| Ruta | Herramienta | Descripción |
| --- | --- | --- |
| `/convert-units` | Conversor Ci-Bq | Conversión entre unidades de actividad radiactiva. |
| `/decay-calculator` | Decay Calculator | Actividad residual mediante `A(t) = A0 · exp(-ln(2) · t / T1/2)`. |
| `/restricciones-lu177` | Restricciones Lu-177 | Estimación de restricciones dosimétricas para DOTA-TATE y PSMA-617. |
| `/uniformidad-gamma` | Uniformidad NEMA | Análisis de uniformidad intrínseca de gammacámara y comparación NEMA / Pylinac-IAEA. |
| `/centro-rotacion-spect` | Centro de rotación SPECT | NEMA NU 1-2007 §4.1, retroproyección 3D y validación ROC de límites locales. |
| `/pet-nema-fraccionamiento` | PET NEMA IQ | Preparación guiada del maniquí de esferas con actividades F-18 actualizadas en tiempo real y cronómetros operativos. |
| `/rtplan-compare` | Comparar RT Plans | Comparación de planes DICOM RT. |
| `/tg43-calculator` | Calculador TG-43 | Verificación de dosis HDR para Ir-192. |
| `/dosimetria-pelicula` | Dosimetría de película | Calibración EBT3, análisis multicanal de TIFF RGB de 48 bits y exportación DICOM RT Dose. |
| `/acr-qc` | ACR MRI QC | Análisis DICOM del maniquí ACR Medium. |
| `/blindajes` | Taller privado de blindajes | Plano local, calibración, dibujo, orientaciones y comparación CSN/NCRP en planta, sin blindaje y con blindaje declarado (ajustes de Archer de NCRP 147). Incluye TC, mamógrafo y telemando como equipos sin haz en planta (NCRP 147, solo secundaria). Acceso del propietario; sesión efímera. |
| `/lector` | Lector rápido | Lectura RSVP con persistencia local del progreso. |
| `/informe-tanques` | Tanques Lu-177 | Informe interactivo para residuos líquidos. |

El detalle técnico del nuevo módulo PET está en [PET_NEMA_FRACTIONATION.md](PET_NEMA_FRACTIONATION.md).

El [taller de blindajes](SHIELDING_WORKSHOP.md) prioriza la edición de la sala. Importa PDF, PNG o JPEG sin subirlos y conserva todo solo en memoria. Compara el kerma sin blindaje con el atenuado por las capas declaradas en paredes, puertas y ventanas, con los ajustes de Archer de NCRP 147 (tablas B.1, C.1 y A.1; figuras A.2 y A.3 para TC); calcula el espesor adicional que falta en cada punto para llegar a su objetivo de diseño P, pero no evalúa suelo, techo ni conformidad. Los equipos sin haz en planta (TC por el método DLP, mamógrafo y telemando) aportan solo la secundaria desde su posición, según NCRP 147. Pruebas: `npm run test:shielding` (incluye las de transmisión) y `npm run test:shielding:browser` (Chrome). `npm run dev:shielding` abre un servidor de desarrollo con el editor aislado para revisar su interfaz, sin Firebase; esa ruta de pruebas no se publica.

## Otras funciones

| Ruta | Función |
| --- | --- |
| `/` | Blog técnico con contenido Markdown. |
| `/quizzes` | Listado de quizzes públicos. |
| `/quiz-creator` | Creación de quizzes. |
| `/quiz/:quizId` | Quiz individual. |
| `/host/:quizId` y `/join` | Sesiones multijugador en tiempo real. |
| `/ptb` y `/ptb/:pasteId` | Secure Paste cifrado en el navegador. |
| `/sstv` | Estación SSTV (Robot 36/72, Martin M1/M2, Scottie S1/S2 y PD 120): recibe por micrófono o grabación con cascada espectral, enganche sin VIS y rescate post-recepción (inclinación/fase), y envía por el altavoz o como WAV, todo en el navegador. Pruebas: `npm run test:sstv`. |
| `/decodificador-morse` | Decodificador Morse (CW) por micrófono o grabación: tono y velocidad automáticos (5-50 WPM), cascada con sintonía, osciloscopio, borrado de impulsos, descarga en WAV de lo escuchado y señal de prueba, todo en el navegador. Pruebas: `npm run test:cw`. |

## Estructura

```text
src/
├── components/             # Layout, Sidebar y Topbar
├── pages/                  # Páginas y calculadoras
├── utils/                  # Algoritmos reutilizables
│   ├── dicomParser.js
│   ├── nemaAlgorithms.js
│   ├── petNemaFractionation.js
│   ├── rtPlanParser.js
│   └── rsvp.js
├── lib/
│   ├── acr-qc.js           # Módulo ACR MRI QC
│   └── brachy/             # Cálculos TG-43
├── styles/                 # CSS global y estilos por módulo
├── firebase.js             # Configuración Firebase
├── App.jsx                 # Router principal
└── main.jsx                # Entry point
public/
└── Informe-Tanques-Terminal.html  # Informe estático servido en /informe-tanques
```

## Firebase

Colecciones utilizadas:

- `BLOG` - entradas del blog.
- `QUIZZES` - definición de quizzes.
- `QUIZ_SESSIONS` - sesiones multijugador en tiempo real.
- `PASTES` - contenido cifrado de Secure Paste.
- `USER_LIMITS` - control de frecuencia de Secure Paste.

## Seguridad

El repositorio es público, pero GitHub Pages publica solo el artefacto `dist/`.
Ejecuta `npm run check:security` antes de desplegar para compilar y comprobar
que no se versionan ni publican reglas privadas, credenciales, hojas Excel o
exportaciones DICOM. Consulta [SECURITY.md](SECURITY.md) para desplegar las reglas
de Firestore por separado y revisar las limitaciones del hosting estático.

## Documentación

- [PET_NEMA_FRACTIONATION.md](PET_NEMA_FRACTIONATION.md) - cálculo y cronómetros de la prueba PET NEMA de calidad de imagen.
- [COR_NEMA_ANALYSIS.md](COR_NEMA_ANALYSIS.md) - método NEMA de centro de rotación, modelo 3D y validación de tolerancias.
- [SECURITY.md](SECURITY.md) - auditoría del artefacto público y despliegue privado de reglas de Firestore.
- [DICOM_MIGRATION.md](DICOM_MIGRATION.md) - migración de lectura DICOM.
- [TG43_IMPROVEMENTS.md](TG43_IMPROVEMENTS.md) - mejoras del calculador TG-43.
- [FILM_DOSIMETRY.md](FILM_DOSIMETRY.md) - protocolo de calibración, análisis multicanal y exportación RT Dose.
- [SSTV.md](SSTV.md) - modos, demodulación, sincronía y pruebas de la estación SSTV.
- [CW_DECODER.md](CW_DECODER.md) - método, pruebas y límites del decodificador Morse.

## Licencia

Proyecto personal de Física Médica.

<!-- Prueba de acceso de Gertru (2026-12-21): sin efecto en la web. -->

