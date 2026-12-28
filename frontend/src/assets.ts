/**
 * Where the big static files (drum kits, instrument packs) are fetched from. By default, the app's own address.
 * As the library grows, upload public/studio-kits and public/studio-instruments to a CDN or bucket and set
 * VITE_ASSETS_URL to it at build time; the build adds that origin to the Content-Security-Policy.
 */
const env = (import.meta as { env?: Record<string, string | undefined> }).env;

export const assetUrl = (path: string): string => {
  const base = env?.VITE_ASSETS_URL || env?.BASE_URL || '/';
  return `${base.replace(/\/*$/, '/')}${path}`;
};
