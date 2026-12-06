<?php

declare(strict_types=1);

/*
 * Pruebas de integración: llaman a la API real (con MySQL y Gotify encendidos).
 * Crean usuarios temporales "*@geopulse.test" y los borran al terminar.
 *
 * Ejecutar desde backend/ con la API corriendo:
 *   php tests/api.php                       (usa http://127.0.0.1:8000)
 *   API_URL=http://otra:8000 php tests/api.php
 */

require __DIR__ . '/lib.php';
require __DIR__ . '/../src/Env.php';
require __DIR__ . '/../src/Config.php';

Env::load(__DIR__ . '/../.env');
$config = Config::fromEnv();
$api = rtrim(getenv('API_URL') ?: 'http://127.0.0.1:8000', '/');
$gotify = rtrim($config['gotify']['url'], '/');
$admin = $config['gotify']['admin_user'] . ':' . $config['gotify']['admin_pass'];
$run = bin2hex(random_bytes(3));
$created = []; // correos a limpiar

/** Petición HTTP; devuelve [status, cuerpo decodificado]. */
function http(string $method, string $url, ?array $body = null, ?string $token = null, ?string $basic = null): array
{
    $ch = curl_init($url);
    $headers = ['Content-Type: application/json'];
    if ($token) {
        $headers[] = "Authorization: Bearer $token";
    }
    curl_setopt_array($ch, [
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 10,
    ]);
    if ($body !== null) {
        curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($body));
    }
    if ($basic) {
        curl_setopt($ch, CURLOPT_USERPWD, $basic);
    }
    $raw = curl_exec($ch);
    if ($raw === false) {
        throw new RuntimeException('Sin respuesta de ' . $url . ': ' . curl_error($ch));
    }
    return [curl_getinfo($ch, CURLINFO_HTTP_CODE), json_decode($raw, true)];
}

function register(string $label): array
{
    global $api, $run, $created;
    $email = "$label-$run@geopulse.test";
    $created[] = $email;
    [$status, $body] = http('POST', "$api/auth/register", ['name' => ucfirst($label), 'email' => $email, 'password' => 'Prueba1234']);
    assertSame(201, $status, 'Registro de ' . $email . ': ' . json_encode($body));
    return ['email' => $email, 'token' => $body['token']];
}

function gotifyMessages(string $email): array
{
    global $gotify;
    [, $body] = http('GET', "$gotify/message?limit=50", basic: "$email:Prueba1234");
    return array_map(fn ($m) => $m['message'], $body['messages'] ?? []);
}

function cleanup(): void
{
    global $config, $gotify, $admin, $created;
    [, $users] = http('GET', "$gotify/user", basic: $admin);
    foreach ($users ?? [] as $u) {
        if (str_ends_with($u['name'], '@geopulse.test')) {
            http('DELETE', "$gotify/user/{$u['id']}", basic: $admin);
        }
    }
    $pdo = new PDO($config['db']['dsn'], $config['db']['user'], $config['db']['pass']);
    $pdo->exec("DELETE FROM users WHERE email LIKE '%@geopulse.test'");
    echo "\nLimpieza: usuarios de prueba borrados de MySQL y Gotify.\n";
}

register_shutdown_function('cleanup');

// Coordenadas de prueba
const UNI = ['lat' => 24.0277, 'lng' => -104.6532];
const NEAR = ['lat' => 24.0278, 'lng' => -104.6532, 'accuracy' => 10]; // ~11 m
const EDGE = ['lat' => 24.0283, 'lng' => -104.6532, 'accuracy' => 10]; // ~67 m: fuera, pero sin "salir" (margen)
const FAR = ['lat' => 24.0400, 'lng' => -104.6600, 'accuracy' => 10]; // ~1.5 km

section('Rutas y validación');

test('GET / responde que la API está viva', function () use ($api) {
    [$s, $b] = http('GET', "$api/");
    assertSame(200, $s);
    assertSame(true, $b['ok']);
});

test('ruta inexistente devuelve 404', function () use ($api) {
    assertSame(404, http('GET', "$api/no-existe")[0]);
});

test('registro con contraseña corta devuelve 422', function () use ($api, $run) {
    assertSame(422, http('POST', "$api/auth/register", ['name' => 'X', 'email' => "x-$run@geopulse.test", 'password' => '123'])[0]);
});

