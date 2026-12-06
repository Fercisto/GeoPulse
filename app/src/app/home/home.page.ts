import { DecimalPipe } from '@angular/common';
import type { ElementRef } from '@angular/core';
import { Component, computed, effect, inject, NgZone, signal, untracked, viewChild } from '@angular/core';
import { Haptics } from '@capacitor/haptics';
import type { ToggleCustomEvent } from '@ionic/angular';
import {
  ActionSheetController,
  AlertController,
  IonBadge,
  IonButton,
  IonButtons,
  IonCard,
  IonCardContent,
  IonContent,
  IonFab,
  IonFabButton,
  IonHeader,
  IonIcon,
  IonItem,
  IonItemOption,
  IonItemOptions,
  IonItemSliding,
  IonLabel,
  IonList,
  IonListHeader,
  IonNote,
  IonSpinner,
  IonThumbnail,
  IonTitle,
  IonToggle,
  IonToolbar,
  NavController,
  ToastController,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import {
  alertCircleOutline,
  imagesOutline,
  cameraOutline,
  compassOutline,
  createOutline,
  locate,
  logOutOutline,
  notificationsOutline,
  optionsOutline,
  refreshOutline,
  trashOutline,
} from 'ionicons/icons';
import * as L from 'leaflet';

import { ContextService } from '../context/context.service';
import type { Place } from '../services/api.service';
import { ApiService } from '../services/api.service';
import type { LocationError } from '../services/location.service';
import { LocationService } from '../services/location.service';
import type { PhotoSource } from '../services/photo.service';
import { PhotoService } from '../services/photo.service';
import { GOTIFY_URL } from '../services/server-url';
import type { TrackedPosition } from '../services/tracking.service';
import { TrackingService } from '../services/tracking.service';

// Íconos de Leaflet: los copiamos a /assets/leaflet desde angular.json
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'assets/leaflet/marker-icon-2x.png',
  iconUrl: 'assets/leaflet/marker-icon.png',
  shadowUrl: 'assets/leaflet/marker-shadow.png',
});

const userIcon = L.divIcon({ className: 'user-dot', iconSize: [18, 18] });

@Component({
  selector: 'app-home',
  templateUrl: 'home.page.html',
  styleUrls: ['home.page.scss'],
  imports: [
    DecimalPipe,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonContent,
    IonButtons,
    IonButton,
    IonCard,
    IonCardContent,
    IonFab,
    IonFabButton,
    IonIcon,
    IonList,
    IonListHeader,
    IonItem,
    IonItemSliding,
    IonItemOptions,
    IonItemOption,
    IonLabel,
    IonNote,
    IonBadge,
    IonToggle,
    IonSpinner,
    IonThumbnail,
  ],
})
export class HomePage {
  private readonly api = inject(ApiService);
  private readonly location = inject(LocationService);
  private readonly tracker = inject(TrackingService);
  private readonly zone = inject(NgZone);
  private readonly nav = inject(NavController);
  private readonly toastCtrl = inject(ToastController);
  private readonly alertCtrl = inject(AlertController);
  private readonly actionSheetCtrl = inject(ActionSheetController);
  private readonly photos = inject(PhotoService);
  private readonly ctx = inject(ContextService);

  /** Contexto actual y decisión del motor de reglas. */
  readonly context = this.ctx.context;
  readonly decision = this.ctx.decision;
  readonly queuedCount = signal(this.api.queuedLocations);
  readonly checkingIn = signal(false);

  private readonly mapEl = viewChild.required<ElementRef<HTMLDivElement>>('map');

  readonly user = this.api.user;
  readonly gotifyUrl = GOTIFY_URL;

  // Estado de la UI
  readonly position = signal<TrackedPosition | null>(null);
  readonly error = signal<LocationError | null>(null);
  readonly loading = signal(false);
  readonly tracking = signal(false);
  readonly places = signal<Place[]>([]);
  readonly placesLoading = signal(false);

