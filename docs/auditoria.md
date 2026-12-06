# Integración, pruebas y auditoría

## 1. Aplicación integrada

| Módulo | Qué hace | Dónde |
|---|---|---|
| Autenticación | Registro, login, JWT de 30 días, rutas protegidas | `app/src/app/login`, `backend/src/Auth.php`, `Jwt.php` |
| Mapa y lugares | Mapa Leaflet, lugares por usuario guardados en MySQL | `app/src/app/home`, `backend/src/Places.php` |
| Seguimiento | Ubicación en segundo plano (servicio de Android) | `app/src/app/services/tracking.service.ts` |
| Notificaciones push | Llegada a un lugar y check-in, por Gotify (un usuario de Gotify por cuenta) | `backend/src/Location.php`, `Gotify.php` |
| Sensores | Brújula hacia un lugar (orientación absoluta, acelerómetro, giroscopio, vibración) | `app/src/app/sensors` |
| Reglas de contexto | Zona, conexión y batería deciden el comportamiento (R1, R2, R3) | `app/src/app/context` |
| Multimedia y CRUD | Foto de cada lugar (cámara o galería) y edición de nombre y radio | `app/src/app/services/photo.service.ts`, `backend/src/Places.php` |

Verificación de la integración (todo en verde):

| Comprobación | Comando | Resultado |
|---|---|---|
| Lint + formato | `cd app && npm run lint` | Sin errores |
| Pruebas unitarias (frontend) | `cd app && npm run test:unit` | 31 de 31 |
| Pruebas e2e (navegador) | `cd app && npm run test:e2e` | 11 de 11 |
| Compilación web | `cd app && npm run build` | Sin errores ni advertencias |
| Compilación Android | `cd app/android && .\gradlew.bat assembleDebug` | APK 3.0.0 de 9.1 MB, 11 plugins |
| Pruebas unitarias (backend) | `cd backend && php tests/unit.php` | 14 de 14 |
| Pruebas de integración (backend) | `cd backend && php tests/api.php` (con la API, MySQL y Gotify encendidos) | 42 de 42 |

## 2. Pruebas realizadas (98 automáticas)

### Frontend: unitarias (Vitest, 31)
- `compass.spec.ts` (7): rumbo a los cuatro puntos cardinales, caso real CDMX a Durango, diferencia de ángulos por el camino corto (350° a 10° = +20°), conversión alpha a rumbo, puntos cardinales, filtro que no gira de 359° a 0°.
- `rules.spec.ts` (9): seis escenarios de reglas, batería exactamente al 20 %, batería desconocida, detección de zona por radio.
- `api.service.spec.ts` (13): sesión y token, el login no envía token, 401 cierra sesión, 401 en login no la cierra, error sin red, respuesta 204, cola limitada a 50, envío de la cola en orden, cola parcial si falla a la mitad, cola borrada al cerrar sesión, editar lugar (PUT), subir foto, URL de la foto.
- `app.component.spec.ts`, `home.page.spec.ts` (2): los componentes se crean.

### Frontend: de extremo a extremo (Playwright, 11)
Navegador real con viewport de Pixel 7, ubicación simulada y API simulada con `page.route`:
redirección sin sesión (2), validación de contraseña sin llamar al servidor (2), error de login,
flujo completo con check-in en zona (R2), sin conexión con cola y reconexión (R1), simulación de batería baja (R3),
editar un lugar, rechazo de radio inválido y subida de una foto desde la galería (selector de archivos real).

### Backend: unitarias (14)
JWT (firma válida, otra clave, payload alterado, expirado, `alg: none`, basura), lector de `.env`,
validación de entradas, distancia de Haversine.

### Backend: integración (42)
Contra la API real con MySQL y Gotify: rutas y validaciones (400, 404, 422), registro duplicado (409),
login, acceso sin token o con token falso (401), aislamiento entre usuarios (no ver ni borrar lugares
ajenos), llegada única, histéresis del borde, lectura imprecisa ignorada, mensajes en Gotify solo para
su dueño, check-in lejos (403), con lectura imprecisa (403), dentro (200), en lugar ajeno (404),
registro con usuario huérfano en Gotify, editar lugar (campos, validación, ajeno), foto (subida, descarga como PNG,
archivo que no es imagen 415, base64 inválido 422, más de 4 MB 413, foto ajena 404, reemplazo y borrado de archivos), borrado.

### Manuales en dispositivo (Samsung SM-A515F)
Instalación por USB, permisos de ubicación, mapa, brújula con sensores reales, vibración, pantalla de
reglas, notificaciones de Gotify.

## 3. Errores encontrados y correcciones

Origen: **IA** = código generado con Claude Code; **Plantilla** = código del starter de Ionic;
**Previo** = commit `0d01517`, anterior al uso de Claude Code en este proyecto.

