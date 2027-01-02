# Taller temporal de blindajes

Primera versión de la herramienta React en `/blindajes`. Su objetivo es completar
un recorrido usable: abrir un plano, calibrarlo, dibujar la sala, colocar las
orientaciones de un equipo convencional y evaluar puntos con CSN y NCRP. Con las
capas declaradas en las barreras, el resultado con blindaje atenúa cada trayectoria
con los ajustes de Archer de NCRP 147 («Atenuación por barreras», más abajo).

## Acceso y sesión

`ShieldingPage.jsx` utiliza el login de Google y la identidad de propietario que
Bloggy ya conoce mediante `useAuthUser`. El editor solo se monta cuando `isAdmin`
está confirmado; una sesión en comprobación, ausente o de otra cuenta no lo abre.
El código distribuido por el sitio estático sigue siendo público: esta ruta no
incorpora un backend privado ni una colección de datos.

El plano, la escena, el historial de deshacer y los resultados viven en memoria
de la pestaña. No se envían a Firebase ni se guardan en `localStorage`,
`sessionStorage`, IndexedDB o archivos. Cerrar, recargar o abandonar el editor
pierde el trabajo. El login existente tiene su propio ciclo de sesión y no guarda
la escena. Cambiar datos o geometría invalida los resultados anteriores.

## Editor implementado

- PDF, PNG y JPEG locales, hasta 20 MiB; el PDF permite escoger una página.
  PDF.js y su worker se sirven con la aplicación; el archivo se decodifica en el
  navegador. Hay límites de dimensiones y rasterización en `shieldingFiles.js`.
- Plano como fondo con opacidad, giro de 90° antes de calibrar, zoom y desplazamiento.
- Calibración por dos puntos y longitud real en metros. Recalibrar cambia las
  coordenadas de toda la escena y puede deshacerse. El lienzo vacío ya usa metros.
- Sala rectangular o poligonal, paredes, puertas, ventanas, selección y tiradores,
  medidas, borrado, deshacer y rehacer.
- Varias configuraciones del mismo equipo: foco, dirección, apertura completa
  del haz, entrada del haz en el paciente y porcentaje de carga CSN.
- Equipos sin haz en planta (herramienta «Equipo sin haz en planta», tecla `T`):
  un único punto de posición para TC, mamógrafo, escopia, grafía con haz vertical
  o mesa con haz vertical. El tipo «Telemando · escopia + grafía vertical» crea los
  dos equipos en el mismo punto en un único paso de historial: un solo «Deshacer»
  los retira. No tienen foco, dirección, apertura ni porcentaje CSN. Véase
  «Equipos sin haz en planta: telemando, mamógrafo y TC (NCRP 147)».
- Parámetros NCRP iniciales editables: se puede calcular después de dibujar.
  El segundo clic de una orientación sitúa la entrada al paciente y la dirección;
  ambos se mueven juntos hasta usar «Mover entrada al paciente» por separado.
- Puntos de cálculo con ocupaciones CSN/NCRP independientes y comparación de
  resultados mediante un único botón.
- Blindaje declarado por capas (material y espesor en mm) en paredes, puertas y
  ventanas. «Añadir blindaje» en una sala añade la misma capa a todas sus paredes;
  editarla desde la sala cambia todas las copias que siguen agrupadas, y editar
  una pared concreta la separa del grupo para que una edición posterior de la sala
  no la sobrescriba. La herramienta «Barrera blindada» (B) dibuja una pared que
  nace con la capa elegida en el panel. El espesor empieza en blanco y nunca se
  supone. La lógica pura está en `shieldingBarriers.js`
  (`scripts/test-shielding-barriers.mjs`). Materiales: plomo, hormigón (2,4 g/cm³),
  ladrillo, yeso laminado, acero, vidrio plomado, vidrio sin plomo, madera y otro
  material. El vidrio plomado se declara en mm Pb (equivalencia certificada, NCRP 147,
  p. 20) y atenúa como el plomo de ese espesor. Ladrillo y «otro material» no tienen
  transmisión en NCRP 147: su resultado con blindaje queda pendiente.
- **El blindaje declarado atenúa el resultado con blindaje**, no el resultado sin
  blindaje, que sigue siendo la referencia y no cambia al declarar capas. Las reglas
  están en «Atenuación por barreras (NCRP 147, Archer)». Una puerta o ventana dibujada
  junto a una pared con capas la sustituye en su vano: cuentan solo sus propias capas
  y, sin ellas, el vano es sin blindaje.
- Resultados guiados: una lista indica qué falta para calcular (escala,
  orientación, punto) y si CSN tiene perfil; la barra inferior ofrece «Calcular»
  en cuanto hay orientación y punto. Tras calcular, el panel se desplaza a los
  resultados y cada punto muestra en el plano su total semanal NCRP/CSN, con blindaje
  si hay capas declaradas («blindaje pendiente» si el total con blindaje no puede
  calcularse). La etiqueta desaparece con cualquier cambio, igual que los resultados.

Las coordenadas de la escena son metros en planta; el eje Y de SVG crece hacia
abajo. El zoom modifica la vista, nunca las distancias físicas. El marcador de
dirección no es un receptor absorbente: el haz continúa más allá de él. Una pared
dibujada sin capas no atenúa ni hace desaparecer la primaria; con capas declaradas
solo atenúa el resultado con blindaje.

