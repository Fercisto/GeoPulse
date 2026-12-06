# Arquitectura de GeoPulse 3.0

GeoPulse sigue una arquitectura **cliente-servidor**:

- **Cliente:** app híbrida Ionic + Angular + Capacitor (Android y navegador).
- **Servidor:** API REST en PHP con base de datos MySQL.
- **Notificaciones push:** servidor Gotify, que entrega los avisos a la app de Gotify del teléfono.

## 1. Componentes

```mermaid
flowchart LR
    subgraph Telefono["Teléfono Android"]
        subgraph App["App GeoPulse (Ionic + Angular)"]
            direction TB
            P["Páginas<br/>Login · Principal · Brújula · Reglas"]
            S["Servicios<br/>ApiService · TrackingService · LocationService<br/>PhotoService · ContextService"]
            R["Motor de reglas<br/>rules.ts (R1, R2, R3)"]
            L[("localStorage<br/>sesión · cola offline")]
            P --> S
            S --> R
            S --> L
        end
        subgraph Plugins["Plugins de Capacitor (nativos)"]
            G1["Geolocation +<br/>Background Geolocation"]
            G2["Motion · Haptics"]
            G3["Camera · Filesystem"]
            G4["Network · Device ·<br/>Local Notifications"]
        end
        GA["App Gotify"]
        S --> Plugins
    end

    subgraph PC["Servidor (PC)"]
        subgraph API["API REST PHP :8000"]
            direction TB
            IDX["index.php<br/>(router + CORS)"]
            AU["Auth + JWT"]
            PL["Places<br/>(CRUD + fotos)"]
            LO["Location<br/>(llegadas + check-in)"]
            GO["Cliente Gotify"]
            IDX --> AU & PL & LO
            LO --> GO
            AU --> GO
        end
        DB[("MySQL :3306<br/>users · places · arrivals")]
        UP[("public/uploads<br/>fotos")]
        GS["Gotify :8080<br/>(Docker)"]
        PL --> DB
        PL --> UP
        LO --> DB
        AU --> DB
        GO --> GS
    end

    S -- "HTTP + JSON<br/>Authorization: Bearer JWT" --> IDX
    GS -- "WebSocket<br/>(notificación push)" --> GA
```

## 2. Despliegue

```mermaid
flowchart LR
    T["Teléfono<br/>APK GeoPulse 3.0.0<br/>App Gotify"]
    subgraph PC["PC del servidor (misma red Wi-Fi)"]
        A["php -S 0.0.0.0:8000<br/>backend/public"]
        M["MySQL 8 (Laragon)<br/>:3306"]
        D["Docker Desktop<br/>contenedor gotify/server :8080"]
    end
    T -- "Wi-Fi · http://IP-PC:8000" --> A
    T -- "Wi-Fi · ws://IP-PC:8080" --> D
    A --> M
    A -- "http://localhost:8080" --> D
```

El teléfono y la PC deben estar en la misma red. La IP de la PC se configura en `app/src/environments/`.
En el navegador de la misma PC, la app usa `localhost` automáticamente (`server-url.ts`).

## 3. Flujo principal: aviso de llegada con la app cerrada

```mermaid
sequenceDiagram
    autonumber
    participant BG as Servicio en 2º plano<br/>(Background Geolocation)
    participant APP as App GeoPulse
    participant API as API PHP
    participant DB as MySQL
    participant GS as Gotify
    participant GA as App Gotify

    BG->>APP: nueva ubicación (cada 10 m, o 50 m con R3)
    alt sin conexión (R1)
        APP->>APP: guardar en la cola local
    else con conexión
        APP->>API: POST /location {lat, lng, accuracy} + JWT
        API->>DB: lugares del usuario y estado "inside"
        alt entró al radio de un lugar
            API->>DB: inside = 1, registrar llegada
            API->>GS: POST /message (token de la app del usuario)
            GS-->>GA: notificación push
            API-->>APP: {arrived: [lugar]}
            APP->>APP: aviso en pantalla + vibración
        else ya estaba dentro o lejos
            API-->>APP: {arrived: []}
        end
    end
```

## 4. Modelo de datos

```mermaid
erDiagram
    users ||--o{ places : "tiene"
    users ||--o{ arrivals : "registra"
    places ||--o{ arrivals : "recibe"

    users {
        int id PK
        varchar name
        varchar email UK
        varchar password_hash
        varchar gotify_app_token
        decimal last_lat
        decimal last_lng
        datetime last_seen_at
    }
    places {
        int id PK
        int user_id FK
        varchar name
        decimal lat
        decimal lng
        smallint radius
        varchar photo
        tinyint inside
    }
    arrivals {
        int id PK
        int user_id FK
        int place_id FK
        datetime arrived_at
        tinyint notified
    }
```

## 5. Decisiones de diseño

| Decisión | Motivo |
|---|---|
| PHP puro, sin framework | Requisito del curso; el código es fácil de leer y explicar |
| JWT de 30 días | El seguimiento en segundo plano envía ubicaciones durante mucho tiempo sin abrir la app |
| La llegada se decide en el servidor | Las reglas y el token de Gotify no quedan dentro del APK |
| Un usuario de Gotify por cuenta | Cada persona recibe solo sus avisos |
| `CapacitorHttp` (HTTP nativo) | Evita CORS y el bloqueo de "mixed content", y Android no lo limita en segundo plano |
| Motor de reglas como función pura | Cada escenario se prueba sin teléfono |
| Fotos en base64 y validadas con `getimagesizefromstring` | Se revisa el contenido real del archivo, no su extensión |
| Nombres de foto aleatorios de 128 bits | La URL de una foto no se puede adivinar |
