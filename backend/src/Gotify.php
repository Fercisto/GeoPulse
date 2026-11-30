<?php

declare(strict_types=1);

/**
 * Cliente de la API REST de Gotify.
 *
 * Cada usuario de GeoPulse tiene su propio usuario en Gotify (mismo correo y contraseña).
 * Así, al iniciar sesión en la app de Gotify del teléfono, cada quien ve solo sus avisos.
 */
final class Gotify
{
    public function __construct(private readonly array $config)
    {
    }

    /**
     * Crea el usuario en Gotify y una "Application" suya para enviarle mensajes.
     * Devuelve el token de esa Application.
     */
    /** @return array{userId: int, token: string} */
    public function provisionUser(string $username, string $password): array
    {
        // Auth solo llega aquí si el correo NO existe en la BD; si Gotify ya tiene un usuario con ese
        // nombre, quedó huérfano de un registro que falló a la mitad y se puede borrar.
        $this->deleteUserByName($username);

        $user = $this->request('POST', '/user', [
            'name' => $username,
            'pass' => $password,
            'admin' => false,
        ], basicAuth: $this->admin());

        try {
            // La Application se crea autenticado COMO el usuario nuevo, para que le pertenezca.
            $app = $this->request('POST', '/application', [
                'name' => 'GeoPulse',
                'description' => 'Avisos de llegada a tus lugares guardados',
            ], basicAuth: [$username, $password]);
        } catch (Throwable $e) {
            $this->deleteUser((int) $user['id']); // no dejar el usuario a medias
            throw $e;
        }

        return ['userId' => (int) $user['id'], 'token' => $app['token']];
    }

    /** Borra un usuario de Gotify. Se usa para deshacer un registro que falló; no lanza errores. */
    public function deleteUser(int $id): void
    {
        try {
            $this->request('DELETE', "/user/$id", basicAuth: $this->admin());
        } catch (HttpError $e) {
            error_log('[GeoPulse] No se pudo borrar el usuario de Gotify: ' . $e->getMessage());
        }
    }

    private function deleteUserByName(string $username): void
    {
        foreach ($this->request('GET', '/user', basicAuth: $this->admin()) as $user) {
            if ($user['name'] === $username) {
                $this->deleteUser((int) $user['id']);
            }
        }
    }

    private function admin(): array
    {
        return [$this->config['admin_user'], $this->config['admin_pass']];
    }

    /** Envía una notificación usando el token de la Application del usuario. */
    public function send(string $appToken, string $title, string $message, int $priority = 8): void
    {
        $this->request('POST', '/message', [
            'title' => $title,
            'message' => $message,
            'priority' => $priority, // >= 8 hace sonar/vibrar en la app de Android
        ], appToken: $appToken);
    }

    private function request(string $method, string $path, ?array $body = null, ?array $basicAuth = null, ?string $appToken = null): array
    {
        $ch = curl_init(rtrim($this->config['url'], '/') . $path);
        $headers = ['Content-Type: application/json'];
        if ($appToken !== null) {
            $headers[] = "X-Gotify-Key: $appToken";
        }
        if ($body !== null) {
            curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($body));
        }
        curl_setopt_array($ch, [
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 3,
            CURLOPT_TIMEOUT => 5,
        ]);
        if ($basicAuth !== null) {
            curl_setopt($ch, CURLOPT_USERPWD, $basicAuth[0] . ':' . $basicAuth[1]);
        }

        $response = curl_exec($ch);
        $status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $curlError = curl_error($ch);

        if ($response === false) {
            throw new HttpError(502, "No se pudo conectar con Gotify: $curlError");
        }
        $data = json_decode($response, true) ?? [];
        if ($status >= 400) {
            $detail = $data['errorDescription'] ?? $response;
            throw new HttpError(502, "Gotify respondió $status: $detail");
        }
        return $data;
    }
}
