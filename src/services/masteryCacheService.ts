import { fetchMasteryData, updateMasteries, type MasteryData } from './apiMasteriesService';
import { CACHE_CONFIG } from '../config/cacheConfig';

type MasteryListener = (data: MasteryData[]) => void;

const masteryKey = (rankedId: number, championId: number): string =>
    `${Number(rankedId) || 0}:${Number(championId) || 0}`;

/**
 * One mastery list for Mastery, Champions, and the other pages.
 * Edits land here immediately, then get written to the Sheet.
 * Pending edits stay on top of a slower Sheet read so both screens match.
 */
class MasteryCacheService {
    private static instance: MasteryCacheService;
    private cache: MasteryData[] | null = null;
    private cacheTimestamp: number | null = null;
    private cachePromise: Promise<MasteryData[]> | null = null;
    private fetchGen = 0;
    private overrides = new Map<string, MasteryData>();
    private listeners = new Set<MasteryListener>();
    private writeQueue: Promise<unknown> = Promise.resolve();
    
    // TTL (Time To Live) de la caché en milisegundos
    // Configurado desde cacheConfig.ts
    private cacheTTL: number = CACHE_CONFIG.MASTERY_CACHE_TTL;

    private constructor() {
        console.log(`🔧 Mastery cache initialized with TTL: ${this.cacheTTL}ms (${this.cacheTTL / 1000 / 60} minutes)`);
    }

    public static getInstance(): MasteryCacheService {
        if (!MasteryCacheService.instance) {
            MasteryCacheService.instance = new MasteryCacheService();
        }
        return MasteryCacheService.instance;
    }

    /**
     * Configura el TTL (Time To Live) de la caché
     * @param milliseconds - Tiempo en milisegundos (ej: 5 * 60 * 1000 = 5 minutos)
     */
    public setCacheTTL(milliseconds: number): void {
        this.cacheTTL = milliseconds;
        console.log(`Mastery cache TTL set to ${milliseconds}ms (${milliseconds / 1000 / 60} minutes)`);
    }

    /**
     * Verifica si la caché está válida (no expirada)
     */
    private isCacheValid(): boolean {
        if (!this.cache || !this.cacheTimestamp) {
            return false;
        }
        
        const now = Date.now();
        const cacheAge = now - this.cacheTimestamp;
        const isValid = cacheAge < this.cacheTTL;
        
        if (!isValid) {
            console.log(`Mastery cache expired (age: ${cacheAge}ms, TTL: ${this.cacheTTL}ms)`);
        }
        
        return isValid;
    }

    private emit(data: MasteryData[]): void {
        this.listeners.forEach((listener) => listener(data));
    }

    private applyOverrides(data: MasteryData[]): MasteryData[] {
        if (this.overrides.size === 0) {
            return data.map((row) => ({ ...row }));
        }

        const next = data.map((row) => {
            const pending = this.overrides.get(masteryKey(row.ranked_id, row.champion_id));
            return pending ? { ...row, ...pending } : { ...row };
        });
        const seen = new Set(next.map((row) => masteryKey(row.ranked_id, row.champion_id)));

        for (const pending of this.overrides.values()) {
            const key = masteryKey(pending.ranked_id, pending.champion_id);
            if (!seen.has(key)) next.push({ ...pending });
        }

        return next;
    }

    /** Drop overrides the Sheet has already caught up with. */
    private reconcile(sheetRows: MasteryData[]): MasteryData[] {
        for (const row of sheetRows) {
            const key = masteryKey(row.ranked_id, row.champion_id);
            const pending = this.overrides.get(key);
            if (pending && Number(pending.champion_level) === Number(row.champion_level)) {
                this.overrides.delete(key);
            }
        }
        return this.applyOverrides(sheetRows);
    }

    /** Latest list, including edits that are not in the Sheet yet. */
    public getSnapshot(): MasteryData[] {
        return this.cache ? this.applyOverrides(this.cache) : this.applyOverrides([]);
    }

    public subscribe(listener: MasteryListener): () => void {
        this.listeners.add(listener);
        if (this.cache) listener(this.cache);
        return () => {
            this.listeners.delete(listener);
        };
    }

    /** Show these rows everywhere immediately, even before the Sheet responds. */
    public patchMasteries(rows: MasteryData[]): MasteryData[] {
        rows.forEach((row) => {
            this.overrides.set(masteryKey(row.ranked_id, row.champion_id), { ...row });
        });
        const merged = this.applyOverrides(this.cache ?? []);
        this.cache = merged;
        this.cacheTimestamp = Date.now();
        this.emit(merged);
        return merged;
    }

