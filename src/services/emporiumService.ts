import { assetUrl } from '../utils/assetUrl';
import { SHEETS_WINS_URL, postToSheet } from './sheetsWinsService';

/**
 * Emporium checklist storage.
 * Changes are kept locally as "pending" until the Google Sheet confirms them,
 * so nothing is lost if the Sheet is unreachable or its script is outdated.
 */

type FlagMap = Record<string, boolean>;
type Field = 'owned' | 'has_skin';
const FIELDS: Field[] = ['owned', 'has_skin'];

export type EmporiumSync = 'loading' | 'saving' | 'shared' | 'local' | 'error';

export interface EmporiumState {
  accounts: string[];
  owned: Set<string>;
  hasSkin: Set<string>;
  sync: EmporiumSync;
}

const CACHE_KEY = 'bridyam-emporium-cache-v1';
const PENDING_KEYS: Record<Field, string> = {
  owned: 'bridyam-emporium-pending-v1',
  has_skin: 'bridyam-emporium-skin-pending-v1',
};

/** Accounts marked as "already has a skin" until someone changes them. */
const DEFAULTS: Record<Field, FlagMap> = {
  owned: {},
  has_skin: {
    'gem deestellirys#gem': true,
    'gem asticedicair#gem': true,
  },
};

export const emporiumKey = (username: string) => username.trim().toLowerCase();

const readJson = <T,>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};

const writeJson = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.warn('Could not save Emporium state locally:', err);
  }
};

const cache = readJson<{ accounts?: string[]; owned?: FlagMap; has_skin?: FlagMap; shared?: boolean }>(
  CACHE_KEY,
  {}
);
let accounts: string[] = Array.isArray(cache.accounts) ? cache.accounts : [];
const confirmed: Record<Field, FlagMap> = { owned: cache.owned || {}, has_skin: cache.has_skin || {} };
const pending: Record<Field, FlagMap> = {
  owned: readJson<FlagMap>(PENDING_KEYS.owned, {}),
  has_skin: readJson<FlagMap>(PENDING_KEYS.has_skin, {}),
};
let shared: boolean | null = null;
let supported: Record<Field, boolean> = { owned: false, has_skin: false };
let sync: EmporiumSync = 'loading';

const confirmedValue = (field: Field, key: string) => !!(confirmed[field][key] ?? DEFAULTS[field][key]);

const saveCache = () => writeJson(CACHE_KEY, { accounts, ...confirmed, shared });
const savePending = () => FIELDS.forEach((field) => writeJson(PENDING_KEYS[field], pending[field]));

const listeners = new Set<(state: EmporiumState) => void>();

const activeKeys = (field: Field) => {
  const merged = { ...DEFAULTS[field], ...confirmed[field], ...pending[field] };
  return new Set(Object.keys(merged).filter((key) => merged[key]));
};

const buildState = (): EmporiumState => ({
  accounts,
  owned: activeKeys('owned'),
  hasSkin: activeKeys('has_skin'),
  sync,
});

let state = buildState();

const emit = (nextSync: EmporiumSync = sync) => {
  sync = nextSync;
  state = buildState();
  listeners.forEach((listener) => listener(state));
};

export const getEmporiumState = () => state;