test('registro con correo inválido devuelve 422', function () use ($api) {
    assertSame(422, http('POST', "$api/auth/register", ['name' => 'Xx', 'email' => 'no-es-correo', 'password' => 'Prueba1234'])[0]);
});

test('cuerpo que no es JSON devuelve 400', function () use ($api) {
    $ch = curl_init("$api/auth/login");
    curl_setopt_array($ch, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => '{roto', CURLOPT_RETURNTRANSFER => true]);
    curl_exec($ch);
    assertSame(400, curl_getinfo($ch, CURLINFO_HTTP_CODE));
});

section('Autenticación');

$a = register('ana');
$b = register('beto');

test('registrar el mismo correo dos veces devuelve 409', function () use ($api, $a) {
    assertSame(409, http('POST', "$api/auth/register", ['name' => 'Ana', 'email' => $a['email'], 'password' => 'Prueba1234'])[0]);
});

test('login con contraseña incorrecta devuelve 401', function () use ($api, $a) {
    assertSame(401, http('POST', "$api/auth/login", ['email' => $a['email'], 'password' => 'mala'])[0]);
});

test('login correcto devuelve un token', function () use ($api, $a) {
    [$s, $body] = http('POST', "$api/auth/login", ['email' => strtoupper($a['email']), 'password' => 'Prueba1234']);
    assertSame(200, $s, 'El correo no debe distinguir mayúsculas.');
    assertTrue(strlen($body['token']) > 20, 'Token vacío');
});

test('sin token, /places devuelve 401', function () use ($api) {
    assertSame(401, http('GET', "$api/places")[0]);
});

test('con un token inventado, /places devuelve 401', function () use ($api) {
    assertSame(401, http('GET', "$api/places", token: 'a.b.c')[0]);
});

section('Lugares');

$placeId = 0;

test('crear un lugar devuelve 201 con radio por defecto de 50 m', function () use ($api, $a, &$placeId) {
    [$s, $body] = http('POST', "$api/places", ['name' => 'Universidad'] + UNI, $a['token']);
    assertSame(201, $s);
    assertSame(50, $body['radius']);
    $placeId = $body['id'];
});

test('latitud fuera de rango devuelve 422', function () use ($api, $a) {
    assertSame(422, http('POST', "$api/places", ['name' => 'X', 'lat' => 200, 'lng' => 0], $a['token'])[0]);
});

test('el lugar aparece en la lista de su dueño', function () use ($api, $a) {
    [, $list] = http('GET', "$api/places", token: $a['token']);
    assertSame(['Universidad'], array_column($list, 'name'));
});

test('otro usuario no ve los lugares ajenos', function () use ($api, $b) {
    [, $list] = http('GET', "$api/places", token: $b['token']);
    assertSame([], $list);
});

test('otro usuario no puede borrar un lugar ajeno (404)', function () use ($api, $b, &$placeId) {
    assertSame(404, http('DELETE', "$api/places/$placeId", token: $b['token'])[0]);
});

section('Detección de llegada y notificación');

test('lejos del lugar no hay llegada', function () use ($api, $a) {
    [, $r] = http('POST', "$api/location", FAR, $a['token']);
    assertSame([], $r['arrived']);
});

test('al entrar al radio se detecta la llegada', function () use ($api, $a) {
    [, $r] = http('POST', "$api/location", NEAR, $a['token']);
    assertSame(['Universidad'], array_column($r['arrived'], 'name'));
});

test('seguir dentro no repite la llegada', function () use ($api, $a) {
    [, $r] = http('POST', "$api/location", NEAR, $a['token']);
    assertSame([], $r['arrived']);
});

test('quedarse en el borde (radio + margen) no cuenta como salir y volver', function () use ($api, $a) {
    http('POST', "$api/location", EDGE, $a['token']);
    [, $r] = http('POST', "$api/location", NEAR, $a['token']);
    assertSame([], $r['arrived']);
});

test('salir de verdad y volver genera una nueva llegada', function () use ($api, $a) {
    http('POST', "$api/location", FAR, $a['token']);
    [, $r] = http('POST', "$api/location", NEAR, $a['token']);
    assertSame(1, count($r['arrived']));
});

