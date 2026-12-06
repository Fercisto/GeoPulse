import { Injectable } from '@angular/core';

import { API_URL } from './server-url';

export interface User {
  id: number;
  name: string;
  email: string;
}

export interface Session {
  token: string;
  user: User;
}

export interface Place {
  id: number;
  name: string;
  lat: number;
  lng: number;
  radius: number;
  /** Ruta relativa de la foto en el servidor (ej. "/uploads/abc.jpg") o null. */
  photo_url?: string | null;
}

export interface LocationReport {
  arrived: { id: number; name: string; distance: number }[];
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const SESSION_KEY = 'geopulse.session';
const QUEUE_KEY = 'geopulse.locationQueue';
const QUEUE_MAX = 50;

interface QueuedLocation {
  lat: number;
  lng: number;
  accuracy: number;
}

/**
 * Cliente de la API PHP. Guarda la sesión (JWT) en localStorage.
 * Con CapacitorHttp activado, en el teléfono fetch() usa HTTP nativo.
 */
@Injectable({ providedIn: 'root' })
export class ApiService {
  private session: Session | null = this.loadSession();
  /** Se invoca cuando el servidor responde 401 (token vencido o inválido). */
  onUnauthorized?: () => void;

  get user(): User | null {
    return this.session?.user ?? null;
  }

  get isLoggedIn(): boolean {
    return this.session !== null;
  }

  // ---- Autenticación ----

  async login(email: string, password: string): Promise<User> {
    return this.startSession(await this.request<Session>('POST', '/auth/login', { email, password }, false));
  }

  async register(name: string, email: string, password: string): Promise<User> {
    return this.startSession(await this.request<Session>('POST', '/auth/register', { name, email, password }, false));
  }

  logout(): void {
    this.session = null;
    try {
      localStorage.removeItem(SESSION_KEY);
      // La cola es de este usuario: si no se borra, se enviaría con la cuenta del siguiente.
      localStorage.removeItem(QUEUE_KEY);
    } catch {
      /* almacenamiento no disponible */
    }
  }

  // ---- Lugares ----

  getPlaces(): Promise<Place[]> {
    return this.request<Place[]>('GET', '/places');
  }

  createPlace(name: string, lat: number, lng: number): Promise<Place> {
    return this.request<Place>('POST', '/places', { name, lat, lng });
  }

  deletePlace(id: number): Promise<void> {
    return this.request<void>('DELETE', `/places/${id}`);
  }

  /** Update del CRUD: cambia el nombre y/o el radio. */
  updatePlace(id: number, changes: { name?: string; radius?: number }): Promise<Place> {
    return this.request<Place>('PUT', `/places/${id}`, changes);
  }

  /** Sube (o reemplaza) la foto del lugar. `image` va en base64. */
  uploadPlacePhoto(id: number, image: string): Promise<Place> {
    return this.request<Place>('PUT', `/places/${id}/photo`, { image });
  }

  deletePlacePhoto(id: number): Promise<Place> {
    return this.request<Place>('DELETE', `/places/${id}/photo`);
  }

  /** URL absoluta de la foto para usarla en un <img>, o null si no tiene. */
  photoSrc(place: Place): string | null {
    return place.photo_url ? API_URL + place.photo_url : null;
  }

  // ---- Ubicación ----

  /** Reporta la ubicación; el servidor decide si llegaste a un lugar y envía la notificación. */
  reportLocation(lat: number, lng: number, accuracy: number): Promise<LocationReport> {
    return this.request<LocationReport>('POST', '/location', { lat, lng, accuracy });
  }

  /** Regla R2: avisa por Gotify que hiciste check-in (el servidor valida que estés dentro). */
  checkIn(placeId: number): Promise<{ ok: boolean; place: string }> {
    return this.request('POST', '/checkin', { place_id: placeId });
  }

  // ---- Cola sin conexión (regla R1) ----

  /** Guarda una ubicación para enviarla cuando vuelva internet. Conserva las últimas 50. */
  queueLocation(lat: number, lng: number, accuracy: number): void {
    const queue = [...this.readQueue(), { lat, lng, accuracy }].slice(-QUEUE_MAX);
    this.writeQueue(queue);
  }

  get queuedLocations(): number {
    return this.readQueue().length;
  }

  /** Envía en orden las ubicaciones encoladas. Devuelve las llegadas que detectó el servidor. */
  async flushQueue(): Promise<LocationReport['arrived']> {
    const arrived: LocationReport['arrived'] = [];
    let queue = this.readQueue();
    while (queue.length) {
      const { lat, lng, accuracy } = queue[0];
      const report = await this.reportLocation(lat, lng, accuracy); // si falla, el resto queda en la cola
      arrived.push(...report.arrived);
      queue = queue.slice(1);
      this.writeQueue(queue);
    }
    return arrived;
  }

  private readQueue(): QueuedLocation[] {
    try {
      return JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '[]') as QueuedLocation[];
    } catch {
      return [];
    }
  }

  private writeQueue(queue: QueuedLocation[]): void {
    try {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
    } catch {
      /* almacenamiento no disponible */
    }
  }

  // ---- Interno ----

  private async request<T>(method: string, path: string, body?: unknown, auth = true): Promise<T> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (auth && this.session) headers['Authorization'] = `Bearer ${this.session.token}`;

    let res: Response;
    try {
      res = await fetch(API_URL + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new ApiError(0, 'No se pudo conectar con el servidor. ¿Estás en la misma red Wi-Fi que la PC?');
    }

    if (res.status === 204) return undefined as T;

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401 && auth) {
        this.logout();
        this.onUnauthorized?.();
      }
      throw new ApiError(res.status, data?.error ?? `Error ${res.status}`);
    }
    return data as T;
  }

  private startSession(session: Session): User {
    this.session = session;
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch {
      /* almacenamiento no disponible */
    }
    return session.user;
  }

  private loadSession(): Session | null {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      return raw ? (JSON.parse(raw) as Session) : null;
    } catch {
      return null;
    }
  }
}
