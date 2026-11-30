<?php

declare(strict_types=1);

/*
 * Mini framework de pruebas (sin Composer ni PHPUnit).
 * Cada prueba es test('nombre', fn () => ...); las aserciones lanzan una excepción si fallan.
 */

$GLOBALS['results'] = ['passed' => 0, 'failed' => 0, 'failures' => []];

function test(string $name, callable $fn): void
{
    try {
        $fn();
        $GLOBALS['results']['passed']++;
        echo "  OK    $name\n";
    } catch (Throwable $e) {
        $GLOBALS['results']['failed']++;
        $GLOBALS['results']['failures'][] = "$name: {$e->getMessage()}";
        echo "  FALLA $name\n        {$e->getMessage()}\n";
    }
}

function section(string $title): void
{
    echo "\n$title\n";
}

function assertSame(mixed $expected, mixed $actual, string $message = ''): void
{
    if ($expected !== $actual) {
        $e = var_export($expected, true);
        $a = var_export($actual, true);
        throw new RuntimeException(trim("$message Se esperaba $e y se obtuvo $a"));
    }
}

function assertTrue(bool $condition, string $message): void
{
    if (!$condition) {
        throw new RuntimeException($message);
    }
}

function assertThrows(callable $fn, int $status, string $message = ''): void
{
    try {
        $fn();
    } catch (HttpError $e) {
        assertSame($status, $e->status, $message);
        return;
    }
    throw new RuntimeException(trim("$message Se esperaba HttpError $status y no se lanzó"));
}

/** Imprime el resumen y termina con código 1 si hubo fallas (útil para CI). */
function finish(): never
{
    $r = $GLOBALS['results'];
    echo "\n{$r['passed']} pasaron, {$r['failed']} fallaron\n";
    exit($r['failed'] > 0 ? 1 : 0);
}