test('una lectura con mala precisión (>100 m) se ignora', function () use ($api, $a) {
    http('POST', "$api/location", FAR, $a['token']);
    [, $r] = http('POST', "$api/location", ['accuracy' => 150] + NEAR, $a['token']);
    assertSame([], $r['arrived']);
});

test('Gotify recibió exactamente las dos llegadas, solo en la cuenta de su dueño', function () use ($a, $b) {
    assertSame(2, count(array_filter(gotifyMessages($a['email']), fn ($m) => str_contains($m, 'Llegaste'))));
    assertSame([], gotifyMessages($b['email']));
});

section('Check-in (regla R2)');

test('check-in lejos del lugar devuelve 403', function () use ($api, $a, &$placeId) {
    http('POST', "$api/location", FAR, $a['token']);
    assertSame(403, http('POST', "$api/checkin", ['place_id' => $placeId], $a['token'])[0]);
});

test('check-in con una lectura imprecisa (>100 m) no se permite', function () use ($api, $a, &$placeId) {
    http('POST', "$api/location", FAR, $a['token']);
    http('POST', "$api/location", ['accuracy' => 150] + NEAR, $a['token']);
    assertSame(403, http('POST', "$api/checkin", ['place_id' => $placeId], $a['token'])[0]);
});

test('check-in dentro del lugar devuelve 200 y notifica por Gotify', function () use ($api, $a, &$placeId) {
    http('POST', "$api/location", NEAR, $a['token']);
    assertSame(200, http('POST', "$api/checkin", ['place_id' => $placeId], $a['token'])[0]);
    assertTrue(in_array('Check-in en "Universidad"', gotifyMessages($a['email']), true), 'No llegó el mensaje');
});

test('check-in en un lugar ajeno devuelve 404', function () use ($api, $b, &$placeId) {
    http('POST', "$api/location", NEAR, $b['token']);
    assertSame(404, http('POST', "$api/checkin", ['place_id' => $placeId], $b['token'])[0]);
});

section('Registro tras un fallo previo con Gotify');

test('si quedó un usuario huérfano en Gotify, el registro se puede completar', function () use ($api, $gotify, $admin, $run, &$created) {
    $email = "huerfano-$run@geopulse.test";
    $created[] = $email;
    // Simula un registro anterior que creó el usuario en Gotify pero falló después.
    http('POST', "$gotify/user", ['name' => $email, 'pass' => 'otra-clave-123', 'admin' => false], basic: $admin);
    [$s, $body] = http('POST', "$api/auth/register", ['name' => 'Huerfano', 'email' => $email, 'password' => 'Prueba1234']);
    assertSame(201, $s, json_encode($body));
    assertTrue(gotifyMessages($email) === [], 'El usuario de Gotify debe usar la contraseña nueva');
});

section('Editar lugar (Update del CRUD)');

test('editar nombre y radio devuelve el lugar actualizado', function () use ($api, $a, &$placeId) {
    [$s, $body] = http('PUT', "$api/places/$placeId", ['name' => 'Facultad', 'radius' => 80], $a['token']);
    assertSame(200, $s);
    assertSame('Facultad', $body['name']);
    assertSame(80, $body['radius']);
});

test('editar solo un campo conserva los demás', function () use ($api, $a, &$placeId) {
    [, $body] = http('PUT', "$api/places/$placeId", ['name' => 'Universidad'], $a['token']);
    assertSame(['Universidad', 80], [$body['name'], $body['radius']]);
});

test('editar sin campos o con radio fuera de rango devuelve 422', function () use ($api, $a, &$placeId) {
    assertSame(422, http('PUT', "$api/places/$placeId", [], $a['token'])[0]);
    assertSame(422, http('PUT', "$api/places/$placeId", ['radius' => 5], $a['token'])[0]);
    assertSame(422, http('PUT', "$api/places/$placeId", ['name' => ''], $a['token'])[0]);
});

test('otro usuario no puede editar un lugar ajeno (404)', function () use ($api, $b, &$placeId) {
    assertSame(404, http('PUT', "$api/places/$placeId", ['name' => 'Mío'], $b['token'])[0]);
});

section('Foto del lugar (multimedia)');

// PNG válido de 1x1 píxel
const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
$photoUrl = null;

