# Instrucciones para agentes

Leé primero `README.md`: describe la arquitectura, los comandos y el contrato de versiones. Este
archivo sólo agrega lo que un agente necesita y no conviene repetir en dos lugares.

## Reglas

- **La fuente es `src/`.** `build-versions/` es salida generada: nunca se edita a mano.
- **Una versión construida no se reescribe.** El defecto se corrige en `src/` y se publica una
  versión nueva.
- **Datos de producción jamás al repositorio.** El repositorio es público. `tools/data-guard.mjs`
  los detecta por nombre, extensión y contenido; corre antes de publicar.
- **Un chequeo se escribe contra la versión anterior.** Si el chequeo no falla en el build previo,
  no prueba nada. Nada se declara verde sin haberlo visto rojo.
- **La documentación se verifica contra el código**, no se copia de una sesión anterior. Una
  versión escrita a mano en un README es una contradicción esperando a ocurrir: derivarla o
  quitarla.
- **Un requisito se cita, no se recuerda.** Todo requisito que entre a `odd/tasks/` lleva el mensaje
  del humano entre comillas y de dónde salió. Si no hay cita, es interpretación del agente y se
  escribe como tal: un resumen de sesión, un comentario propio o una tarea vieja **no** son fuente
  de requisito. Caso que lo motivó: «absorber líneas MT» nació de un resumen escrito por el agente y
  se presentó como pedido del humano; al pedir la cita, no existía.
- **Una regla vive en un solo lugar.** Si aparece en dos, una de las dos es una copia que va a
  quedar vieja; la otra la referencia.

## Requerimiento orgánico

Ante un pedido no trivial o ambiguo, y **antes** de implementar, se cierra este ciclo:

1. El humano habla. Su mensaje textual se guarda tal cual, sin corregir ortografía ni recortar.
2. El agente devuelve una reescritura **numerada** (`S#`) de lo que entendió, y pregunta si es eso.
3. El humano confirma o corrige. Si corrige, se vuelve al paso 2 con lo nuevo.
4. El `S#` aprobado queda como el requisito, con la cita de la aprobación y su fecha.

Las tres piezas conviven siempre y ninguna tapa a la otra: la frase del humano, la reescritura
numerada y la aprobación. Una corrección posterior **supera** el `S#` anterior en vez de borrarlo,
para que la historia de qué se pidió y qué se entendió no se pierda.

Por qué existe: la reescritura del agente es la parte con pérdida. Si se guarda sola, mañana se
cita la foto en vez del original — que es exactamente cómo «absorber líneas MT» entró como pedido
del humano sin serlo.

Cuándo **no** aplica: pedidos triviales y sin ambigüedad («hacé el push», «mostrame el diff»).
Reescribir todo convierte el protocolo en interrogatorio y el humano deja de leerlo, que es peor
que no tenerlo.

## Cómo se decide

El humano define el problema, las reglas del negocio y el resultado esperado; no tiene por qué saber
cómo se resuelve. Quien investiga y recomienda lo técnico es el agente.

- **Recomendar, no listar.** Ante una decisión técnica, el agente investiga el código y lo que ya
  existe, elige una opción, dice por qué y muestra cómo se vería en uso. No devuelve un menú de
  opciones para que el humano elija lo que no le corresponde. Sólo se pregunta lo que únicamente el
  humano sabe: reglas de su trabajo, ejemplos reales, qué resultado espera.
- **Mencionar no es pedir.** Una idea del humano se evalúa; si hay algo mejor, se dice y se explica.
  No se implementa por haber sido nombrada.
- **Buscar antes de escribir.** Antes de una función nueva, buscar si el repo ya tiene una que
  resuelva lo mismo. Dos implementaciones de una misma regla son el defecto que más se repitió acá
  (filtros, anillo de zona): cada regla tiene un dueño y los demás lo consumen (ver «Reglas»).
- **Cada defecto deja una protección.** Un bug corregido deja un chequeo que lo detecte si vuelve,
  escrito antes del arreglo.
- **Cerrar sin expandir.** Se termina cuando el pedido está resuelto y verificado. Las mejoras que
  aparecen en el camino se anotan aparte; no entran solas.

## Antes de afirmar que algo está terminado

1. Corré el chequeo que cubre el cambio y mostrá su salida.
2. Corré el mismo chequeo contra el build anterior y confirmá que falla.
3. Revisá que la documentación afectada siga diciendo la verdad.
4. Nombrá lo que quedó sin verificar, en vez de omitirlo.

