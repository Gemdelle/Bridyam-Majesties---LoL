import { postToSheet } from './sheetsWinsService';

const SESSION_KEY = 'bridyam_visit_logged_at';
/** Avoid flooding the sheet on every refresh (still catches today vs yesterday). */
const MIN_INTERVAL_MS = 30 * 60 * 1000;

type GeoInfo = {
    city: string;
    region: string;
    country: string;
};

const looksLikeLaPlata = (city: string, region: string): boolean => {
    const strip = (s: string) =>
        s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const c = strip(city);
    const r = strip(region);
    if (c.includes('la plata') || c === 'laplata') return true;
    // Some ISPs label nearby partido / partido capital this way
    if (c.includes('tolosa') && r.includes('buenos')) return true;
    return false;
};

const fetchApproxGeo = async (): Promise<GeoInfo> => {
    try {
        const res = await fetch('https://get.geojs.io/v1/ip/geo.json', {
            cache: 'no-store',
        });
        if (!res.ok) throw new Error(`geo ${res.status}`);
        const data = (await res.json()) as {
            city?: string;
            region?: string;
            country?: string;
            country_code?: string;
        };
        return {
            city: String(data.city || '').trim(),
            region: String(data.region || '').trim(),
            country: String(data.country || data.country_code || '').trim(),
        };
    } catch {
        try {
            const res = await fetch('https://ipwho.is/', { cache: 'no-store' });
            if (!res.ok) throw new Error(`ipwho ${res.status}`);
            const data = (await res.json()) as {
                success?: boolean;
                city?: string;
                region?: string;
                country?: string;
            };
            if (data.success === false) throw new Error('ipwho failed');
            return {
                city: String(data.city || '').trim(),
                region: String(data.region || '').trim(),
                country: String(data.country || '').trim(),
            };
        } catch {
            return { city: '', region: '', country: '' };
        }
    }
};

const shortDevice = (): string => {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    if (/iPhone|iPad/i.test(ua)) return 'iOS';
    if (/Android/i.test(ua)) return 'Android';
    if (/Windows/i.test(ua)) return 'Windows';
    if (/Mac OS/i.test(ua)) return 'Mac';
    if (/Linux/i.test(ua)) return 'Linux';
    return ua.slice(0, 80) || 'unknown';
};

/**
 * Fire-and-forget visit log → VISITS tab on the Sheet.
 * One row per browser session / 30 min: WHEN, city, LA_PLATA yes/no.
 */
export const logPageVisit = async (): Promise<void> => {
    try {
        const now = Date.now();
        const last = Number(sessionStorage.getItem(SESSION_KEY) || 0);
        if (last && now - last < MIN_INTERVAL_MS) return;
        sessionStorage.setItem(SESSION_KEY, String(now));

        const geo = await fetchApproxGeo();
        const timezone =
            Intl.DateTimeFormat().resolvedOptions().timeZone || '';
        const laPlata = looksLikeLaPlata(geo.city, geo.region);

        await postToSheet({
            action: 'appendVisit',
            visit: {
                when: new Date().toISOString(),
                city: geo.city || '?',
                region: geo.region || '',
                country: geo.country || '',
                laPlata,
                timezone,
                path:
                    typeof window !== 'undefined'
                        ? window.location.pathname
                        : '',
                device: shortDevice(),
            },
        });
    } catch (err) {
        console.warn('Visit log skipped:', err);
    }
};