  /** Lugares guardados ordenados por distancia a mi ubicación actual. */
  readonly placesWithDistance = computed(() => {
    const pos = this.position();
    return this.places()
      .map((p) => ({
        ...p,
        distance: pos ? L.latLng(pos.lat, pos.lng).distanceTo([p.lat, p.lng]) : null,
      }))
      .sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity));
  });

  // Leaflet
  private map?: L.Map;
  private userMarker?: L.Marker;
  private accuracyCircle?: L.Circle;
  private readonly placeMarkers = new Map<number, L.Marker>();
  /** Marcador + círculo de radio de cada lugar (para quitarlos juntos). */
  private readonly placeLayers = new Map<number, L.LayerGroup>();

  // Envío de ubicación al servidor: una petición a la vez, para no duplicar avisos.
  private reporting = false;
  private pendingReport?: TrackedPosition;

  constructor() {
    addIcons({
      locate,
      refreshOutline,
      trashOutline,
      alertCircleOutline,
      logOutOutline,
      notificationsOutline,
      compassOutline,
      optionsOutline,
      cameraOutline,
      createOutline,
      imagesOutline,
    });

    // Variable "zona": el contexto necesita la posición y los lugares actuales.
    effect(() => this.ctx.setPlaces(this.places()));
    effect(() => {
      const pos = this.position();
      if (pos) this.ctx.setPosition(pos.lat, pos.lng);
    });

    // R3: si cambia la distancia entre lecturas, se reinicia el seguimiento con la nueva.
    effect(() => {
      const meters = this.decision().trackingDistanceFilter;
      untracked(() => this.tracker.setDistanceFilter(meters));
    });

    // R1: al pasar de "sin conexión" a "con conexión", se envía la cola de ubicaciones.
    // Empieza en true para que, si la app abre ya con internet, envíe lo que quedó de la sesión anterior.
    let wasOffline = true;
    effect(() => {
      const offline = this.decision().offlineMode;
      if (wasOffline && !offline) untracked(() => this.flushQueue());
      wasOffline = offline;
    });
  }

  // ---- Ciclo de vida de Ionic ----

  ionViewDidEnter(): void {
    if (!this.map) {
      this.ctx.start();
      this.initMap();
      this.loadPlaces();
      this.locateMe();
      // Si el seguimiento estaba encendido la última vez, lo reanudamos.
      if (this.tracker.wasEnabled) this.startTracking();
    }
    // Ionic anima la página; hay que recalcular el tamaño del mapa al entrar.
    this.map?.invalidateSize();
  }

  // ---- Acciones ----

  async locateMe(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const pos = await this.location.getCurrentPosition();
      const p = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy };
      this.updatePosition(p, true);
      this.report(p);
    } catch (e) {
      this.handleError(e as LocationError);
    } finally {
      this.loading.set(false);
    }
  }

  async onTrackingToggle(ev: ToggleCustomEvent): Promise<void> {
    if (!ev.detail.checked) {
      await this.stopTracking();
      return;
    }
    const ok = await this.startTracking();
    // Si falló (p. ej. permiso denegado), regresamos el toggle a "apagado".
    if (!ok) ev.target.checked = false;
  }

  async savePlaceAt(lat: number, lng: number): Promise<void> {
    if (this.decision().offlineMode) {
      this.toast('Sin conexión: no se pueden guardar lugares ahora.', 'danger');
      return;
    }
    const alert = await this.alertCtrl.create({
      header: 'Guardar lugar',
      message: `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
      inputs: [{ name: 'name', type: 'text', placeholder: 'Ej. Casa, Escuela…' }],
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        {
          text: 'Guardar',
          handler: (data: { name: string }) => {
            this.createPlace(data.name?.trim() || 'Sin nombre', lat, lng);
          },
        },
      ],
    });
    await alert.present();
  }

  saveCurrentPlace(): void {
    const pos = this.position();
    if (pos) this.savePlaceAt(pos.lat, pos.lng);
  }

  async deletePlace(id: number): Promise<void> {
    try {
      await this.api.deletePlace(id);
      this.places.update((list) => list.filter((p) => p.id !== id));
      this.placeLayers.get(id)?.remove();
      this.placeLayers.delete(id);
      this.placeMarkers.delete(id);
    } catch (e) {
      this.toast((e as Error).message, 'danger');
    }
  }

  // ---- Editar lugar (Update del CRUD) ----

  async editPlace(place: Place): Promise<void> {
    const alert = await this.alertCtrl.create({
      header: 'Editar lugar',
      inputs: [
        { name: 'name', type: 'text', value: place.name, placeholder: 'Nombre' },
        { name: 'radius', type: 'number', value: place.radius, min: 20, max: 1000, placeholder: 'Radio (m)' },
      ],
      message: 'Radio de llegada: de 20 a 1000 m.',
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        {
          text: 'Guardar',
          handler: (data: { name: string; radius: string }) => {
            const name = data.name?.trim();
            const radius = Number(data.radius);
            if (!name || !Number.isInteger(radius) || radius < 20 || radius > 1000) {
              this.toast('Escribe un nombre y un radio entero entre 20 y 1000 m.', 'danger');
              return false; // deja el diálogo abierto para corregir
            }
            this.saveEdit(place.id, name, radius);
            return true;
          },
        },
      ],
    });
    await alert.present();
  }

  private async saveEdit(id: number, name: string, radius: number): Promise<void> {
    try {
      this.replacePlace(await this.api.updatePlace(id, { name, radius }));
      this.toast('Lugar actualizado', 'success');
    } catch (e) {
      this.toast((e as Error).message, 'danger');
    }
  }

  // ---- Foto del lugar (multimedia) ----

  readonly photoBusy = signal<number | null>(null);

  photoSrc(place: Place): string | null {
    return this.api.photoSrc(place);
  }

  async choosePhoto(place: Place): Promise<void> {
    const sheet = await this.actionSheetCtrl.create({
      header: `Foto de "${place.name}"`,
      buttons: [
        { text: 'Tomar foto', icon: 'camera-outline', handler: () => this.setPhoto(place, 'camera') },
        { text: 'Elegir de la galería', icon: 'images-outline', handler: () => this.setPhoto(place, 'gallery') },
        ...(place.photo_url
          ? [
              {
                text: 'Quitar foto',
                role: 'destructive',
                icon: 'trash-outline',
                handler: () => this.removePhoto(place),
              },
            ]
          : []),
        { text: 'Cancelar', role: 'cancel' },
      ],
    });
    await sheet.present();
  }

  private async setPhoto(place: Place, source: PhotoSource): Promise<void> {
    try {
      const image = await this.photos.pick(source);
      if (!image) return; // el usuario canceló
      this.photoBusy.set(place.id);
      this.replacePlace(await this.api.uploadPlacePhoto(place.id, image));
      this.toast('Foto guardada', 'success');
    } catch (e) {
      this.toast((e as Error).message, 'danger');
    } finally {
      this.photoBusy.set(null);
    }
  }

  private async removePhoto(place: Place): Promise<void> {
    try {
      this.replacePlace(await this.api.deletePlacePhoto(place.id));
    } catch (e) {
      this.toast((e as Error).message, 'danger');
    }
  }

  /** Reemplaza un lugar en la lista y vuelve a dibujar su marcador (nombre, radio o foto cambiaron). */
  private replacePlace(updated: Place): void {
    this.places.update((list) => list.map((p) => (p.id === updated.id ? updated : p)));
    this.placeLayers.get(updated.id)?.remove();
    this.addPlaceMarker(updated);
  }

  focusPlace(place: Place): void {
    this.map?.flyTo([place.lat, place.lng], 17);
    this.placeMarkers.get(place.id)?.openPopup();
  }

  openRules(): void {
    this.nav.navigateForward('/rules');
  }

  /** R2: solo se muestra el botón cuando estás dentro de una zona y hay internet. */
  async checkIn(placeId: number): Promise<void> {
    this.checkingIn.set(true);
    try {
      const { place } = await this.api.checkIn(placeId);
      this.toast(`Check-in en "${place}" enviado`, 'success');
      Haptics.vibrate({ duration: 300 }).catch(() => undefined);
    } catch (e) {
      this.toast((e as Error).message, 'danger');
    } finally {
      this.checkingIn.set(false);
    }
  }

  openCompass(): void {
    this.nav.navigateForward('/sensors');
  }

  async logout(): Promise<void> {
    await this.stopTracking();
    this.api.logout();
    await this.nav.navigateRoot('/login');
  }

  formatDistance(m: number | null): string {
    if (m === null) return '—';
    return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(2)} km`;
  }

  // ---- Seguimiento ----

  private async startTracking(): Promise<boolean> {
    this.error.set(null);
    try {
      await this.tracker.start(
        // Los callbacks nativos corren fuera de Angular; volvemos a la zona para refrescar la UI.
        (pos) =>
          this.zone.run(() => {
            this.updatePosition(pos, false);
            this.report(pos);
          }),
        (err) => this.zone.run(() => this.handleError(err)),
        this.decision().trackingDistanceFilter,
      );
      this.tracking.set(true);
      return true;
    } catch (e) {
      this.tracking.set(false);
      this.handleError(e as LocationError);
      return false;
    }
  }

  private async stopTracking(): Promise<void> {
    await this.tracker.stop();
    this.tracking.set(false);
  }

  /**
   * Envía la ubicación al servidor. El servidor decide si llegaste a un lugar y manda
   * la notificación push por Gotify (llega aunque la app esté cerrada).
   */
  private async report(pos: TrackedPosition): Promise<void> {
    // R1: sin conexión no se intenta enviar; se guarda en la cola local.
    if (this.decision().offlineMode) {
      this.api.queueLocation(pos.lat, pos.lng, pos.accuracy);
      this.queuedCount.set(this.api.queuedLocations);
      return;
    }
    if (this.reporting) {
      this.pendingReport = pos; // solo nos importa la más reciente
      return;
    }
    this.reporting = true;
    try {
      const { arrived } = await this.api.reportLocation(pos.lat, pos.lng, pos.accuracy);
      for (const place of arrived) this.toast(`Llegaste a "${place.name}"`, 'success');
      // Vibración (actuador físico) al llegar: aviso aunque no estés viendo la pantalla.
      if (arrived.length) Haptics.vibrate({ duration: 600 }).catch(() => undefined);
    } catch {
      // Sin conexión momentánea: se reintentará con la siguiente ubicación.
    } finally {
      this.reporting = false;
      const next = this.pendingReport;
      this.pendingReport = undefined;
      if (next) this.report(next);
    }
  }

  /** R1: al volver la conexión, envía las ubicaciones que se guardaron sin internet. */
  private async flushQueue(): Promise<void> {
    if (!this.api.queuedLocations) return;
    try {
      const arrived = await this.api.flushQueue();
      this.toast('Conexión recuperada: ubicaciones pendientes enviadas', 'success');
      for (const place of arrived) this.toast(`Llegaste a "${place.name}"`, 'success');
    } catch {
      // Si vuelve a fallar, lo que falte se queda en la cola.
    } finally {
      this.queuedCount.set(this.api.queuedLocations);
    }
  }

  // ---- Lugares ----

  private async loadPlaces(): Promise<void> {
    this.placesLoading.set(true);
    try {
      const places = await this.api.getPlaces();
      this.places.set(places);
      this.placeLayers.forEach((layer) => layer.remove());
      this.placeLayers.clear();
      this.placeMarkers.clear();
      places.forEach((p) => this.addPlaceMarker(p));
    } catch (e) {
      this.toast((e as Error).message, 'danger');
    } finally {
      this.placesLoading.set(false);
    }
  }

  private async createPlace(name: string, lat: number, lng: number): Promise<void> {
    try {
      const place = await this.api.createPlace(name, lat, lng);
      this.places.update((list) => [...list, place]);
      this.addPlaceMarker(place);
      // Por si ya estás dentro del lugar recién creado.
      const pos = this.position();
      if (pos) this.report(pos);
    } catch (e) {
      this.toast((e as Error).message, 'danger');
    }
  }

  // ---- Mapa ----

  private initMap(): void {
    // Centro inicial mientras llega la ubicación real
    this.map = L.map(this.mapEl().nativeElement, { zoomControl: true }).setView([19.4326, -99.1332], 13);

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(this.map);

    // Mantener presionado (o clic derecho) sobre el mapa para guardar un lugar
    this.map.on('contextmenu', (e: L.LeafletMouseEvent) =>
      this.zone.run(() => this.savePlaceAt(e.latlng.lat, e.latlng.lng)),
    );
  }

  private addPlaceMarker(place: Place): void {
    if (!this.map) return;
    const src = this.api.photoSrc(place);
    const photo = src ? `<br><img class="popup-photo" src="${escapeHtml(src)}" alt="">` : '';
    const marker = L.marker([place.lat, place.lng]).bindPopup(`<b>${escapeHtml(place.name)}</b>${photo}`);
    // Círculo verde = radio en el que se dispara el aviso de llegada.
    const radius = L.circle([place.lat, place.lng], {
      radius: place.radius,
      weight: 1,
      color: '#2dd36f',
      fillOpacity: 0.1,
    });
    const group = L.layerGroup([radius, marker]).addTo(this.map);
    this.placeMarkers.set(place.id, marker);
    this.placeLayers.set(place.id, group);
  }

  private updatePosition(pos: TrackedPosition, center: boolean): void {
    this.position.set(pos);
    this.error.set(null);
    const latLng = L.latLng(pos.lat, pos.lng);

    if (!this.map) return;
    if (!this.userMarker) {
      this.userMarker = L.marker(latLng, { icon: userIcon, zIndexOffset: 1000 })
        .addTo(this.map)
        .bindPopup('Estás aquí');
      this.accuracyCircle = L.circle(latLng, { radius: pos.accuracy, weight: 1, fillOpacity: 0.15 }).addTo(this.map);
    } else {
      this.userMarker.setLatLng(latLng);
      this.accuracyCircle?.setLatLng(latLng).setRadius(pos.accuracy);
    }

    if (center) {
      this.map.setView(latLng, Math.max(this.map.getZoom(), 16));
    }
  }

  // ---- Errores ----

  private handleError(err: LocationError): void {
    this.error.set(err);
    if (err.kind === 'denied' || err.kind === 'disabled') {
      this.stopTracking();
    }
    this.toast(err.message, 'danger');
  }

  private async toast(message: string, color: 'success' | 'danger'): Promise<void> {
    const t = await this.toastCtrl.create({ message, color, duration: 3000, position: 'top' });
    await t.present();
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