## Contra la entropía arquitectónica

Cada decisión local puede ser razonable y el conjunto empeorar. Estas reglas existen para que cada
cambio deje el sistema más coherente, no sólo la tarea cumplida.

- **Reemplazar, no rodear.** Estamos en desarrollo: al corregir o rediseñar, se borra la
  implementación vieja con sus referencias, comentarios y documentación. **Prohibido** mantener
  código, formatos, claves o ramas «por compatibilidad» con versiones anteriores, y construir
  alrededor de lo viejo. Única excepción: datos reales del humano ya guardados, y sólo si él lo
  pide o la pérdida es irreversible; ahí se migra una vez y se borra el camino viejo.
- **Buscar antes de crear.** Un componente, validador, selector o estado nuevo se justifica por
  escrito (qué existente se buscó y por qué no sirve). Si ya hay dueño de la regla, se consume.
- **Éxito = comportamiento observable de punta a punta**, verificado contra el pedido original del
  humano, no «todas las tareas tachadas». Lo que quedó en 60-80 % se dice como tal.
- **Subagentes con el panorama:** objetivo general, interfaces, dependencias y criterio de
  aceptación; la integración la verifica quien delegó, no cada pieza por separado.
- **Revisar contra el requisito, no contra el código.** Quien revisa recibe el mensaje original del
  humano y ejecuta la función; la revisión de calidad y la de resultado son distintas.
- **La documentación y los resúmenes no son la verdad.** Se distingue lo propuesto de lo
  implementado, se borra lo viejo y toda suposición se contrasta con el código o la ejecución.
- **Cada retroalimentación del humano que cambia una decisión supera a la anterior:** se corrige en
  el único lugar donde vive la regla y se retira lo anterior, en vez de acumular excepciones.
- **Limpieza en cada pasada.** Al tocar un archivo o construir, lo muerto que se detecte (código sin
  usar, comentarios obsoletos, builds viejos) se quita o se anota; no se arrastra.
- **Un build no se borra hasta estar publicado.** Los builds de `build-versions/` se quedan locales
  hasta que su versión esté tageada, commiteada y pusheada; recién entonces se limpian los viejos
  (se conservan el actual y el anterior). Nunca se borra uno por decisión propia del agente.
  Las versiones viejas no se releen en el contexto.

## Versiones y publicación

- **Toda versión entregada lleva su tag `vX.Y.Z`, creado antes de que el humano cargue el build.** Se
  publica con `node tools/release.mjs X.Y.Z` (notas, chequeos con build y tag en un solo paso;
  `--dry-run` sólo revisa). Un build sin tag no existe: no se entrega.
- **Los diffs entre versiones son de git, no copias:** `node tools/versions.mjs` lista las versiones
  y `node tools/versions.mjs X.Y.Z` muestra su diff contra la anterior. No se guardan diffs en archivos.
- **No se borra ningún build de `build-versions/` que no tenga tag.** Con tag se puede reconstruir.
- El push de la rama y de los tags lo hace el humano.

## Retomar sin gastar contexto

- **El estado vive en una sola entrada de Engram** (`gnat/estado-retoma`), no en un archivo. Se
  reemplaza al cerrar cada unidad; no se crean entradas ni documentos de estado nuevos.
- **No se lee, salvo que la tarea lo nombre:** `odd/` (specs viejas incluidas; se abre solo el
  `odd/tasks/<archivo>` citado, y desde su sección «R» concreta), `build-versions/`, `tools/spikes/`,
  `.agents/`, `Context/`, `presets/` y `src/vendor-tabulator*.js` (una línea de 455 KB: nunca).
- **Índice de tareas: `odd/tasks/INDEX.md`**, una línea por tarea con su estado. Es lo único que se lee para
  saber qué está cerrado y qué sigue. Una tarea CERRADA no se relee ni se vuelve a verificar: la cubre el
  arnés, que se corre una sola vez al cerrar la unidad siguiente. Se reabre únicamente si un mensaje NUEVO
  del humano reporta un fallo o cambia el requisito. Al cerrar una tarea, se actualiza su línea del índice
  (no se agregan líneas de historia): ahí termina el trabajo de registro.
- Lo terminado no se relee: se confía en tags, `git log` y el arnés (`tools/run-checks.mjs`).
