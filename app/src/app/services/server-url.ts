import { Capacitor } from '@capacitor/core';

import { environment } from '../../environments/environment';

/**
 * En el teléfono (app nativa) se usa la IP de la PC configurada en environment.
 * En el navegador se usa el mismo host desde el que se abrió la página: en la laptop es
 * "localhost", así que no importa si la IP de la PC cambia al cambiar de red.
 */
function resolve(url: string): string {
  if (Capacitor.isNativePlatform()) return url;
  const u = new URL(url);
  u.hostname = location.hostname;
  return u.toString().replace(/\/$/, '');
}

export const API_URL = resolve(environment.apiUrl);
export const GOTIFY_URL = resolve(environment.gotifyUrl);
