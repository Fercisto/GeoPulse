# Bitácora de desarrollo impulsado por IA

**Herramienta:** Claude Code (extensión de VS Code), modelo Claude de Anthropic.
**Forma de trabajo:** el desarrollador describe la tarea en lenguaje natural; la IA revisa el código,
propone un diseño, lo implementa, ejecuta compilaciones y pruebas, y reporta. El desarrollador decide,
prueba en el teléfono, corrige el rumbo y hace los commits.

Los commits se registran a nombre del desarrollador. El código generado con IA está identificado en
esta bitácora y en la tabla de errores de [auditoria.md](auditoria.md).

---

## 2026-11-10 y 2026-11-14: punto de partida (sin IA en este repositorio)

- `779e30b` Initial commit: plantilla de Ionic + Angular.
- `0d01517` Geolocalización con Leaflet y Capacitor: mapa, ubicación actual, seguimiento, lugares en
  `localStorage` y aviso al llegar. Es el código previo a la sesión con Claude Code.

## 2026-11-14: revisión del proyecto y compilación a Android

**Pedido:** "puedes verlo?" y luego "quiero compilarla a mi teléfono, con nombre de app propia".

**La IA:**
- Revisó el proyecto y reportó: faltaban las carpetas nativas, el `appId` era el de la plantilla
  (`io.ionic.starter`), el toggle "En vivo" se quedaba encendido si fallaba el permiso, el seguimiento
  impedía mover el mapa, y el GPS podía fallar con solo ubicación aproximada.
- Cambió el `appId` a `com.fercisto.geopulse`, agregó la plataforma Android y declaró los permisos de
  ubicación en el `AndroidManifest.xml`.
- Compiló el APK y lo instaló por USB.

**Problemas encontrados:**
- El teléfono aparecía como `unauthorized` en `adb`: se resolvió reiniciando el servidor de `adb`.
- `npx cap run android` fallaba en Windows ("gradlew no se reconoce"): se compiló con `gradlew.bat`
  y se instaló con `adb install`.

Commit: `1e9ebf1`.

## 2026-11-17: notificaciones push y backend

**Pedido:** entender las notificaciones push (con el comando de Gotify del profesor) y decidir si hacía
falta un backend. Después: "cuando se lleguen a ciertos puntos se mande una notificación", persistencia
por usuario, API en PHP y que funcione con la app cerrada.

**Decisiones del desarrollador:** PHP puro (sin framework), MySQL de Laragon y avisos con la app cerrada.

**La IA:**
- Explicó push contra pull y analizó opciones (enviar desde la app contra backend propio; con o sin login).
- Ejecutó el contenedor de Gotify y verificó su estado.
- Generó la API REST en PHP: registro y login con JWT (implementado sin librerías), CRUD de lugares,
  detección de llegada en el servidor con histéresis, y un usuario de Gotify por cuenta.
- En la app: pantalla de login, guardas de rutas, lugares en el servidor y seguimiento en segundo plano
  con `@capacitor-community/background-geolocation`, leyendo su documentación (`useLegacyBridge`,
  HTTP nativo, permiso de notificaciones).
- Probó el flujo completo con `curl` y borró el usuario de prueba.

**Correcciones pedidas por el desarrollador:**
- Configuración en `.env` en lugar de `config.php`.
- Sin emojis y sin espacios de alineación en el código.
- Separar el repositorio en `app/` y `backend/`.
- Confirmación de contraseña en el registro.

**Errores de la IA detectados en revisión:** círculo del radio agregado a un marcador con un cast
forzado (E02) y respuesta 204 con cuerpo (E03).

Commit: `269aa4e`. Se rehízo una vez para quitar un emoji del README y restaurar el título del mensaje.

## 2026-11-18: sensores (brújula)

**Pedido:** implementar al menos un sensor. La IA propuso varias opciones y el desarrollador eligió
"brújula hacia el lugar guardado + vibración".

**La IA:**
- Leyó el código de `@capacitor/motion` y encontró que no tiene código nativo y que, en Android,
  `deviceorientation` es relativo, así que no sirve como brújula. Se usó `deviceorientationabsolute`.
- Detectó un error en la documentación del plugin: dice "grados por segundo" donde son grados.
- Escribió las matemáticas de la brújula como funciones puras, con 7 pruebas.

**Errores encontrados al probar en Chrome DevTools:**
- El permiso se pedía sin un toque del usuario y siempre se negaba (E05).
- Solo se escuchaba el evento absoluto, así que no llegaban datos en el simulador (E06).
- Las letras del dial quedaban de cabeza (E07).

Commits: `9d603c5`, `3d7f835`.

## 2026-11-24: reglas de contexto

**Pedido:** reglas que cambien el comportamiento según el contexto.

**La IA:**
- Propuso tres variables (zona, conexión y batería) y tres reglas: R1 sin conexión, R2 check-in en zona,
  R3 ahorro de batería.