    public clearOverrides(rows: MasteryData[]): void {
        rows.forEach((row) => {
            const key = masteryKey(row.ranked_id, row.champion_id);
            const pending = this.overrides.get(key);
            if (pending && Number(pending.champion_level) === Number(row.champion_level)) {
                this.overrides.delete(key);
            }
        });
    }

    /**
     * Obtiene los datos de masteries (desde caché o backend)
     * Si múltiples páginas llaman a este método simultáneamente,
     * solo se hará UNA request al backend
     */
    public async getMasteries(): Promise<MasteryData[]> {
        // Si la caché es válida, retornarla inmediatamente
        if (this.isCacheValid() && this.cache) {
            console.log('✅ Mastery data served from cache (no backend request)');
            return Promise.resolve(this.cache);
        }

        // Si ya hay una request en proceso, esperar a que termine
        // Esto evita múltiples requests simultáneos
        if (this.cachePromise) {
            console.log('⏳ Waiting for ongoing mastery request...');
            return this.cachePromise;
        }

        // Hacer la request al backend
        console.log('🌐 Fetching mastery data from backend...');
        const gen = ++this.fetchGen;
        this.cachePromise = fetchMasteryData()
            .then(data => {
                if (gen !== this.fetchGen) {
                    return this.cache ?? data;
                }
                const merged = this.reconcile(data);
                this.cache = merged;
                this.cacheTimestamp = Date.now();
                this.cachePromise = null;
                this.emit(merged);
                console.log(`✅ Mastery cache updated (${merged.length} entries)`);
                return merged;
            })
            .catch(error => {
                if (gen === this.fetchGen) this.cachePromise = null;
                console.error('❌ Error fetching mastery data:', error);
                throw error;
            });

        return this.cachePromise;
    }

    /** Write manual edits to the Sheet without hiding them while the write finishes. */
    public persistMasteries(rows: MasteryData[]): Promise<MasteryData[]> {
        this.patchMasteries(rows);
        const run = this.writeQueue.then(() => this.writeThrough(rows));
        this.writeQueue = run.then(
            () => undefined,
            () => undefined
        );
        return run;
    }

    private async writeThrough(rows: MasteryData[]): Promise<MasteryData[]> {
        try {
            await updateMasteries(rows, 'set');
            return await this.refresh();
        } catch (error) {
            this.clearOverrides(rows);
            await this.refresh();
            throw error;
        }
    }

    public async refresh(): Promise<MasteryData[]> {
        this.invalidateCache();
        return this.getMasteries();
    }

    /**
     * Invalida la caché manualmente.
     * Pending edits are kept so a slow Sheet read cannot roll them back.
     */
    public invalidateCache(): void {
        console.log('🗑️ Mastery cache invalidated');
        this.fetchGen += 1;
        this.cache = null;
        this.cacheTimestamp = null;
        this.cachePromise = null;
    }

    /**
     * Obtiene información sobre el estado de la caché
     */
    public getCacheInfo(): {
        isValid: boolean;
        size: number;
        age: number | null;
        ttl: number;
    } {
        const now = Date.now();
        return {
            isValid: this.isCacheValid(),
            size: this.cache?.length || 0,
            age: this.cacheTimestamp ? now - this.cacheTimestamp : null,
            ttl: this.cacheTTL
        };
    }

    /**
     * Obtiene el tiempo restante hasta el próximo refresh (en milisegundos)
     * Retorna null si la caché está vacía o expirada
     */
    public getTimeUntilRefresh(): number | null {
        if (!this.cache || !this.cacheTimestamp) {
            return null;
        }

        const now = Date.now();
        const cacheAge = now - this.cacheTimestamp;
        const timeRemaining = this.cacheTTL - cacheAge;

        // Si ya expiró, retornar 0
        return timeRemaining > 0 ? timeRemaining : 0;
    }

    /**
     * Formatea el tiempo restante en un string legible
     * Ej: "2h 30m", "45m", "5m"
     */
    public getFormattedTimeUntilRefresh(): string | null {
        const timeRemaining = this.getTimeUntilRefresh();
        
        if (timeRemaining === null) {
            return null;
        }

        if (timeRemaining === 0) {
            return 'Updating...';
        }

        const hours = Math.floor(timeRemaining / (60 * 60 * 1000));
        const minutes = Math.floor((timeRemaining % (60 * 60 * 1000)) / (60 * 1000));
        const seconds = Math.floor((timeRemaining % (60 * 1000)) / 1000);

        if (hours > 0) {
            return `${hours}h ${minutes}m`;
        } else if (minutes > 0) {
            return `${minutes}m`;
        } else {
            return `${seconds}s`;
        }
    }
}

// Exportar la instancia única
export const masteryCacheService = MasteryCacheService.getInstance();