| # | Error | Origen | Cómo se detectó | Corrección |
|---|---|---|---|---|
| E01 | El toggle "En vivo" se quedaba encendido si fallaba el permiso de ubicación | Previo | Revisión de código | Se regresa el toggle a apagado si `startTracking()` falla |
| E02 | El círculo del radio se agregaba a un marcador con un cast forzado (`addTo(marker as unknown as L.LayerGroup)`) | IA | Revisión antes de ejecutar | `L.layerGroup([circulo, marcador])` |
| E03 | Una respuesta 204 enviaba el cuerpo `null` | IA | Revisión | `Http::json` termina sin cuerpo cuando el estado es 204 |
| E04 | Error de tipos: `'ondeviceorientationabsolute' in window` dejaba la rama `else` como `never` | IA | Compilador de TypeScript | Se guarda el nombre del evento en una variable |
| E05 | El permiso de sensores se pedía al abrir la pantalla; los navegadores lo exigen tras un toque y lo negaban siempre | IA | Prueba manual en Chrome | Botón "Permitir sensores" |
| E06 | Solo se escuchaba la orientación absoluta: sin datos en el simulador ni en equipos sin magnetómetro | IA | Prueba manual con DevTools | Se escuchan ambos eventos; el relativo queda como respaldo |
| E07 | Las letras de la brújula giraban con el dial y quedaban de cabeza | IA | Captura de pantalla | Contrarrotación con la variable CSS `--dial` |
| E08 | El check-in se rechazaba siempre: PHP en UTC y MySQL en hora local, 6 h de diferencia | IA | Prueba manual (error 403) | MySQL calcula `last_seen_at >= NOW() - INTERVAL 10 MINUTE` |
| E09 | IP de la PC fija: al cambiar de red la app no se conectaba | IA (diseño) | Prueba manual | En el navegador se usa el host de la página (`server-url.ts`) |
| E10 | La prueba e2e de la plantilla buscaba "Ready to create an app?" y nunca pasaba | Plantilla | Auditoría (ejecutar todas las pruebas) | Reescrita: 8 pruebas e2e reales |
| E11 | `npm run lint` fallaba por formato (Prettier) en 2 archivos | IA | Auditoría | Formateado; el lint oficial pasa |
| E12 | El check-in aceptaba una ubicación imprecisa (más de 100 m de error) | IA | Prueba de integración | Las lecturas imprecisas no actualizan la última ubicación |
| E13 | Si Gotify fallaba a la mitad del registro, quedaba un usuario huérfano y el correo no se podía volver a registrar (502) | IA | Prueba de integración | Compensación: se borra el usuario de Gotify si algo falla, y los huérfanos se limpian al registrar |
| E14 | Cerrar sesión no borraba la cola sin conexión: las ubicaciones se enviaban con la cuenta del siguiente usuario | IA | Prueba unitaria | `logout()` borra la cola |
| E15 | La cola sin conexión solo se enviaba al reconectar, no al abrir la app con internet | IA | Revisión de código | El efecto empieza en "sin conexión" para enviar lo pendiente al iniciar |
| E16 | Los botones de deslizar (Editar, Foto, Borrar) tenían el `aria-label` en el contenedor: el botón real no tenía nombre para lectores de pantalla | IA | Prueba e2e (no encontraba el botón por su rol) | Texto visible junto a cada ícono |
| E17 | En el teléfono las fotos no se veían (solo el texto alternativo): la app corría en `https://localhost` y las fotos venían de la API por `http`; el WebView las bloqueaba como "contenido mixto". No lo detectaron las pruebas e2e porque en el navegador la app corre en `http://localhost` | IA | Prueba manual en el teléfono + registro con `adb logcat` | Primero se probó `android.allowMixedContent`, que el WebView actual ignora para imágenes. Se resolvió con `server.androidScheme: 'http'` (localhost sigue siendo un contexto seguro) |

### Errores en el código de pruebas generado por IA
Las pruebas también se revisan: un falso positivo o un falso negativo engaña igual que un bug.

| # | Error | Corrección |
|---|---|---|
| T1 | En PHP, `NEAR + ['accuracy' => 150]` no sobrescribe la clave: el operador `+` conserva la del arreglo izquierdo. La prueba mandaba precisión 10 y "fallaba" por una razón falsa | `['accuracy' => 150] + NEAR` |
| T2 | Se reutilizaba el mismo `Response` falso en varias llamadas; su cuerpo solo se puede leer una vez | Un `Response` nuevo por llamada |
| T3 | Se buscaba `ion-button[aria-label=...]`, pero Ionic mueve el `aria-label` al botón interno | `getByRole('button', { name: ... })` |
| T4 | Tiempo de espera de 5 s: el servidor de desarrollo tarda más en compilar la página la primera vez | `expect.timeout` de 20 s en `playwright.config.ts` |
| T5 | `getByText('cada 50 m')` coincidía con dos elementos | Selector más preciso |
| T6 | PHP guarda en caché el resultado de `is_file()`: la prueba "veía" un archivo que la API ya había borrado | `clearstatcache()` antes de volver a comprobar |

### Hallazgos de la investigación (no eran bugs del proyecto)
- `@capacitor/motion` no tiene código nativo: solo escucha `deviceorientation` y `devicemotion`. En Android, `deviceorientation` es relativo, así que no sirve como brújula.
- La documentación de `@capacitor/motion` dice que alpha/beta/gamma de orientación están en "grados por segundo", pero son grados.
- `npx cap run android` falla en Windows ("gradlew no se reconoce"): se compila con `gradlew.bat` y se instala con `adb`.

## 4. Riesgos conocidos (no corregidos)
- El token JWT se guarda en `localStorage`: un XSS podría leerlo. Se mitiga porque Angular escapa el HTML y el popup del mapa usa `escapeHtml`.
- No hay límite de intentos en el login (fuerza bruta).
- La API y Gotify usan HTTP sin cifrar: aceptable solo en red local.
- El servidor solo es accesible en la misma red Wi-Fi; las redes escolares pueden aislar dispositivos.