- Separó la decisión (función pura `evaluate`) de los efectos.
- Agregó una pantalla para ver y simular el contexto, 9 pruebas de escenarios y el diagrama de reglas.

**Problemas:**
- La red de la escuela bloqueaba `registry.npmjs.org`: se escribió el código sin compilar y se instaló
  después.
- El check-in se rechazaba siempre por la diferencia de zona horaria entre PHP (UTC) y MySQL (hora
  local) (E08).
- La IP de la PC cambiaba entre redes (E09): en el navegador la app pasó a usar el host de la página.

**Decisión del desarrollador:** mantener el check-in simple, sin historial de asistencia.

Commit: `4a363b6`.

## 2026-11-29: integración, pruebas y auditoría

**Pedido:** integración final, pruebas y auditoría del código generado con IA.

**La IA:**
- Ejecutó todo lo existente: lint, compilación, pruebas unitarias y e2e.
- Encontró que la prueba e2e de la plantilla nunca pasaba (E10) y que `npm run lint` fallaba por
  formato (E11).
- Escribió 60 pruebas nuevas:
  - unitarias del cliente de la API;
  - 8 e2e con Playwright y API simulada;
  - 14 unitarias del backend y 28 de integración contra la API real, con un mini framework en PHP
    porque Composer estaba bloqueado.
- Las pruebas encontraron cuatro errores reales: check-in con ubicación imprecisa (E12), usuario
  huérfano en Gotify que bloqueaba el registro (E13), fuga de la cola offline entre cuentas (E14) y
  la cola que no se enviaba al abrir la app (E15).

**Errores de la IA en sus propias pruebas:**
- `NEAR + ['accuracy' => 150]` en PHP no sobrescribe la clave (T1).
- Reutilizar un `Response` falso cuyo cuerpo solo se lee una vez (T2).
- Selector por `aria-label` en `ion-button` (T3).
- Tiempo de espera insuficiente para el servidor de desarrollo (T4).
- Texto ambiguo en un selector (T5).

Commit: `840a2a1`.

## 2026-12-05: versión 3.0 (entrega final)

**Pedido:** revisar los requisitos de la entrega final y completar lo que faltara.

**La IA:**
- Comparó los 22 requisitos con el proyecto. Faltaban multimedia, el Update del CRUD, el README técnico,
  el diagrama de arquitectura, esta bitácora y la versión 3.0.
- Multimedia: foto de cada lugar con `@capacitor/camera` (cámara o galería) y `@capacitor/filesystem`.
  - Leyó la documentación del plugin y usó la API nueva (`takePhoto`, `chooseFromGallery`), porque
    `getPhoto` está obsoleto.
  - Manejo de permiso de cámara y de los códigos de error (cancelado, permiso denegado, sin cámara).
  - En el servidor: validación del contenido real de la imagen, límite de 4 MB y nombres aleatorios.
    Se borra el archivo al reemplazar la foto o borrar el lugar.
- CRUD: `PUT /places/{id}` para editar nombre y radio, con validación en la app y en el servidor.
- 29 pruebas nuevas, entre ellas una e2e que sube una foto con el selector de archivos real.
- Versión 3.0.0 en `package.json` y en Android (`versionCode 3`).
- Documentación: README técnico, arquitectura y esta bitácora.

**Errores encontrados por las pruebas:**
- Accesibilidad: los botones de deslizar tenían el `aria-label` en el contenedor y el botón real
  quedaba sin nombre (E16). Se reemplazó por texto visible.
- Error de la IA en una prueba: PHP guardaba en caché el resultado de `is_file()` y la prueba "veía"
  un archivo ya borrado (T6). Se corrigió con `clearstatcache()`.

**Error encontrado por el desarrollador en el teléfono:** la foto no se veía, solo su texto
alternativo (E17). Con `adb logcat` la IA confirmó que el WebView la bloqueaba como "contenido
mixto": la app corría en `https://localhost` y la foto venía de la API por `http`. La primera
corrección propuesta (`allowMixedContent`) no funcionó con el WebView actual; se verificó en el
APK instalado y en el código de Capacitor antes de descartarla. La solución fue servir la app en
`http://localhost` (`server.androidScheme`). Las pruebas e2e no lo detectaron porque en el
navegador la app ya corre en `http`: la prueba en el dispositivo real sigue siendo necesaria.

---

## Lecciones

1. **La IA acelera, pero no sustituye la verificación.** Los errores más graves (E08, E13, E14, E17) se veían
   correctos en el código y solo aparecieron al probar.
2. **Las pruebas generadas por IA también se revisan.** Seis veces la prueba estaba mal y no la app.
   Una prueba mal hecha puede ocultar un error o inventar uno.
3. **Leer la documentación real** del plugin evitó usar APIs obsoletas y encontró comportamientos no
   obvios: la orientación relativa en Android y la API nueva de la cámara.
4. **El desarrollador mantiene las decisiones:** tecnología (PHP puro), estilo (sin emojis ni
   alineación), estructura del repositorio y alcance de cada función.
