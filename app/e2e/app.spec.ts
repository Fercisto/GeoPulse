import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';

/*
 * Pruebas de extremo a extremo en un navegador real (Chromium, viewport de Pixel 7).
 * La API se simula con page.route: no hace falta el backend encendido.
 */

const SESSION = { token: 'tok-e2e', user: { id: 1, name: 'Ana', email: 'ana@geopulse.test' } };
const PLACES = [{ id: 1, name: 'Universidad', lat: 24.0277, lng: -104.6532, radius: 50 }];

test.use({
  geolocation: { latitude: 24.0278, longitude: -104.6532, accuracy: 10 }, // ~11 m de "Universidad"
  permissions: ['geolocation'],
});

/** Responde las rutas de la API con datos falsos y devuelve las peticiones recibidas. */
async function mockApi(page: Page): Promise<string[]> {
  const calls: string[] = [];
  await page.route('**:8000/**', async (route) => {
    const url = new URL(route.request().url());
    calls.push(`${route.request().method()} ${url.pathname}`);
    const json = (body: unknown, status = 200): Promise<void> =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

    if (url.pathname === '/auth/login') {
      const { password } = route.request().postDataJSON();
      return password === 'Prueba1234' ? json(SESSION) : json({ error: 'Correo o contraseña incorrectos.' }, 401);
    }
    if (url.pathname === '/places') return json(PLACES);
    if (url.pathname === '/location') return json({ arrived: [] });
    if (url.pathname === '/checkin') return json({ ok: true, place: 'Universidad' });
    return json({ error: 'no simulado' }, 404);
  });
  // Las imágenes del mapa no hacen falta para las pruebas.
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
  return calls;
}

async function fillInput(page: Page, name: string, value: string): Promise<void> {
  await page.locator(`ion-input[name="${name}"] input`).fill(value);
}

async function login(page: Page): Promise<void> {
  await page.goto('/login');
  await fillInput(page, 'email', SESSION.user.email);
  await fillInput(page, 'password', 'Prueba1234');
  await page.locator('ion-button[type="submit"]').click();
  await expect(page).toHaveURL(/\/home$/);
}

test('sin sesión, la raíz redirige al login', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByText('Iniciar sesión')).toBeVisible();
});

test('sin sesión, /home también redirige al login', async ({ page }) => {
  await page.goto('/home');
  await expect(page).toHaveURL(/\/login$/);
});

test('el registro valida que las contraseñas coincidan sin llamar al servidor', async ({ page }) => {
  const calls = await mockApi(page);
  await page.goto('/login');
  await page.locator('ion-segment-button[value="register"]').click();
  await fillInput(page, 'name', 'Ana');
  await fillInput(page, 'email', 'ana@geopulse.test');
  await fillInput(page, 'password', 'Prueba1234');
  await fillInput(page, 'passwordConfirm', 'Otra12345');
  await page.locator('ion-button[type="submit"]').click();

  await expect(page.getByText('Las contraseñas no coinciden.')).toBeVisible();
  expect(calls).toEqual([]);
});

test('el registro exige al menos 8 caracteres', async ({ page }) => {
  await page.goto('/login');
  await page.locator('ion-segment-button[value="register"]').click();
  await fillInput(page, 'name', 'Ana');
  await fillInput(page, 'email', 'ana@geopulse.test');
  await fillInput(page, 'password', '123');
  await fillInput(page, 'passwordConfirm', '123');
  await page.locator('ion-button[type="submit"]').click();
  await expect(page.getByText('La contraseña debe tener al menos 8 caracteres.')).toBeVisible();
});

test('login con contraseña incorrecta muestra el error del servidor', async ({ page }) => {
  await mockApi(page);
  await page.goto('/login');
  await fillInput(page, 'email', 'ana@geopulse.test');
  await fillInput(page, 'password', 'mala');
  await page.locator('ion-button[type="submit"]').click();
  await expect(page.getByText('Correo o contraseña incorrectos.')).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
});

test('flujo completo: login, lugares, ubicación y check-in en zona (R2)', async ({ page }) => {
  const calls = await mockApi(page);
  await login(page);

  // Lugares cargados del servidor y detección de zona con la ubicación simulada
  await expect(page.getByRole('heading', { name: 'Universidad' })).toBeVisible();
  await expect(page.getByText('Aquí', { exact: true })).toBeVisible();
  expect(calls).toContain('POST /location');

  // R2: dentro de zona y con internet aparece el check-in
  await expect(page.getByText('Estás en')).toBeVisible();
  await page.getByText('Hacer check-in').click();
  await expect(page.getByText('Check-in en "Universidad" enviado')).toBeVisible();
  expect(calls).toContain('POST /checkin');
});

test('sin conexión (R1): aviso, botón desactivado y ubicaciones en cola', async ({ page, context }) => {
  await mockApi(page);
  await login(page);
  await expect(page.getByText('Hacer check-in')).toBeVisible();

  await context.setOffline(true);
  await expect(page.getByText('Sin conexión.')).toBeVisible();
  await expect(page.getByText('Hacer check-in')).toBeHidden(); // R2 requiere internet
  await expect(page.locator('ion-button', { hasText: 'Guardar esta ubicación' })).toHaveAttribute('disabled', '');

  await page.locator('ion-fab-button').click(); // nueva lectura de ubicación -> va a la cola
  await expect(page.getByText(/\(1 en cola\)/)).toBeVisible();

  await context.setOffline(false);
  await expect(page.getByText('Conexión recuperada: ubicaciones pendientes enviadas')).toBeVisible();
});

test('pantalla de reglas: simular batería baja activa R3', async ({ page }) => {
  await mockApi(page);
  await login(page);
  await page.getByRole('button', { name: 'Reglas de contexto' }).click();
  await expect(page).toHaveURL(/\/rules$/);

  await expect(page.locator('li', { hasText: 'Lectura de ubicación' })).toContainText('cada 10 m');
  const segments = page.locator('ion-segment');
  await segments.nth(2).locator('ion-segment-button[value="yes"]').click(); // batería baja
  await segments.nth(3).locator('ion-segment-button[value="no"]').click(); // sin cargar

  await expect(page.getByText('Modo simulación')).toBeVisible();
  await expect(page.locator('ion-item', { hasText: 'R3. Ahorro de batería' })).toContainText('Activa');
  await expect(page.locator('li', { hasText: 'Lectura de ubicación' })).toContainText('cada 50 m');
});