## Contrato de cálculo

`src/utils/shieldingCalculations.js` exporta `evaluateShielding(scene)`, sin React,
red, persistencia ni dependencias de terceros. Recibe la escena calibrada,
`csnTotalWorkload`, `configurations[]` y `points[]`. El panel de entrada está en
`src/components/shielding/ShieldingCalculationPanel.jsx`. La transmisión vive en
`shieldingTransmission.js`, también puro. Además del resultado sin blindaje, el
evaluador devuelve por método y punto un bloque `shielded` (véase «Salidas y validación»).

Para cada configuración `i` y punto `q`, se obtienen tres distancias en metros:
`d_fq` (foco–punto), `d_fp` (foco–paciente) y `d_pq` (paciente–punto).
`I_i(q)` vale uno cuando la proyección del punto está dentro del haz declarado,
incluido su borde, y cero cuando está fuera. Una geometría incompleta produce un
estado pendiente, nunca un cero supuesto. La entrada al paciente se sitúa al
dibujar y puede moverse por separado; debe pertenecer al haz.

### Valores iniciales NCRP

A petición del propietario, el taller precarga referencias numéricas seleccionadas
de NCRP 147 mediante `shieldingPresets.js`; el motor de cálculo sigue exigiendo
entradas explícitas y no sustituye campos borrados por valores supuestos.

- Inicio: radiología general, componente bucky mural; N = 120 pacientes/semana,
  Kp¹ = 2,3 y Ksec¹ = 0,0073 mGy/paciente a 1 m. Los puntos comienzan con T = 1.
- Otros perfiles: radiología general/otras direcciones, sala dedicada de tórax y
  tubo radiográfico de sala R&F. Los equipos sin haz en planta usan los perfiles de
  escopia del telemando, mamógrafo y TC por el método DLP, además de los tubos con
  haz vertical (grafía vertical de R&F y mesa vertical). Véase «Equipos sin haz en
  planta: telemando, mamógrafo y TC (NCRP 147)».
- Referencias: tablas 4.1 (ocupación), 4.3 (N de actividad media), 4.5 (primaria)
  y 4.7 (secundaria), páginas impresas 31, 40, 43 y 46–47. La secundaria incluye
  fuga y usa el mayor de los valores direccionales tabulados para ese perfil.

La apertura inicial es una hipótesis geométrica de la aplicación:
`2 atan(ancho / (2 distancia_referencia))`. Se usa el lado de 43 cm para tórax
y bucky mural, y un campo cuadrado equivalente de 1.000 cm² para los demás perfiles
de haz. No es una apertura universal prescrita por NCRP ni una dimensión deducida del
plano.
El perfil conserva su campo/espectro de referencia: el dibujo aporta posiciones,
no recalcula los coeficientes para otros tamaños de campo o distribuciones de kV.
No hay atenuación implícita por el paciente o el receptor.

Al añadir o eliminar orientaciones, las que mantienen N automático reciben
`N_típico / número_de_orientaciones_del_mismo_perfil`. Este reparto uniforme es
una elección inicial editable de la aplicación, no un factor U de NCRP. Bucky
y otras direcciones son componentes diferentes y cada uno usa N de la sala,
como explica §4.1.4. No se añade una segunda contribución «all barriers».

Editar N lo convierte en manual y lo conserva literalmente, incluso en blanco.
Las orientaciones automáticas siguen usando el número total de posiciones de
su perfil como divisor; los N manuales se suman tal como se han declarado. El
panel muestra la suma por perfil para revisar cargas personalizadas: con
entradas manuales la suma no tiene por qué coincidir con N típico. Cambiar el
porcentaje CSN no modifica N. Cambiar o restaurar un perfil restablece sus datos
NCRP y el reparto automático; conserva las posiciones y la apertura si se editó.

Los valores pueden cambiarse individualmente; editar Ksec¹ desactiva la
aceptación automática de la envolvente y exige revisar su aplicabilidad.
Los parámetros modificados se identifican como personalizados. El uso del
espacio carga T NCRP y admite un valor manual, sin modificar T CSN. Borrar
cualquier dato necesario vuelve a dejar el resultado pendiente. Cada cambio
invalida resultados y se puede deshacer o rehacer.

### Valores iniciales CSN 5.11

El selector «Valores iniciales CSN 5.11 · equipo completo» aparece en Equipo y
Resultados. Carga un escenario de radiografía convencional para todas las
orientaciones del mismo equipo, conservando geometría y datos NCRP. Puede
seleccionarse antes o después de dibujar. Los perfiles son escenarios alternativos,
no tres cargas que deban sumarse.

| Perfil | W (mA·min/semana) | G aproximado (mGy·m²/(mA·min)) | Qh (mA·min/h) |
| --- | ---: | ---: | ---: |
| Radiografía sin radioscopia, 100 kVp | 160 | 10 | 300 |
| Radiografía sin radioscopia, 125 kVp | 80 | 15 | 240 |
| Radiografía sin radioscopia, 150 kVp | 40 | 20 | 200 |

