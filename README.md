# GeoPulse 3.0

App móvil **consciente del contexto**: guardas lugares en un mapa y te avisa con una notificación push
cuando llegas a uno, incluso con la app en segundo plano. Incluye brújula hacia tus lugares, fotos por
lugar, modo sin conexión y reglas que cambian su comportamiento según la zona, la conexión y la batería.

```
app/      App móvil: Ionic 9 + Angular 22 + TypeScript + Capacitor 8 (Android)
backend/  API REST en PHP 8 + MySQL 8; notificaciones push con Gotify
docs/     Arquitectura, reglas de contexto, auditoría y bitácora de IA
```

## Funciones y requisitos

| Requisito | Implementación | Dónde |
|---|---|---|
| Ionic + Angular + TypeScript | Componentes standalone, signals, control flow (`@if`, `@for`) | `app/` |
| Navegación | Login, Principal, Brújula y Reglas; rutas protegidas con guardas | `app/src/app/app.routes.ts` |
| Persistencia local | Sesión (JWT), cola de ubicaciones sin conexión, estado del seguimiento (`localStorage`) | `api.service.ts`, `tracking.service.ts` |
| CRUD | Lugares: crear, listar, editar (nombre y radio) y borrar | `home.page.ts`, `backend/src/Places.php` |
| Cliente-servidor + API REST | API PHP con JSON y JWT; 13 endpoints | `backend/` |
| Base de datos remota | MySQL: `users`, `places`, `arrivals` | `backend/database/schema.sql` |
| Trabajo offline | Regla R1: se desactivan las acciones que usan el servidor y las ubicaciones se encolan | `context/rules.ts`, `api.service.ts` |
| Recuperación de conexión | Al volver internet, la cola se envía en orden (y también al abrir la app) | `home.page.ts` |
| Multimedia | Foto de cada lugar con la cámara o la galería; miniatura en la lista y en el mapa | `photo.service.ts`, `Places.php` |
| Geolocalización | GPS, mapa Leaflet, seguimiento en segundo plano (servicio de Android) | `tracking.service.ts`, `location.service.ts` |
| Sensores | Brújula: orientación absoluta (magnetómetro), acelerómetro, giroscopio y vibración | `app/src/app/sensors` |
| Comportamiento según el contexto | Reglas R1 (sin conexión), R2 (check-in en zona) y R3 (ahorro de batería) | `app/src/app/context` |
| Manejo de permisos | Ubicación, ubicación en segundo plano, notificaciones, cámara y sensores de movimiento; mensajes cuando se niegan | ver [Permisos](#permisos) |
| Manejo de errores | Mensajes claros para GPS apagado, permiso denegado, sin red, sesión expirada (401) y validaciones (422) | ver [Errores](#manejo-de-errores) |
| Notificaciones push | Aviso de llegada y check-in por Gotify, con la app cerrada | `backend/src/Gotify.php` |

## Arquitectura

```mermaid
flowchart LR
    A["App Ionic<br/>(Android / navegador)"] -- "HTTP + JSON + JWT" --> B["API REST PHP"]
    B --> C[("MySQL")]
    B --> D["Gotify (Docker)"]
    D -- "push" --> E["App Gotify<br/>en el teléfono"]
```

Diagramas completos de componentes, despliegue, secuencia y modelo de datos en
[docs/arquitectura.md](docs/arquitectura.md).

## Tecnologías

| Capa | Tecnología |
|---|---|
| App | Ionic 9, Angular 22, TypeScript 6, Capacitor 8, Leaflet 1.9 |
| Plugins | geolocation, background-geolocation, motion, haptics, camera, filesystem, network, device, local-notifications |
| Backend | PHP 8.4 sin framework (PDO, cURL), JWT HS256 propio |
| Datos | MySQL 8 (Laragon) |
| Push | Gotify (contenedor Docker) |
| Pruebas | Vitest, Playwright, pruebas PHP propias (sin Composer) |

## Requisitos

- Node.js 22 o superior y npm
- PHP 8.1 o superior con `pdo_mysql` y `curl` (Laragon los incluye)
- MySQL 8 (Laragon)
- Docker Desktop (para Gotify)
- Android Studio con el SDK y JDK 21 (solo para compilar el APK)

## Instalación y ejecución

### 1. Gotify (notificaciones push)
```
docker run -d --name gotify -p 8080:80 -e GOTIFY_DEFAULTUSER_PASS="<contraseña>" -v gotify_data:/app/data --restart unless-stopped gotify/server
```

### 2. Backend
```
cd backend
mysql -uroot < database/schema.sql
copy .env.example .env        # completar JWT_SECRET y GOTIFY_ADMIN_PASS
php -S 0.0.0.0:8000 -t public public/index.php
```
Detalles, migraciones y endpoints en [backend/README.md](backend/README.md).

Para que el teléfono llegue a la API, abre el puerto 8000 en el firewall (PowerShell como administrador):
```
New-NetFirewallRule -DisplayName "GeoPulse API (8000)" -Direction Inbound -Protocol TCP -LocalPort 8000 -Action Allow -RemoteAddress LocalSubnet
```

### 3. App en el navegador
```
cd app
npm install
npm start                     # http://localhost:4200
```
En el navegador la app usa `localhost` para la API automáticamente.

### 4. App en Android (APK)
1. Pon la IP de la PC (`ipconfig`) en `app/src/environments/environment.ts` y `environment.prod.ts`.
2. Compila e instala:
   ```
   cd app
   npm run build
   npx cap sync android
   cd android
   .\gradlew.bat assembleDebug
   adb install -r app\build\outputs\apk\debug\app-debug.apk
   ```
   El APK queda en `app/android/app/build/outputs/apk/debug/app-debug.apk`.
3. Para recibir los avisos con la app cerrada, instala la app **Gotify** e inicia sesión en
   `http://<IP-de-la-PC>:8080` con el mismo correo y contraseña de GeoPulse.

## Configuración

| Archivo | Qué contiene |
|---|---|
| `backend/.env` | Conexión a MySQL, `JWT_SECRET`, duración del token, URL y administrador de Gotify, orígenes CORS. No se sube a git; la plantilla es `.env.example` |
| `app/src/environments/*.ts` | `apiUrl` y `gotifyUrl` con la IP de la PC (solo se usan en el teléfono) |
| `app/capacitor.config.ts` | `appId` (`com.fercisto.geopulse`), HTTP nativo y `useLegacyBridge` para el seguimiento en segundo plano |

## Permisos

| Permiso | Para qué | Si se niega |
|---|---|---|
| Ubicación precisa y aproximada | Mapa, lugares y llegada | Mensaje con la ruta a Ajustes; se apaga el seguimiento |
| Servicio en primer plano (ubicación) | Seguir la ubicación con la app en segundo plano | El seguimiento no se inicia |
| Notificaciones (Android 13+) | Mostrar el aviso fijo del seguimiento | El seguimiento funciona, pero sin el aviso visible |
| Cámara | Foto de un lugar | Mensaje con la ruta a Ajustes; la galería sigue disponible (no requiere permiso) |
| Sensores de movimiento | Brújula (solo los navegadores que lo exigen) | Botón "Permitir sensores" y mensaje |

## Manejo de errores

- **GPS:** permiso denegado, GPS apagado, tiempo agotado y ubicación no disponible se traducen a mensajes claros (`location.service.ts`).
- **Red:** sin conexión, el usuario recibe "No se pudo conectar con el servidor"; con la regla R1 la app sigue funcionando y encola las ubicaciones.
- **Sesión:** un 401 cierra la sesión, detiene el seguimiento y regresa al login.
- **Servidor:** validación de entradas (400/422), recursos de otros usuarios (404), fotos inválidas (413/415), errores internos registrados sin exponer detalles (500).
- **Cámara:** cancelar no se trata como error; se distingue permiso denegado y equipo sin cámara.
- **Gotify:** si falla durante el registro, se deshace en MySQL y en Gotify; si falla al notificar, la llegada se registra igual.

## Reglas de contexto

| Regla | Si | Entonces |
|---|---|---|
| R1 | No hay internet | Se desactivan guardar, editar, foto y borrar; las ubicaciones se encolan |
| R2 | Estás dentro de un lugar y hay internet | Se habilita el botón de check-in (aviso por Gotify) |
| R3 | Batería menor a 20 % y sin cargar | El seguimiento lee la ubicación cada 50 m en vez de cada 10 m |

Diagrama y escenarios en [docs/reglas-de-contexto.md](docs/reglas-de-contexto.md).

## Pruebas

| Tipo | Comando | Pruebas |
|---|---|---|
| Lint y formato | `cd app && npm run lint` | — |
| Unitarias (app) | `cd app && npm run test:unit` | 31 |
| E2E en navegador | `cd app && npm run test:e2e` | 11 |
| Unitarias (backend) | `cd backend && php tests/unit.php` | 14 |
| Integración (backend, con API, MySQL y Gotify) | `cd backend && php tests/api.php` | 42 |

Detalle de cada prueba, errores encontrados y correcciones en [docs/auditoria.md](docs/auditoria.md).

## Estructura

```
app/
  src/app/
    login/        Inicio de sesión y registro
    home/         Mapa, lugares (CRUD + fotos), seguimiento, check-in
    sensors/      Brújula y datos de sensores
    context/      Motor de reglas y pantalla de reglas
    services/     API, ubicación, seguimiento, fotos
  e2e/            Pruebas Playwright
  android/        Proyecto nativo
backend/
  public/index.php   Router (front controller)
  src/               Auth, Jwt, Places, Location, Gotify, Http, Env, Config, Database
  database/          Esquema y migraciones
  tests/             Pruebas unitarias e integración
docs/
  arquitectura.md · reglas-de-contexto.md · auditoria.md · bitacora-ia.md
```

## Limitaciones conocidas

- El servidor solo es accesible en la misma red Wi-Fi; las redes escolares pueden aislar dispositivos.
- La API y Gotify usan HTTP sin cifrar (aceptable solo en red local).
- El token se guarda en `localStorage`; no hay límite de intentos en el login.
- Si la app se cierra desde "Recientes", Android detiene el seguimiento en segundo plano.

## Desarrollo con IA

El proyecto se desarrolló con apoyo de Claude Code. El registro de qué se pidió, qué generó la IA, qué
se corrigió y qué decidió el desarrollador está en [docs/bitacora-ia.md](docs/bitacora-ia.md).

## Versiones

| Versión | Contenido |
|---|---|
| 1.0 | Geolocalización con mapa y lugares locales; app instalable en Android |
| 2.0 | Backend PHP, login, lugares en el servidor, notificaciones push, brújula, reglas de contexto |
| 3.0 | Fotos por lugar (multimedia), edición de lugares (CRUD completo), auditoría y 98 pruebas automáticas |
