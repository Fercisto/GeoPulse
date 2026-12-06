import { Injectable } from '@angular/core';
import type { MediaResult } from '@capacitor/camera';
import { Camera } from '@capacitor/camera';
import { Capacitor } from '@capacitor/core';
import { Filesystem } from '@capacitor/filesystem';

export type PhotoSource = 'camera' | 'gallery';

/** Error de la cámara con un mensaje listo para mostrar al usuario. */
export class PhotoError extends Error {}

/** Códigos de @capacitor/camera (ver la sección "Errors" de su README). */
const CANCELED = ['OS-PLUG-CAMR-0006', 'OS-PLUG-CAMR-0013'];
const NO_PERMISSION = ['OS-PLUG-CAMR-0003', 'OS-PLUG-CAMR-0005'];
const NO_CAMERA = 'OS-PLUG-CAMR-0007';

/** Tamaño máximo (px) de la foto: suficiente para verla en el teléfono y pesa poco al subirla. */
const MAX_SIDE = 1280;

/**
 * Toma o elige una foto y la devuelve en base64, lista para subir.
 * Devuelve null si el usuario cancela (no es un error).
 */
@Injectable({ providedIn: 'root' })
export class PhotoService {
  private readonly isNative = Capacitor.isNativePlatform();

  async pick(source: PhotoSource): Promise<string | null> {
    // La galería usa el selector de fotos del sistema, que no requiere permiso; la cámara sí.
    if (this.isNative && source === 'camera') await this.ensureCameraPermission();

    let media: MediaResult | undefined;
    const options = {
      quality: 70,
      targetWidth: MAX_SIDE,
      targetHeight: MAX_SIDE,
      correctOrientation: true,
      webUseInput: true, // en el navegador: selector de archivos
    };
    try {
      media =
        source === 'camera' ? await Camera.takePhoto(options) : (await Camera.chooseFromGallery(options)).results[0];
    } catch (e) {
      return this.handleError(e);
    }
    if (!media) return null; // galería cerrada sin elegir nada

    // En Android/iOS `thumbnail` es una miniatura: la foto completa se lee del archivo.
    // En el navegador `thumbnail` ya trae la imagen completa.
    if (this.isNative && media.uri) {
      const file = await Filesystem.readFile({ path: media.uri });
      return typeof file.data === 'string' ? file.data : blobToBase64(file.data);
    }
    if (media.thumbnail) return media.thumbnail;
    throw new PhotoError('No se pudo leer la foto.');
  }

  private async ensureCameraPermission(): Promise<void> {
    let { camera } = await Camera.checkPermissions();
    if (camera === 'prompt' || camera === 'prompt-with-rationale') {
      ({ camera } = await Camera.requestPermissions({ permissions: ['camera'] }));
    }
    if (camera === 'denied') throw new PhotoError(this.deniedMessage('camera'));
  }

  private handleError(e: unknown): null {
    const err = e as { code?: string; message?: string };
    if (CANCELED.includes(err.code ?? '') || /cancel/i.test(err.message ?? '')) return null;
    if (NO_PERMISSION.includes(err.code ?? '')) throw new PhotoError(this.deniedMessage('camera'));
    if (err.code === NO_CAMERA) throw new PhotoError('Este dispositivo no tiene cámara.');
    throw new PhotoError(err.message || 'No se pudo obtener la foto.');
  }

  private deniedMessage(source: PhotoSource): string {
    const what = source === 'camera' ? 'la cámara' : 'tus fotos';
    return `Permiso para usar ${what} denegado. Actívalo en Ajustes > Apps > GeoPulse > Permisos.`;
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new PhotoError('No se pudo leer la foto.'));
    reader.readAsDataURL(blob);
  });
}
