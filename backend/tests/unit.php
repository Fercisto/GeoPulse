<?php

declare(strict_types=1);

/*
 * Pruebas unitarias del backend (no necesitan MySQL ni Gotify).
 * Ejecutar desde backend/: php tests/unit.php
 */

require __DIR__ . '/lib.php';
require __DIR__ . '/../src/Env.php';
require __DIR__ . '/../src/Http.php';
require __DIR__ . '/../src/Jwt.php';
require __DIR__ . '/../src/Location.php';

const SECRET = 'clave-de-prueba';

section('JWT');

test('un token firmado se decodifica con el mismo payload', function () {
    $token = Jwt::encode(['sub' => 7, 'exp' => time() + 60], SECRET);
    assertSame(7, Jwt::decode($token, SECRET)['sub']);
});

test('un token con otra clave es rechazado (401)', function () {
    $token = Jwt::encode(['sub' => 7, 'exp' => time() + 60], 'otra-clave');
    assertThrows(fn () => Jwt::decode($token, SECRET), 401);
});

test('un token con el payload alterado es rechazado (401)', function () {
    [$h, , $s] = explode('.', Jwt::encode(['sub' => 7, 'exp' => time() + 60], SECRET));
    $p = rtrim(strtr(base64_encode(json_encode(['sub' => 1, 'exp' => time() + 60])), '+/', '-_'), '=');
    assertThrows(fn () => Jwt::decode("$h.$p.$s", SECRET), 401);
});

test('un token expirado es rechazado (401)', function () {
    $token = Jwt::encode(['sub' => 7, 'exp' => time() - 1], SECRET);
    assertThrows(fn () => Jwt::decode($token, SECRET), 401);
});

test('un token con "alg: none" es rechazado (401)', function () {
    $h = rtrim(strtr(base64_encode('{"alg":"none","typ":"JWT"}'), '+/', '-_'), '=');
    $p = rtrim(strtr(base64_encode(json_encode(['sub' => 1, 'exp' => time() + 60])), '+/', '-_'), '=');
    assertThrows(fn () => Jwt::decode("$h.$p.", SECRET), 401);
});

test('basura en lugar de token es rechazada (401)', function () {
    assertThrows(fn () => Jwt::decode('no-es-un-token', SECRET), 401);
});

section('Lector de .env');

test('lee claves, quita comillas e ignora comentarios', function () {
    $file = tempnam(sys_get_temp_dir(), 'env');
    file_put_contents($file, "# comentario\nA=1\nB=\"con espacios\"\nC='simple'\n\nD=x=y\n");
    Env::load($file);
    unlink($file);
    assertSame('1', Env::get('A'));
    assertSame('con espacios', Env::get('B'));
    assertSame('simple', Env::get('C'));
    assertSame('x=y', Env::get('D'), 'El valor puede contener "=".');
});

test('usa el valor por defecto si falta la clave', function () {
    assertSame('def', Env::get('NO_EXISTE_' . mt_rand(), 'def'));
});

test('falla si falta una clave obligatoria', function () {
    try {
        Env::get('NO_EXISTE_' . mt_rand());
    } catch (RuntimeException) {
        return;
    }
    throw new RuntimeException('Se esperaba RuntimeException');
});

section('Validación de entradas');

test('requireString recorta espacios y valida longitud', function () {
    assertSame('Ana', Http::requireString(['name' => '  Ana  '], 'name', 2, 10));
    assertThrows(fn () => Http::requireString(['name' => 'A'], 'name', 2, 10), 422);
    assertThrows(fn () => Http::requireString([], 'name'), 422);
});

test('requireFloat valida número y rango', function () {
    assertSame(24.5, Http::requireFloat(['lat' => '24.5'], 'lat', -90, 90));
    assertThrows(fn () => Http::requireFloat(['lat' => 'abc'], 'lat', -90, 90), 422);
    assertThrows(fn () => Http::requireFloat(['lat' => 91], 'lat', -90, 90), 422);
});

section('Distancia (Haversine)');

test('distancia cero entre el mismo punto', function () {
    assertSame(0.0, Location::distance(24.0277, -104.6532, 24.0277, -104.6532));
});

test('un grado de latitud mide ~111 km', function () {
    $d = Location::distance(0, 0, 1, 0);
    assertTrue(abs($d - 111195) < 100, "Se obtuvo $d m");
});

test('dos puntos a ~11 m de distancia', function () {
    $d = Location::distance(24.0277, -104.6532, 24.0278, -104.6532);
    assertTrue($d > 10 && $d < 12, "Se obtuvo $d m");
});

finish();
