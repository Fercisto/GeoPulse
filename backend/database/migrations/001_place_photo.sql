-- Versión 3.0: foto opcional por lugar.
-- Para bases de datos creadas antes de la 3.0. Ejecutar desde backend/:
--   mysql -uroot geopulse < database/migrations/001_place_photo.sql
ALTER TABLE places ADD COLUMN photo VARCHAR(64) NULL AFTER radius;
