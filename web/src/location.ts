/**
 * Finds which supported city the person is near, inside their own browser.
 * Twiggy delivers in six cities, so the nearest centre is enough: no map service is asked, and the coordinates are
 * compared here and then dropped. They are never stored, sent to our server or shown to the AI.
 */
export interface Place { name: string; lat: number; lng: number }
export type Found =
  | { ok: true; city: string }
  | { ok: false; why: 'unsupported'; nearest: string; km: number }
  | { ok: false; why: 'denied' | 'unavailable' | 'timeout' | 'vague' | 'insecure' | 'missing' };

/** Wide enough for the suburbs around each city, such as Gurugram or Thane, and far less than the gap between Mumbai and Pune. */
export const REACH_KM = 35;
const WAIT_MS = 10_000;

export function kmBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 12_742 * Math.asin(Math.sqrt(h));
}

export function cityNear(places: Place[], at: { lat: number; lng: number; accuracyMetres: number }): Found {
  if (![at.lat, at.lng].every(Number.isFinite) || !places.length) return { ok: false, why: 'unavailable' };
  // A guess this rough, often from the internet provider's address, could name the wrong city.
  if (!(at.accuracyMetres <= REACH_KM * 1000)) return { ok: false, why: 'vague' };
  const [first] = places.map((p) => ({ name: p.name, km: kmBetween(at, p) })).sort((a, b) => a.km - b.km);
  return first!.km <= REACH_KM ? { ok: true, city: first!.name } : { ok: false, why: 'unsupported', nearest: first!.name, km: Math.round(first!.km / 10) * 10 };
}

interface Geo {
  getCurrentPosition(
    done: (p: { coords: { latitude: number; longitude: number; accuracy: number } }) => void,
    failed: (e: { code: number }) => void, options: object): void;
}
/** Asks once, only when the person clicks. Never watches, and never rejects: every failure comes back as a reason. */
export function locate(places: Place[], geo: Geo | undefined, secure: boolean): Promise<Found> {
  if (!secure) return Promise.resolve({ ok: false, why: 'insecure' });
  if (!geo) return Promise.resolve({ ok: false, why: 'missing' });
  return new Promise((done) => {
    try {
      geo.getCurrentPosition(
        ({ coords }) => done(cityNear(places, { lat: coords.latitude, lng: coords.longitude, accuracyMetres: coords.accuracy })),
        (e) => done({ ok: false, why: e.code === 1 ? 'denied' : e.code === 3 ? 'timeout' : 'unavailable' }),
        { enableHighAccuracy: false, timeout: WAIT_MS, maximumAge: 300_000 });
    } catch { done({ ok: false, why: 'unavailable' }); }
  });
}

export function explain(found: Found): string {
  if (found.ok) return `You seem to be near ${found.city}.`;
  if (found.why === 'unsupported') return `Twiggy does not deliver where you are yet. The nearest city is ${found.nearest}, about ${found.km.toLocaleString('en-IN')} km away. You can still choose a city to order for.`;
  return {
    denied: 'Location is blocked for this site. Choose your city instead, or allow location in your browser settings.',
    unavailable: 'Your device could not find its location. Choose your city instead.',
    timeout: 'Finding your location took too long. Try again, or choose your city.',
    vague: 'Your browser only knows your rough area, so we would be guessing. Choose your city instead.',
    insecure: 'Browsers share location only on a secure (https) page. Choose your city instead.',
    missing: 'This browser cannot share a location. Choose your city instead.',
  }[found.why];
}
