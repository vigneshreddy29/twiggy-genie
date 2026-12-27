/**
 * Finds which supported city the person is near, inside their own browser.
 * Twiggy delivers in six cities, so the nearest centre is enough: no map service is asked, and the coordinates are
 * compared here and then dropped. They are never stored, sent to our server or shown to the AI.
 */
export interface Place { name: string; lat: number; lng: number }
export type Found =
  | { ok: true; city: string }
  | { ok: false; why: 'unsupported'; nearest: string; km: number }
  | { ok: false; why: 'vague'; nearest: string }
  | { ok: false; why: 'denied' | 'unavailable' | 'timeout' | 'insecure' | 'missing' };

/** Wide enough for the suburbs around each city, such as Gurugram or Thane, and far less than the gap between Mumbai and Pune. */
export const REACH_KM = 35;
const QUICK_MS = 8_000, PRECISE_MS = 12_000;

export function kmBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 12_742 * Math.asin(Math.sqrt(h));
}

export function cityNear(places: Place[], at: { lat: number; lng: number; accuracyMetres: number }): Found {
  if (![at.lat, at.lng].every(Number.isFinite) || !places.length) return { ok: false, why: 'unavailable' };
  const [first] = places.map((p) => ({ name: p.name, km: kmBetween(at, p) })).sort((a, b) => a.km - b.km);
  // A guess this rough, often from the internet provider's address, could name the wrong city, so the person is asked.
  if (!(at.accuracyMetres <= REACH_KM * 1000)) return { ok: false, why: 'vague', nearest: first!.name };
  return first!.km <= REACH_KM ? { ok: true, city: first!.name } : { ok: false, why: 'unsupported', nearest: first!.name, km: Math.round(first!.km / 10) * 10 };
}

interface Geo {
  getCurrentPosition(
    done: (p: { coords: { latitude: number; longitude: number; accuracy: number } }) => void,
    failed: (e: { code: number }) => void, options: object): void;
}
/**
 * Only when the person clicks. Never watches, and never rejects: every failure comes back as a reason.
 * The quick answer is enough for a city. Many laptops first give a rough one or none, so then the precise one is asked for.
 */
export async function locate(places: Place[], geo: Geo | undefined, secure: boolean): Promise<Found> {
  if (!secure) return { ok: false, why: 'insecure' };
  if (!geo) return { ok: false, why: 'missing' };
  const quick = await position(places, geo, { enableHighAccuracy: false, timeout: QUICK_MS, maximumAge: 0 });
  if (quick.ok || !['vague', 'timeout', 'unavailable'].includes(quick.why)) return quick;
  const precise = await position(places, geo, { enableHighAccuracy: true, timeout: PRECISE_MS, maximumAge: 0 });
  return precise.ok || precise.why === 'unsupported' || quick.why !== 'vague' ? precise : quick;
}
function position(places: Place[], geo: Geo, options: object): Promise<Found> {
  return new Promise((done) => {
    try {
      geo.getCurrentPosition(
        ({ coords }) => done(cityNear(places, { lat: coords.latitude, lng: coords.longitude, accuracyMetres: coords.accuracy })),
        (e) => done({ ok: false, why: e.code === 1 ? 'denied' : e.code === 3 ? 'timeout' : 'unavailable' }),
        options);
    } catch { done({ ok: false, why: 'unavailable' }); }
  });
}

export function explain(found: Found): string {
  if (found.ok) return `You seem to be near ${found.city}.`;
  if (found.why === 'unsupported') return `Twiggy does not deliver where you are yet. The nearest city is ${found.nearest}, about ${found.km.toLocaleString('en-IN')} km away. You can still choose a city to order for.`;
  if (found.why === 'vague') return `Your browser only knows your rough area. The nearest city we deliver in is ${found.nearest}. If that is wrong, choose your city.`;
  return {
    denied: 'Location is blocked for this site. Choose your city instead, or allow location in your browser settings.',
    unavailable: 'Your device could not find its location. Choose your city instead.',
    timeout: 'Finding your location took too long. Try again, or choose your city.',
    insecure: 'Browsers share location only on a secure (https) page. Choose your city instead.',
    missing: 'This browser cannot share a location. Choose your city instead.',
  }[found.why];
}