Fuente: CSN GS 5.11, octubre de 1990, páginas **impresas** 16–18, 21 y 23.
W procede de la tabla 2 y Qh de los ejemplos de la página 18. G es una lectura
gráfica redondeada de la figura 1 para wolframio, tensión constante y 2 mm Al.
La figura expresa Γ en mSv·m²/(mA·min): estos perfiles adoptan explícitamente
la equivalencia numérica aproximada mSv/mGy = 1 que la guía admite para
radiodiagnóstico en la página 18. No es una medición del rendimiento en kerma del
equipo ni una conversión a dosis efectiva; la UI y la procedencia lo indican.
No se extrapolan estos perfiles a TC, mamografía o radioscopia. Los equipos sin haz
en planta dejan el método CSN pendiente, con un mensaje explícito; véase
«Equipos sin haz en planta: telemando, mamógrafo y TC (NCRP 147)».

La fracción dispersa inicial es 0,002 para 400 cm² (p. 17). El campo real inicial
20 × 20 cm es una hipótesis editable de la aplicación; no se deduce del plano ni
modifica la apertura dibujada. Deben revisarse ambos datos para el campo real.
La fuga se calcula como `L = límite × f / Qh`, inicialmente con límite
1 mGy/h a 1 m y f = 1 conservador, sin reducción por tensión de diseño de la
carcasa. Qh, f y límite pueden editarse: se recalcula L; un campo borrado o
inválido deja L pendiente. Editar L directamente lo convierte en manual, como
indica el panel. Volver a editar Qh, f o límite reactiva la fórmula.

Seleccionar/restaurar el perfil carga W y los coeficientes de todas las
orientaciones. Inicia T CSN = 1 solo en puntos aún sin ocupación. Conserva
ocupaciones elegidas, porcentajes manuales y blancos introducidos manualmente.
Las orientaciones automáticas reciben 100/n por ciento; es una hipótesis inicial
de la aplicación, no U tabulado. Añadir o quitar orientaciones recalcula solo los
porcentajes automáticos; con porcentajes manuales se exige revisar la suma 100 %.
Los nuevos puntos y orientaciones heredan el perfil activo. Borrar cualquier
entrada necesaria deja CSN pendiente hasta editarla o restaurar expresamente el
perfil; el motor nunca rellena datos.

Cada perfil fija también la tensión de la comprobación Archer del resultado con
blindaje: 100, 125 o 150 kVp, según la fila de la tabla A.1 de NCRP 147. Ese campo
(«Tensión de la comprobación Archer (kVp)») se puede cambiar sin tocar W, G ni Qh.
Con datos manuales sin una tensión válida, solo el resultado CSN con blindaje queda
pendiente. La comprobación no usa los gráficos de transmisión de GS 5.11, que no
están implementados (véase «Atenuación por barreras»).

La ocupación CSN es independiente de NCRP: total 1, parcial 1/4 y ocasional 1/16
(p. 16). Los dos valores reducidos se ofrecen para público; para personal expuesto
se indica T = 1. Un uso desconocido comienza en 1 por decisión conservadora de
la aplicación. Esta distribución direccional no incorpora el mínimo U×T = 0,1
recomendado para el método de barreras con U tabulado: ese método sigue fuera
del alcance actual.

### CSN con distribución direccional declarada

Esta primera ruta adapta el término fuente a las orientaciones dibujadas. La
distribución sustituye al factor `U` tabulado: no se multiplican ambas cosas. No
implementa todavía la comparación con la política `U` tabulado de la Guía.

Por configuración se declara:

| Entrada | Significado y unidad |
| --- | --- |
| `usePercent` | Porcentaje de carga del equipo; todas las configuraciones suman 100 %. |
| `output_mGy_m2_per_mA_min` | Rendimiento primario `G`, normalizado a 1 m, en mGy·m²/(mA·min). |
| `scatter_fraction` | Fracción dispersa `a` para el área de referencia declarada. |
| `reference_field_area_cm2` | Área `S_ref` correspondiente a `a`, en cm². |
| `field_area_cm2` | Área real `S` sobre el paciente, en cm². |
| `largest_field_side_m` | Lado mayor del campo sobre el paciente, en metros. |
| `leakage_mGy_m2_per_mA_min` | Rendimiento efectivo de fuga `L`, en mGy·m²/(mA·min). |
| `provenance` | Referencia, fecha y condiciones de los valores introducidos. |

Con `W_total` en mA·min/semana y `T_CSN` propio del punto, las contribuciones
mostradas ya incluyen ocupación:

```text
W_i = W_total × usePercent_i / 100
K_primaria,i = T_CSN × I_i(q) × G_i × W_i / d_fq²
K_dispersa,i = T_CSN × G_i × W_i × a_i × (S_i / S_ref,i) / (d_fp² × d_pq²)
K_fuga,i = T_CSN × L_i × W_i / d_fq²
K_total = suma_i(K_primaria,i + K_dispersa,i + K_fuga,i)
```

