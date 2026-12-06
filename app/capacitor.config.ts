import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.fercisto.geopulse',
  appName: 'GeoPulse',
  webDir: 'www',
  android: {
    // Requerido por @capacitor-community/background-geolocation: evita que las
    // actualizaciones de ubicación se detengan tras ~5 min en segundo plano.
    useLegacyBridge: true,
  },
  server: {
    // La API (y las fotos) se sirven por http en la red local. Si la app corriera en
    // https://localhost (el valor por defecto), Android bloquearía las <img> por "mixed content";
    // allowMixedContent no basta en el WebView actual. localhost sigue siendo un contexto seguro.
    androidScheme: 'http',
  },
  plugins: {
    // fetch() pasa por HTTP nativo: sin CORS, sin bloqueo de "mixed content" y
    // sin el límite que Android impone al WebView en segundo plano.
    CapacitorHttp: { enabled: true },
  },
};

export default config;
