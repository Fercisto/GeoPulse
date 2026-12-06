import { vi } from 'vitest';

import { ApiError, ApiService } from './api.service';

/** Respuesta falsa de fetch. */
function response(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), { status });
}

const SESSION = { token: 'tok-123', user: { id: 1, name: 'Ana', email: 'ana@x.com' } };

describe('ApiService', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let api: ApiService;

  beforeEach(() => {
    localStorage.clear();
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    api = new ApiService();
  });

  afterEach(() => vi.unstubAllGlobals());

  async function login(): Promise<void> {
    fetchMock.mockResolvedValueOnce(response(200, SESSION));
    await api.login('ana@x.com', 'Prueba1234');
  }

  it('al iniciar sesión guarda la sesión y manda el token en las siguientes peticiones', async () => {
    await login();
    expect(api.isLoggedIn).toBe(true);
    expect(JSON.parse(localStorage.getItem('geopulse.session')!).token).toBe('tok-123');

    fetchMock.mockResolvedValueOnce(response(200, []));
    await api.getPlaces();
    const headers = fetchMock.mock.calls[1][1].headers as Record<string, string>;
    expect(headers['Authorization']).toBe('Bearer tok-123');
  });

  it('el login no manda token aunque haya uno guardado', async () => {
    await login();
    fetchMock.mockResolvedValueOnce(response(200, SESSION));
    await api.login('ana@x.com', 'Prueba1234');
    const headers = fetchMock.mock.calls[1][1].headers as Record<string, string>;
    expect(headers['Authorization']).toBeUndefined();
  });

  it('un 401 cierra la sesión y avisa a la app', async () => {
    await login();
    const onUnauthorized = vi.fn();
    api.onUnauthorized = onUnauthorized;
    fetchMock.mockResolvedValueOnce(response(401, { error: 'La sesión expiró.' }));

    await expect(api.getPlaces()).rejects.toThrow('La sesión expiró.');
    expect(api.isLoggedIn).toBe(false);
    expect(onUnauthorized).toHaveBeenCalledOnce();
  });

  it('un 401 en el login (contraseña mala) no dispara el cierre de sesión', async () => {
    const onUnauthorized = vi.fn();
    api.onUnauthorized = onUnauthorized;
    fetchMock.mockResolvedValueOnce(response(401, { error: 'Correo o contraseña incorrectos.' }));
    await expect(api.login('a@x.com', 'mala')).rejects.toThrow('Correo o contraseña incorrectos.');
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('sin red devuelve un error claro con status 0', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const error = await api.login('a@x.com', 'x').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(0);
  });

  it('una respuesta 204 se resuelve sin cuerpo', async () => {
    await login();
    fetchMock.mockResolvedValueOnce(response(204));
    await expect(api.deletePlace(5)).resolves.toBeUndefined();
  });

  it('editar un lugar manda PUT solo con los campos cambiados', async () => {
    await login();
    fetchMock.mockResolvedValueOnce(response(200, { id: 3, name: 'Casa', lat: 0, lng: 0, radius: 80 }));
    const place = await api.updatePlace(3, { radius: 80 });
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toMatch(/\/places\/3$/);
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body)).toEqual({ radius: 80 });
    expect(place.radius).toBe(80);
  });

  it('subir una foto manda la imagen en base64 a /places/{id}/photo', async () => {
    await login();
    fetchMock.mockResolvedValueOnce(response(200, { id: 3, photo_url: '/uploads/abc.jpg' }));
    await api.uploadPlacePhoto(3, 'data:image/jpeg;base64,AAAA');
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toMatch(/\/places\/3\/photo$/);
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body)).toEqual({ image: 'data:image/jpeg;base64,AAAA' });
  });

  it('photoSrc arma la URL completa de la foto, o null si no hay', () => {
    const base = { id: 1, name: 'X', lat: 0, lng: 0, radius: 50 };
    expect(api.photoSrc({ ...base, photo_url: '/uploads/abc.jpg' })).toMatch(/^https?:\/\/.+:8000\/uploads\/abc\.jpg$/);
    expect(api.photoSrc({ ...base, photo_url: null })).toBeNull();
    expect(api.photoSrc(base)).toBeNull();
  });

  describe('cola sin conexión (regla R1)', () => {
    it('guarda como máximo las últimas 50 ubicaciones', () => {
      for (let i = 0; i < 60; i++) api.queueLocation(i, 0, 5);
      expect(api.queuedLocations).toBe(50);
    });

    it('envía la cola en orden y la vacía', async () => {
      await login();
      api.queueLocation(1, 1, 5);
      api.queueLocation(2, 2, 5);
      // Una respuesta nueva por llamada: el cuerpo de un Response solo se puede leer una vez.
      fetchMock.mockImplementation(async () => response(200, { arrived: [] }));

      await api.flushQueue();

      const sent = fetchMock.mock.calls.slice(1).map((c) => JSON.parse(c[1].body).lat);
      expect(sent).toEqual([1, 2]);
      expect(api.queuedLocations).toBe(0);
    });

    it('si falla a la mitad, lo que no se envió se queda en la cola', async () => {
      await login();
      api.queueLocation(1, 1, 5);
      api.queueLocation(2, 2, 5);
      fetchMock.mockResolvedValueOnce(response(200, { arrived: [] })).mockRejectedValueOnce(new TypeError('sin red'));

      await expect(api.flushQueue()).rejects.toThrow();
      expect(api.queuedLocations).toBe(1);
    });

    it('al cerrar sesión se borra la cola (no se mezclan ubicaciones entre cuentas)', async () => {
      await login();
      api.queueLocation(24, -104, 5);
      api.logout();
      expect(api.queuedLocations).toBe(0);
    });
  });
});
