import * as maplibre from '/map/vendor/maplibre-gl.mjs';
import * as basemaps from '/map/vendor/basemaps.mjs';
window.__mfaMaplibre = maplibre;
window.__mfaBasemaps = basemaps;
window.dispatchEvent(new Event('mfa-map-vendor'));