export const subscribeEmporium = (listener: (state: EmporiumState) => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const sortAccounts = (list: string[]) => {
  const unique = new Map<string, string>();
  list.forEach((name) => {
    const clean = String(name || '').trim();
    if (clean && clean.toUpperCase() !== 'GEM') unique.set(emporiumKey(clean), clean);
  });
  return [...unique.values()].sort((a, b) => a.localeCompare(b));
};

interface SheetEmporiumPayload {
  ok: boolean;
  data?: { account: string }[];
  emporium?: { username: string; owned: boolean; has_skin?: boolean | null }[];
  emporiumSkin?: boolean;
}

const pullFromSheet = async () => {
  const res = await fetch(`${SHEETS_WINS_URL}?resource=emporium&t=${Date.now()}`, {
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`Emporium GET failed: ${res.status}`);
  const payload: SheetEmporiumPayload = await res.json();
  if (!payload.ok) throw new Error('Emporium GET returned an error');

  const sheetAccounts = sortAccounts((payload.data || []).map((row) => row.account));
  if (sheetAccounts.length) accounts = sheetAccounts;

  shared = Array.isArray(payload.emporium);
  supported = { owned: shared, has_skin: shared && payload.emporiumSkin === true };
  if (shared) {
    confirmed.owned = {};
    confirmed.has_skin = {};
    payload.emporium!.forEach((row) => {
      const key = emporiumKey(row.username);
      confirmed.owned[key] = row.owned === true;
      if (typeof row.has_skin === 'boolean') confirmed.has_skin[key] = row.has_skin;
    });
  }
  saveCache();
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Change = { field: Field; key: string; value: boolean };

const flushPending = async () => {
  const syncable = FIELDS.filter((field) => supported[field]);
  syncable.forEach((field) => {
    Object.keys(pending[field]).forEach((key) => {
      if (confirmedValue(field, key) === pending[field][key]) delete pending[field][key];
    });
  });
  savePending();

  let failures = 0;
  for (;;) {
    const names = new Map(accounts.map((name) => [emporiumKey(name), name]));
    const batch: Change[] = [];
    syncable.forEach((field) => {
      Object.keys(pending[field]).forEach((key) => {
        // Accounts removed from the Sheet can no longer be synced.
        if (names.has(key)) batch.push({ field, key, value: pending[field][key] });
        else delete pending[field][key];
      });
    });
    savePending();
    if (!batch.length) break;

    emit('saving');
    const items = new Map<string, Record<string, string | boolean>>();
    batch.forEach(({ field, key, value }) => {
      const item = items.get(key) || { username: names.get(key)! };
      item[field] = value;
      items.set(key, item);
    });

    const isSaved = (c: Change) => confirmedValue(c.field, c.key) === c.value;
    const posted = await postToSheet({ action: 'setEmporium', items: [...items.values()] });
    let landed = false;
    for (let attempt = 0; posted && attempt < 3 && !landed; attempt++) {
      if (attempt > 0) await wait(1200);
      await pullFromSheet();
      landed = batch.every(isSaved);
    }
    // Entries that landed are done unless the user changed them meanwhile.
    batch.forEach((c) => {
      if (pending[c.field][c.key] === c.value && isSaved(c)) delete pending[c.field][c.key];
    });
    savePending();
    if (landed) {
      failures = 0;
    } else if (++failures >= 2) {
      throw new Error('Emporium changes were not confirmed by the Sheet');
    }
  }
  const leftLocal = FIELDS.some((field) => Object.keys(pending[field]).length > 0);
  emit(leftLocal ? 'local' : 'shared');
};

let running: Promise<void> | null = null;
let queued = false;

const run = (task: () => Promise<void>): Promise<void> => {
  if (running) {
    queued = true;
    return running;
  }
  running = (async () => {
    try {
      await task();
      while (queued) {
        queued = false;
        if (shared) await flushPending();
      }
    } catch (err) {
      console.warn('Emporium sync failed:', err);
      queued = false;
      emit((shared ?? cache.shared) ? 'error' : 'local');
    } finally {
      running = null;
    }
  })();
  return running;
};

const loadLocalAccounts = async () => {
  if (accounts.length) return;
  try {
    const res = await fetch(assetUrl('data/rankeds.json'));
    if (!res.ok) return;
    const data: { username: string }[] = await res.json();
    if (!accounts.length) {
      accounts = sortAccounts(data.map((row) => row.username));
      emit();
    }
  } catch (err) {
    console.warn('Could not load local accounts:', err);
  }
};

export const refreshEmporium = async () => {
  void loadLocalAccounts();
  return run(async () => {
    await pullFromSheet();
    if (shared) await flushPending();
    else emit('local');
  });
};

const setFlag = (field: Field, username: string, value: boolean) => {
  pending[field][emporiumKey(username)] = value;
  savePending();
  if (shared === false) {
    emit('local');
    return;
  }
  emit(shared ? 'saving' : sync);
  // Brief pause so quick consecutive clicks go out in one request.
  void run(async () => {
    await wait(400);
    if (shared === null) await pullFromSheet();
    if (shared) await flushPending();
    else emit('local');
  });
};

export const setEmporiumOwned = (username: string, owned: boolean) => setFlag('owned', username, owned);

export const setEmporiumHasSkin = (username: string, hasSkin: boolean) =>
  setFlag('has_skin', username, hasSkin);