test('subir una foto válida guarda el archivo y devuelve su URL', function () use ($api, $a, &$placeId, &$photoUrl) {
    [$s, $body] = http('PUT', "$api/places/$placeId/photo", ['image' => 'data:image/png;base64,' . PNG_1PX], $a['token']);
    assertSame(200, $s, json_encode($body));
    assertTrue((bool) preg_match('#^/uploads/[0-9a-f]{32}\.png$#', (string) $body['photo_url']), 'URL: ' . $body['photo_url']);
    $photoUrl = $body['photo_url'];
});

test('la foto se puede descargar como imagen PNG', function () use ($api, &$photoUrl) {
    $ch = curl_init($api . $photoUrl);
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true]);
    $bytes = curl_exec($ch);
    assertSame(200, curl_getinfo($ch, CURLINFO_HTTP_CODE));
    assertSame('image/png', getimagesizefromstring($bytes)['mime'] ?? null);
});

test('la lista de lugares incluye la URL de la foto', function () use ($api, $a, &$photoUrl) {
    [, $list] = http('GET', "$api/places", token: $a['token']);
    assertSame($photoUrl, $list[0]['photo_url']);
});

test('un archivo que no es imagen se rechaza (415) aunque diga ser PNG', function () use ($api, $a, &$placeId) {
    $fake = 'data:image/png;base64,' . base64_encode('<?php echo "no soy una imagen"; ?>');
    assertSame(415, http('PUT', "$api/places/$placeId/photo", ['image' => $fake], $a['token'])[0]);
});

test('texto que no es base64 se rechaza (422)', function () use ($api, $a, &$placeId) {
    assertSame(422, http('PUT', "$api/places/$placeId/photo", ['image' => '%%% no base64 %%%'], $a['token'])[0]);
});

test('una foto de más de 4 MB se rechaza (413)', function () use ($api, $a, &$placeId) {
    $big = base64_encode(str_repeat("\0", 4 * 1024 * 1024 + 1));
    assertSame(413, http('PUT', "$api/places/$placeId/photo", ['image' => $big], $a['token'])[0]);
});

test('otro usuario no puede cambiar la foto de un lugar ajeno (404)', function () use ($api, $b, &$placeId) {
    assertSame(404, http('PUT', "$api/places/$placeId/photo", ['image' => PNG_1PX], $b['token'])[0]);
});

test('reemplazar la foto borra el archivo anterior', function () use ($api, $a, &$placeId, &$photoUrl) {
    $old = __DIR__ . '/../public' . $photoUrl;
    [, $body] = http('PUT', "$api/places/$placeId/photo", ['image' => PNG_1PX], $a['token']);
    assertTrue(!is_file($old), 'El archivo anterior sigue en disco');
    assertTrue($body['photo_url'] !== $photoUrl, 'La URL debería cambiar');
    $photoUrl = $body['photo_url'];
});

test('quitar la foto la deja en null y borra el archivo', function () use ($api, $a, &$placeId, &$photoUrl) {
    [$s, $body] = http('DELETE', "$api/places/$placeId/photo", token: $a['token']);
    assertSame(200, $s);
    assertSame(null, $body['photo_url']);
    assertTrue(!is_file(__DIR__ . '/../public' . $photoUrl), 'El archivo sigue en disco');
});

test('borrar un lugar con foto también borra el archivo', function () use ($api, $a) {
    [, $place] = http('POST', "$api/places", ['name' => 'Temporal'] + UNI, $a['token']);
    [, $withPhoto] = http('PUT', "$api/places/{$place['id']}/photo", ['image' => PNG_1PX], $a['token']);
    $file = __DIR__ . '/../public' . $withPhoto['photo_url'];
    assertTrue(is_file($file), 'La foto no se guardó');
    http('DELETE', "$api/places/{$place['id']}", token: $a['token']);
    clearstatcache(); // PHP guarda en caché el resultado de is_file() de arriba
    assertTrue(!is_file($file), 'La foto quedó huérfana en disco');
});

section('Borrado');

test('el dueño puede borrar su lugar (204)', function () use ($api, $a, &$placeId) {
    assertSame(204, http('DELETE', "$api/places/$placeId", token: $a['token'])[0]);
    [, $list] = http('GET', "$api/places", token: $a['token']);
    assertSame([], $list);
});

finish();
