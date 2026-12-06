<?php

declare(strict_types=1);

final class Places
{
    /** Tamaño máximo de una foto ya decodificada. */
    private const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
    /** Formatos aceptados y su extensión en disco. */
    private const PHOTO_TYPES = ['image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp'];

    public function __construct(
        private readonly PDO $db,
        private readonly Auth $auth,
        private readonly string $uploadsDir,
    ) {
    }

    /** GET /places */
    public function list(): never
    {
        $stmt = $this->db->prepare(
            'SELECT id, name, lat, lng, radius, photo, created_at FROM places WHERE user_id = ? ORDER BY created_at'
        );
        $stmt->execute([$this->auth->userId()]);
        Http::json(array_map([self::class, 'format'], $stmt->fetchAll()));
    }

    /** POST /places { name, lat, lng, radius? } */
    public function create(): never
    {
        $userId = $this->auth->userId();
        $body = Http::body();
        $name = Http::requireString($body, 'name', 1, 100);
        $lat = Http::requireFloat($body, 'lat', -90, 90);
        $lng = Http::requireFloat($body, 'lng', -180, 180);
        $radius = isset($body['radius']) ? (int) Http::requireFloat($body, 'radius', 20, 1000) : 50;

        $stmt = $this->db->prepare('INSERT INTO places (user_id, name, lat, lng, radius) VALUES (?, ?, ?, ?, ?)');
        $stmt->execute([$userId, $name, $lat, $lng, $radius]);

        Http::json(self::format($this->find((int) $this->db->lastInsertId(), $userId)), 201);
    }

    /** PUT /places/{id} { name?, radius? }: actualiza solo los campos enviados. */
    public function update(int $id): never
    {
        $userId = $this->auth->userId();
        $this->find($id, $userId); // 404 si no existe o no es suyo
        $body = Http::body();

        $fields = [];
        $values = [];
        if (array_key_exists('name', $body)) {
            $fields[] = 'name = ?';
            $values[] = Http::requireString($body, 'name', 1, 100);
        }
        if (array_key_exists('radius', $body)) {
            $fields[] = 'radius = ?';
            $values[] = (int) Http::requireFloat($body, 'radius', 20, 1000);
            $fields[] = 'inside = 0'; // con otro radio, la próxima ubicación recalcula si estás dentro
        }
        if (!$fields) {
            throw new HttpError(422, 'Envía al menos "name" o "radius".');
        }

        $values[] = $id;
        $this->db->prepare('UPDATE places SET ' . implode(', ', $fields) . ' WHERE id = ?')->execute($values);
        Http::json(self::format($this->find($id, $userId)));
    }

    /** DELETE /places/{id} */
    public function delete(int $id): never
    {
        $place = $this->find($id, $this->auth->userId());
        $this->db->prepare('DELETE FROM places WHERE id = ?')->execute([$id]);
        $this->removeFile($place['photo']);
        Http::json(null, 204);
    }

    /**
     * PUT /places/{id}/photo { image }: image en base64 (con o sin prefijo "data:image/...;base64,").
     * Reemplaza la foto anterior si había una.
     */
    public function uploadPhoto(int $id): never
    {
        $userId = $this->auth->userId();
        $place = $this->find($id, $userId);
        $body = Http::body();

        $encoded = (string) ($body['image'] ?? '');
        $encoded = preg_replace('#^data:[^;]+;base64,#', '', $encoded);
        $bytes = base64_decode($encoded, true);
        if ($bytes === false || $bytes === '') {
            throw new HttpError(422, 'La imagen debe enviarse en base64.');
        }
        if (strlen($bytes) > self::MAX_PHOTO_BYTES) {
            throw new HttpError(413, 'La foto es demasiado grande (máximo 4 MB).');
        }

        // Se revisa el contenido real, no la extensión ni lo que diga el cliente.
        $info = @getimagesizefromstring($bytes);
        $mime = $info['mime'] ?? '';
        if (!isset(self::PHOTO_TYPES[$mime])) {
            throw new HttpError(415, 'Formato no válido: solo JPEG, PNG o WebP.');
        }

        if (!is_dir($this->uploadsDir) && !mkdir($this->uploadsDir, 0775, true)) {
            throw new RuntimeException('No se pudo crear la carpeta de fotos.');
        }
        // Nombre aleatorio de 128 bits: la URL no se puede adivinar.
        $file = bin2hex(random_bytes(16)) . '.' . self::PHOTO_TYPES[$mime];
        if (file_put_contents($this->uploadsDir . '/' . $file, $bytes) === false) {
            throw new RuntimeException('No se pudo guardar la foto.');
        }

        $this->db->prepare('UPDATE places SET photo = ? WHERE id = ?')->execute([$file, $id]);
        $this->removeFile($place['photo']);
        Http::json(self::format($this->find($id, $userId)));
    }

    /** DELETE /places/{id}/photo */
    public function deletePhoto(int $id): never
    {
        $userId = $this->auth->userId();
        $place = $this->find($id, $userId);
        $this->db->prepare('UPDATE places SET photo = NULL WHERE id = ?')->execute([$id]);
        $this->removeFile($place['photo']);
        Http::json(self::format($this->find($id, $userId)));
    }

    /** Lugar del usuario; 404 si no existe o es de otra persona. */
    private function find(int $id, int $userId): array
    {
        $stmt = $this->db->prepare(
            'SELECT id, name, lat, lng, radius, photo, created_at FROM places WHERE id = ? AND user_id = ?'
        );
        $stmt->execute([$id, $userId]);
        return $stmt->fetch() ?: throw new HttpError(404, 'Lugar no encontrado.');
    }

    private function removeFile(?string $file): void
    {
        // basename() evita que un valor manipulado apunte fuera de la carpeta de fotos.
        if ($file && is_file($path = $this->uploadsDir . '/' . basename($file))) {
            unlink($path);
        }
    }

    private static function format(array $row): array
    {
        return [
            'id' => (int) $row['id'],
            'name' => $row['name'],
            'lat' => (float) $row['lat'],
            'lng' => (float) $row['lng'],
            'radius' => (int) $row['radius'],
            'photo_url' => $row['photo'] ? '/uploads/' . $row['photo'] : null,
            'created_at' => $row['created_at'],
        ];
    }
}