La dispersión exige `d_pq > 5 × lado_mayor`, con desigualdad estricta. La fuga
efectiva debe incluir la corrección correspondiente a las condiciones de trabajo.
El motor no incorpora una corrección ni una conversión mSv→mGy implícitas;
la aproximación del perfil inicial se declara al cargarlo, como se explica arriba.
La normalización `a/S_ref` debe proceder de datos coherentes; el perfil CSN usa
0,002/400 cm² como se indica arriba. Las ecuaciones parten del anexo «Cálculo de blindajes», apartados
a.1 y a.2, de la [Guía CSN GS 05-11, octubre de 1990](https://www.csn.es/documents/10182/896572/GS%2005-11%20Aspectos%20t%C3%A9cnicos%20de%20seguridad%20y%20protecci%C3%B3n%20radiol%C3%B3gica%20de%20instalaciones%20m%C3%A9dicas%20de%20rayos%20X%20para%20diagn%C3%B3stico%20%28Octubre%201990%29).

### NCRP 147 por configuración

Entradas: `patients_per_week` (`N_i`), `primary_mGy_per_patient_at_1m` (`K¹_p,i`),
`secondary_mGy_per_patient_at_1m` (`K¹_sec,i`), perfil y procedencia. Las dos
constantes se expresan en mGy/paciente a 1 m y pertenecen al mismo perfil.
`N_i` corresponde solo a esa configuración; no se multiplica por `usePercent`.
Repetir un perfil de sala completa con todos sus pacientes en cada orientación
duplicaría la carga.

La secundaria integra dispersión y fuga. Los perfiles iniciales usan la envolvente
tabulada; un coeficiente secundario editado requiere confirmar su aplicabilidad
para las direcciones evaluadas. No se calcula ni suma otra fuga NCRP.

```text
d_sec = min(d_fq, d_pq)
K_primaria,i = T_NCRP × I_i(q) × K¹_p,i × N_i / d_fq²
K_secundaria,i = T_NCRP × K¹_sec,i × N_i / d_sec²
K_total = suma_i(K_primaria,i + K_secundaria,i)
```

Referencias: [NCRP Report 147, copia publicada por AAPM](https://www.aapm.org/pubs/protected_files/NCRP/NCRP_Report_147_AAPM.pdf),
§4.1.7.3, ecuación 4.4 y elección conservadora de distancia, página impresa 48;
apéndice B, ecuación B.6, página 127. El repositorio incluye solo las referencias
numéricas necesarias para los perfiles, con atribución; no redistribuye el informe.

### Equipos sin haz en planta: telemando, mamógrafo y TC (NCRP 147)

Un equipo sin haz en planta (`geometry: 'point'`, herramienta T) no tiene foco,
dirección, apertura ni entrada al paciente. Tiene una sola posición, `patient`: el
isocentro del TC, la unidad del mamógrafo o el paciente sobre la mesa del telemando.
Su haz primario no viaja en el plano, por una de dos razones que la interfaz indica:

- queda interceptado por el receptor de imagen o por el gantry (escopia, mamografía
  y TC; NCRP 147, pp. 41–42, 72, 86–87 y 95);
- es un haz vertical dirigido a la mesa y al suelo, como el de un tubo radiográfico
  sobre la mesa. Su primaria en el suelo no se evalúa en planta.

En ambos casos la primaria es un cero explícito y solo se evalúa la secundaria desde
la posición del equipo:

```text
d = distancia equipo–punto (única posición del equipo)
K_primaria = 0
K_secundaria,i = T_NCRP × K¹_sec,i × N_i / d²
K_secundaria,TC = T_NCRP × Σ_g (N_g × K¹_g) / d²
```

Con una sola posición, la distancia de la fuga (d_L) y la de la dispersión (d_S)
coinciden, así que la K¹sec integrada de la ecuación 4.4 es exacta para el plano.
Si no coincidieran, §4.1.7.3 (p. 48) permite usar la más corta; por eso los haces
usan min(d_fq, d_pq). El ejemplo de §5.4 (pp. 87–90) suma fuga y dispersión cada una
a su propia distancia.

| Perfil | N (pacientes/semana) | K¹sec a 1 m (mGy/paciente) | Fuente |
| --- | ---: | ---: | --- |
| Telemando / R&F · escopia (`rf-fluoroscopy`) | 20 (tabla 4.3, p. 40; ocupada 30) | 0,46 = fuga + avance/retrodispersión (tabla 4.7, p. 46); campo 730 cm² a 0,80 m, intensificador de 30,5 cm | primaria interceptada |
| Telemando / R&F · grafía con haz vertical (`rf-radiographic` como punto) | 25 (tabla 4.3) | 0,040 (tabla 4.7) | Kp¹ = 5,9 (tabla 4.5, p. 43) va al suelo y no se evalúa en planta |
| Radiología general · mesa, haz vertical (`rad-other` como punto) | 120 | 0,033 (tabla 4.7) | idem |
| Mamógrafo (`mammography`) | 80 (tabla 4.3; ocupada 160) | 0,036 a 1 m del isocentro, válido para todas las barreras en un examen de cuatro proyecciones (tabla 4.7 nota f, p. 47; §5.5, p. 92). La fila de la tabla 4.7 (4,9·10⁻² avance/retro) está referida a 1 m del tubo y del paciente. | primaria interceptada |

El tipo «Telemando · escopia + grafía vertical» crea en un mismo punto un equipo de
escopia («Escopia n») y otro de grafía con haz vertical («Grafía vertical n»), en un
solo clic y un solo paso de historial. Después son independientes: se arrastran y se
borran por separado. Dos telemandos reparten el N de cada perfil entre sus tubos: con
dos escopias cada una recibe 10 pacientes/semana, y con dos grafías verticales cada
una recibe 12,5. Una orientación horizontal de `rf-radiographic` (haz dibujado)
comparte el N de la grafía vertical, así que un telemando puede combinar escopia,
grafía vertical y grafía horizontal sin duplicar la carga.

Aplicabilidad. Los datos de escopia del R&F y el ejemplo de §5.4 suponen un tubo de
escopia bajo la mesa. Con el tubo sobre la mesa hay que revisar la K¹sec, porque la
dispersión hacia paredes y techo a la altura del operador puede ser mayor. La
herramienta sigue siendo plana. Con blindaje, el equipo atenúa solo su secundaria,
desde su posición hasta el punto; su primaria sigue siendo cero.

TC, método DLP (§5.6.1, pp. 96–100). Cada grupo (cabeza y cuerpo) tiene sus
exploraciones por semana, su DLP por exploración, κ, un factor de dispersión y la
fracción de exploraciones repetidas con contraste:

```text
K¹_g = factor_g × κ_g × DLP_g × (1 + f_contraste,g)     mGy por exploración a 1 m del isocentro
K_secundaria = T_NCRP × Σ_g (N_g × K¹_g) / d²            mGy/semana
```

κ_cabeza = 9·10⁻⁵ cm⁻¹ y κ_cuerpo = 3·10⁻⁴ cm⁻¹ (ecs. 5.5a y 5.5b, p. 96), medidas en
la periferia de los maniquíes FDA de 16 y 32 cm, con una pequeña componente de fuga.
El factor es 1 en cabeza (ec. 5.10a) y 1,2 en cuerpo (ec. 5.10b, p. 98), porque el DLP
de cuerpo se construye con el CTDI ponderado y el CTDI periférico es de unas dos veces
el central. NCRP supone que el 40 % de las exploraciones se repiten con contraste
(DLP × 1,4, p. 99), y la aplicación lo carga como valor inicial. Los DLP típicos de la
tabla 5.2 (p. 99) son 1.200 mGy·cm en cabeza y, de media, 550 mGy·cm en cuerpo.

El preajuste carga el ejemplo de NCRP (150 exploraciones de cuerpo y 30 de cabeza por
semana, pp. 99–100) como valores iniciales editables, no como la carga de ningún
centro. Editar κ o el factor de dispersión exige volver a confirmar la casilla de
envolvente; editar N, el DLP o la fracción con contraste no la exige. Cada grupo
necesita valores válidos aunque tenga cero exploraciones: un DLP vacío deja el
resultado pendiente.

En el plano, cada equipo es un marcador ámbar con halo discontinuo que radia en todas
direcciones; el TC lleva además un anillo de gantry. La insignia indica la modalidad
(TC, MG, RF o RX↓) y un contador numérico indica cuántos equipos comparten el punto.
Sobre un plano sin calibrar, la herramienta pide calibrar antes, como las demás
herramientas de dibujo, y la recalibración reescala su posición. Cada equipo recibe
el nombre de su tipo con el primer número libre (TC 1, Mamógrafo 1…). Cambiar el
tipo lo renombra solo mientras conserva ese nombre automático, para que los
resultados no llamen «TC 1» a un mamógrafo.

CSN. El método CSN no modela estos equipos: su resultado queda pendiente con un
mensaje explícito, y el panel lo explica cuando hay alguno. Si la escena solo tiene
equipos sin haz, CSN no pide carga total ni ocupación, porque no podría usarlas. Estos equipos no tienen
porcentaje de carga, así que no entran en la suma del 100 % de las orientaciones
dibujadas, que siguen repartiendo la carga entre ellas. El perfil CSN tampoco escribe
coeficientes en ellos, y los perfiles de radiografía de GS 5.11 no se extrapolan a
estos equipos.

Resultados. El detalle muestra la distancia secundaria desde el equipo y, en TC, la
contribución semanal de cada grupo. Un punto de cálculo situado sobre el equipo es
singular y deja el resultado pendiente. El total NCRP suma orientaciones y equipos; el
total CSN sigue pendiente mientras haya equipos sin haz en planta.

### Atenuación por barreras (NCRP 147, Archer)

El resultado con blindaje se calcula junto al resultado sin blindaje, que no cambia.
Cada contribución sin blindaje distinta de cero se multiplica por la transmisión B de
las capas que cruza su trayectoria recta. Una barrera sin capas no atenúa. Una puerta
o ventana sin capas sí cuenta cuando sustituye a una pared con capas (véase más abajo).

| Contribución | Trayectoria | Ajuste |
| --- | --- | --- |
| NCRP, primaria de haz dibujado | foco → punto, solo si el punto está en el haz | tabla B.1 |
| NCRP, secundaria de haz dibujado | foco → punto **y** paciente → punto; se toma la B mayor | tabla C.1 |
| NCRP, equipo sin haz en planta | equipo → punto; la primaria sigue siendo cero | tabla C.1, o figuras A.2 y A.3 en TC |
| CSN, primaria | foco → punto, solo si el punto está en el haz | tabla A.1 a la tensión del perfil |
| CSN, dispersión | paciente → punto | tabla A.1 a la tensión del perfil |
| CSN, fuga | foco → punto | exponencial con α de la tabla A.1 a 150 kVp |

```text
Archer (NCRP 147, ecuaciones A.2 y A.3, p. 117); x en mm, α y β en mm⁻¹, γ adimensional:
  B(x) = [(1 + β/α)·e^(αγx) − β/α]^(−1/γ)
  x(B) = ln{[B^(−γ) + β/α] / (1 + β/α)} / (αγ)

Fuga CSN (ecuación C.8, p. 139): B(x) = e^(−α·x), con α de la tabla A.1 a 150 kVp (p. 119).
```

Varias capas:

- Capas del mismo material: sus espesores se suman y se usa el ajuste de ese material.
  Dos capas de 50 mm de hormigón son un muro de 100 mm.
- Materiales distintos: NCRP 147 no da regla. Cada capa de un material que no es plomo
  se convierte en el espesor de plomo e con la misma B en la curva de plomo de su fila;
  la B de partida es la del propio material, limitada a su rango. Las capas de plomo
  cuentan tal cual. Los e se suman (E) y la B final es B_Pb(E). Es una práctica del
  propietario, no un método de NCRP.
- Las transmisiones no se multiplican. Ejemplo: 1 mm de plomo y 50 mm de hormigón con la
  fila «Rad Room (chest bucky)» de la tabla B.1 dan E = 1,556 mm Pb y B = 1,21·10⁻³; el
  producto de las dos B sería 1,38·10⁻⁴, unas 8,8 veces menor. Con un solo material la
  diferencia puede ser mucho mayor: 15 mm + 15 mm de acero con la fila «Rad Room (floor or
  other barriers)» de la tabla B.1 dan B = 1,7·10⁻⁶ frente a 1,3·10⁻⁸ del producto, unas
  136 veces, dentro del rango representado.

Rango representado. Cada ajuste solo vale dentro de las curvas dibujadas en NCRP 147
(nota a de la tabla C.1, p. 148); no se extrapola. Un espesor mayor que x_max se sustituye
por x_max, y una transmisión menor que T_min, por T_min. El resultado sigue completo y el
aviso aparece en «Notas del cálculo». Ambos límites son conservadores: dan menos espesor o
más transmisión. La suma de capas de materiales distintos se limita también al x_max del
plomo.

| Material | x_max (mm), B.1 / C.1 | T_min, B.1 / C.1 |
| --- | ---: | ---: |
| Plomo | 3 / 3 | 10⁻⁶ / 10⁻⁶ |
| Hormigón | 200 / 300 | 10⁻⁵ / 10⁻⁶ |
| Yeso laminado | 300 / 200 | 2·10⁻³ / 10⁻⁶ |
| Acero | 30 / 30 | 10⁻⁶ / 10⁻⁵ |
| Vidrio sin plomo | 200 / 200 | 10⁻⁵ / 10⁻⁵ |
| Madera | 200 / 200 | 10⁻³ / 10⁻³ |

La tabla A.1 (comprobación CSN) usa los límites de B.1, y la fuga, los de A.1 a 150 kVp,
que son los mismos. Las curvas de TC tienen plomo hasta 3 mm (T_min 10⁻⁴) y hormigón
hasta 300 mm (T_min 10⁻⁵). La madera de B.1 usa el rango de la figura C.7 (p. 146),
porque no hay figura primaria para madera. El límite de yeso de B.1, 2·10⁻³, es la marca
«2» del eje, situada por debajo de 10⁻².

Filas por perfil. Cada configuración guarda sus filas (`transmission_primary` y
`transmission_secondary`): cambiar o restaurar el perfil NCRP las escribe de nuevo, y
editar los coeficientes no las cambia.

| Perfil NCRP | Primaria (tabla B.1) | Secundaria (tabla C.1 o figuras) |
| --- | --- | --- |
| Radiología general · bucky mural | Rad Room (chest bucky) | Rad Room (chest bucky) |
| Radiología general · otras direcciones (y mesa con haz vertical) | Rad Room (floor or other barriers) | Rad Room (floor or other barriers) |
| Sala dedicada de tórax | Chest Room | Chest Room |
| Sala R&F · tubo radiográfico (y grafía con haz vertical) | Rad Tube (R&F room) | Rad Tube (R&F room) |
| Telemando / R&F · escopia | no aplica (primaria interceptada) | Fluoroscopy Tube (R&F room) |
| Mamógrafo | no aplica (primaria interceptada) | Mammography Room |
| TC · método DLP | no aplica (primaria interceptada) | TC 140 kVp (por defecto) o 120 kVp, figuras A.2 y A.3 |

Rad Room (todas las barreras) y la angiografía no se incorporan, porque ningún perfil las
usa. Solo se embeben los ajustes usados, cada uno con su tabla y página impresa; la
configuración muestra su fila en «Ajuste con blindaje».

Puertas y ventanas. Una puerta o ventana dibujada como segmento propio, junto a una pared,
la sustituye en su vano si sus cruces con la trayectoria están a no más de 0,20 m a lo
largo del rayo y las dos líneas forman no más de 10°. Entonces solo cuentan sus capas; sin
capas, el vano es sin blindaje. Si no se cumple la condición, cuentan la pared y el vano, y
se avisa si se cruzan en el mismo punto. Es un criterio de la aplicación, no de NCRP.

Quedan pendientes, con un mensaje explícito y sin tocar el resultado sin blindaje:

- espesor en blanco, cero, negativo o no numérico;
- ladrillo y «otro material»;
- TC detrás de yeso, acero, vidrio sin plomo o madera (NCRP 147 solo da curvas de plomo y
  hormigón);
- foco, entrada al paciente o equipo sobre una barrera con capas, o punto de cálculo sobre
  ella (NCRP 147 §4.1.2 lo sitúa al menos 0,3 m detrás);
- trayectoria por el extremo de una barrera con capas o a lo largo de ella, y puerta o
  ventana sin capas que el trayecto toca y que podría sustituir a una pared con capas;
- fila ausente o desconocida, o tensión de la comprobación CSN distinta de 100, 125 o
  150 kVp.

Avisos, que mantienen el número y aparecen en «Notas del cálculo»: espesor por encima de
x_max, transmisión por debajo de T_min, y dos barreras con capas que se cruzan en el mismo
punto del trayecto (sus capas se suman y conviene revisar el trazado).

No se aplican la atenuación del paciente ni la del receptor de imagen, el preblindaje x_pre
(tabla 4.6, p. 44), el suelo, el techo ni las alturas; el código los trata como omisiones
conservadoras.

Transcripción: las filas con β negativo (madera en Chest Room, en B.1 y C.1, y madera de
A.1 a 125 y 150 kVp) y el β de 1,8411 del mamógrafo (C.1, hormigón) se usan tal como se
imprimen. Las curvas de TC se leen de los recuadros de las figuras A.2 y A.3, con tres o
cuatro cifras significativas.

### Espesor necesario (dimensionamiento)

Con el resultado con blindaje completo, cada método calcula en cada punto el espesor
**adicional** de un material (`scene.sizingMaterial`, plomo al empezar) que lleva el total
semanal, con ocupación, hasta el objetivo de diseño P del punto. P nace en 0,02 mGy/semana
(zona no controlada, NCRP 147 §1.4.2, p. 5); se puede elegir 0,1 (controlada, §1.4.1, p. 4)
o escribir otro valor. El mismo Δx se supone en **todas** las trayectorias que llegan al
punto, sobre las capas ya declaradas: K(Δx) = Σ K_c·B_c(Δx) (ec. C.16), resuelta con la
interpolación de la ec. C.17 y bisección (`shieldingSizing.js`). Los ajustes son los de la
sección anterior y no se extrapola: si P no se alcanza dentro de x_max se indica, sin número.

La primaria NCRP puede declarar preblindaje por orientación (x_pre, tabla 4.6, p. 44:
receptor o lateral con mesa; ninguno al empezar). Solo interviene en el dimensionamiento,
nunca en el resultado con blindaje. Con materiales distintos en una trayectoria, el adicional
se combina sumando equivalentes en plomo: es práctica del propietario, no un método de NCRP.
El vidrio plomado se da en mm Pb equivalentes. Ladrillo y «otro» no se pueden dimensionar, y
el TC solo con plomo u hormigón.

La pantalla redondea el espesor hacia arriba a la centésima de milímetro y lista las barreras
cruzadas; avisa si alguna trayectoria no cruza ninguna barrera dibujada. Para CSN se usa el
mismo P en kerma en aire: es una comprobación, no el criterio en dosis de la Guía 5.11.

### Salidas y validación

Cada método devuelve contribuciones, detalle por orientación, errores y total
en mGy/semana **ponderado por su ocupación T**. No es dosis efectiva ni mSv.
La ausencia de un dato necesario deja el total del método pendiente. El otro
método puede seguir completo: no lo sustituye ni le presta valores.

Con blindaje, cada método añade un bloque `shielded` con la misma forma, por método y por
orientación: totales con blindaje, transmisión B de cada contribución, trayectorias
(barreras y capas cruzadas, equivalente en plomo y notas de puerta o ventana), errores y
avisos. El total con blindaje existe solo si el método sin blindaje está completo y cada
orientación tiene completa su parte con blindaje. Un error deja pendiente el resultado con
blindaje, nunca el sin blindaje; un aviso conserva el número. El estado global de la
evaluación sigue siendo el del resultado sin blindaje.

Se rechazan blancos, booleanos, números no finitos, distancias nulas,
ocupaciones fuera de `(0, 1]`, reparto CSN distinto de 100 % y desbordamientos
o subdesbordamientos que pudieran producir falsos ceros. Una configuración con
0 % CSN o cero pacientes NCRP aporta cero explícito solo a ese método.

## Límites de esta versión y trabajo pendiente

La comparación es **en planta**. El resultado con blindaje atenúa solo por las capas
declaradas y solo a lo largo de las trayectorias rectas de «Atenuación por barreras». No
modela alturas, suelo, techo ni atenuación del paciente o del receptor de imagen (salvo el
preblindaje declarado, solo al dimensionar); no fija límites regulatorios, conformidad o
prescripciones. La dirección declarada CSN no equivale al cálculo completo de la Guía
5.11, y su comprobación Archer no reproduce sus gráficos de transmisión.

Los coeficientes NCRP se inicializan con referencias publicadas y pueden editarse
durante la sesión. No son medidas del equipo del usuario. Los coeficientes CSN
pueden cargarse con sus propios perfiles y editarse independientemente. Las pruebas distinguen los oráculos
ficticios del motor de los valores bibliográficos de los perfiles iniciales.
No hay snapshots persistidos, cadenas de hashes o flujos de aprobación.

Los equipos sin haz en planta tienen límites propios: solo se evalúa su secundaria
desde la posición declarada, y la primaria se deja en cero. Tampoco están
implementados la ruta CTDI del §5.6 (ecuaciones 5.4 y 5.6, ejemplo 1, pp. 96–97), los
mapas de isodosis del fabricante (§5.6.2 no da fórmula de escalado), la autoprotección
del gantry, el suelo, el techo, las alturas ni las salas de angiografía. La transmisión de estos equipos sí se aplica con las filas
de la tabla C.1 y de las figuras A.2 y A.3 que usan los perfiles; el resto de esas tablas
no se transcribe.

Siguientes pasos técnicos, cuando se habiliten:

1. Completar geometría tridimensional y posiciones de mesa/bucky, con alturas y
   cobertura de suelo/techo verificables.
2. Incorporar datos completos con su aplicabilidad de tensión, espectro, material
   y perfil; conservar las diferencias entre CSN y NCRP y comparar `U` tabulado
   frente a distribución declarada.
3. Espesor necesario por barrera (hoy es un único Δx por punto para todas las trayectorias).
4. Gráficos de transmisión de GS 5.11 para la comprobación CSN; más distribuciones de
   carga (Rad Room con todas las barreras, angiografía); plomo acrílico, que NCRP 147 no
   ajusta.
5. Validar el dimensionamiento y las reglas de combinación de barreras con casos
   independientes revisados. Guardado/exportación requerirán una decisión de producto
   posterior: no forman parte de este taller temporal.

## Comprobaciones para mantener el módulo

```bash
npm run test:shielding
npm run test:shielding:browser
npm run build:web
```

Las pruebas de cálculo usan oráculos aritméticos ficticios, reparto de carga,
ausencia de datos, distancias singulares, régimen de dispersión, invariancia
geométrica y estabilidad numérica. Las pruebas de navegador cubren los flujos
del editor, cálculo NCRP directo, edición/restauración y pérdida del trabajo al
reiniciar. `test-shielding-presets.mjs` comprueba los perfiles con cálculos
independientes, reparto sin duplicación, ocupación y conservación de cambios.
`test-shielding-csn-presets.mjs` añade los tres escenarios CSN, el cálculo de
fuga, la independencia de métodos, blancos manuales y herencia del perfil.
La suite de navegador verifica selección, edición, restauración y ocupación CSN.
`test-shielding-modalities.mjs`, incluido en `npm run test:shielding`, fija la
aritmética de los equipos sin haz en planta, escrita a partir del informe y no obtenida
del propio motor: escopia, 20 × 0,46 / 2² = 2,3; mamografía, 80 × 0,036 / 1,5² = 1,28,
y el ejemplo de §5.5, 150 × 0,036 / 2,1² = 1,224, que NCRP imprime como 1,2 (p. 93);
TC, 5,124 a 3 m, que NCRP imprime como 5,2 al redondear antes cada K¹ por procedimiento
a 0,28 y 0,15 (p. 100). Fija también la ausencia de primaria, la distancia singular, la
pendiente CSN, el reparto de N entre los tubos del telemando y que los resultados NCRP
se mantienen al girar, trasladar y escalar la escena, y tras deshacer y rehacer. Las
pruebas de navegador `pointEquipmentRegression` y `pointEquipmentOnPlan` (en
`scripts/shielding-browser-checks.jsx`) cubren la herramienta T, el selector de perfiles
por geometría, el telemando compuesto y su deshacer, el arrastre y el borrado, los
grupos DLP, la pendiente CSN y la calibración y recalibración de la posición.
`test-shielding-transmission.mjs`, incluido en `npm run test:shielding`, fija los 82
ajustes embebidos (24 de B.1, 40 de C.1 con las 4 curvas de TC, y 18 de A.1) mediante un
hash SHA-256 de la tabla: un cambio exige repetir la comparación con las páginas impresas.
Comprueba además que B(0) = 1 y que B decrece estrictamente en todo el rango representado,
y reproduce ejemplos de NCRP 147 con esos ajustes: p. 73, 2,157 mm Pb (libro 2,2); p. 74,
0,4214 mm Pb (libro 0,42); p. 76, 106,97 mm de hormigón (libro 107); p. 79, 1,334 mm Pb (libro
1,3); p. 93, 9,93 mm de yeso y 40,84 mm de madera (libro 9,8 y 41); p. 100, 1,532 y 1,548 mm
Pb a 120 y 140 kVp (libro 1,5); p. 109, 1,656 mm Pb (libro 1,66). Incluye también los ocho
casos de la hoja de TC del propietario a 140 kVp, la suma de equivalentes frente al
producto, los límites x_max y T_min, la puerta que sustituye a la pared, las trayectorias
que tocan una barrera y la comprobación Archer de CSN, que no altera el resultado NCRP.
`scripts/shielding-browser-checks.jsx` añade las comprobaciones con blindaje en Chrome:
bucky tras 1 mm de plomo en la sala (primaria B.1 y secundaria C.1); 5 mm limitados a 3 mm,
con su aviso; espesor en blanco y ladrillo pendientes; hormigón de 100 mm por su equivalente
en plomo; vidrio plomado igual que el plomo; comprobación CSN a 100 y 125 kVp; TC con 2 mm de
plomo a 140 y 120 kVp; yeso pendiente para TC; puerta que sustituye a la pared; etiqueta del
plano, y deshacer y rehacer.

`test-shielding-sizing.mjs` comprueba el inverso de Archer con parámetros escritos desde las
tablas, la suma de varias contribuciones, el preblindaje, el objetivo P y los estados
pendiente y fuera de rango.

Pasarlas verifica este alcance
implementado; no valida un dimensionamiento frente a casos independientes revisados ni una
evaluación con suelo o techo.
