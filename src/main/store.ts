import fs from 'node:fs/promises';
import path from 'node:path';
import type { AppSettings, MediaItem, MediaSource, WatchProgress } from '../shared/types';

export interface AppDatabase {
  version: number;
  sources: MediaSource[];
  items: Record<string, MediaItem>;
  progress: Record<string, WatchProgress>;
  settings: AppSettings;
}

export const DEFAULT_SETTINGS: AppSettings = {
  posterPriority: ['emby', 'nfo', 'tmdb', 'bangumi', 'douban', 'cloud'],
  tmdbApiKey: '',
  // Users in Mainland China can override with their own TMDB reverse proxy / mirror
  tmdbApiBaseUrl: 'https://api.themoviedb.org/3',
  tmdbImageBaseUrl: 'https://image.tmdb.org/t/p',
  enableBangumi: true,
  enableDouban: true,
  enableNfo: true,
  enableCloudThumbnails: true,
  mpvPath: '',
  preferredPlayer: 'auto',
  mpvDisplayMode: 'embedded',
  mpvVo: 'gpu-next',
  mpvHwdec: 'auto-safe',
  mpvHdrMode: 'auto',
  autoScrapeOnScan: true,
};

export class AppStore {
  private readonly filePath: string;
  private db: AppDatabase;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(userDataDir: string) {
    this.filePath = path.join(userDataDir, 'open-vidhub-db.json');
    this.db = {
      version: 1,
      sources: [],
      items: {},
      progress: {},
      settings: { ...DEFAULT_SETTINGS },
    };
  }

  async init(): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<AppDatabase>;
      this.db = {
        version: 1,
        sources: Array.isArray(parsed.sources) ? parsed.sources : [],
        items: parsed.items && typeof parsed.items === 'object' ? parsed.items : {},
        progress: parsed.progress && typeof parsed.progress === 'object' ? parsed.progress : {},
        settings: { ...DEFAULT_SETTINGS, ...(parsed.settings ?? {}) },
      };
    } catch {
      await this.persist();
    }
  }

  private async persist(): Promise<void> {
    const snapshot = JSON.stringify(this.db, null, 2);
    this.writeQueue = this.writeQueue.then(async () => {
      const tmpPath = `${this.filePath}.tmp`;
      await fs.writeFile(tmpPath, snapshot, 'utf8');
      await fs.rename(tmpPath, this.filePath);
    });
    await this.writeQueue;
  }

  // --- Sources ---
  listSources(): MediaSource[] {
    return [...this.db.sources];
  }

  getSource(id: string): MediaSource | undefined {
    return this.db.sources.find((s) => s.id === id);
  }

  async upsertSource(source: MediaSource): Promise<MediaSource> {
    const idx = this.db.sources.findIndex((s) => s.id === source.id);
    if (idx >= 0) {
      this.db.sources[idx] = source;
    } else {
      this.db.sources.push(source);
    }
    await this.persist();
    return source;
  }

  async deleteSource(id: string): Promise<void> {
    this.db.sources = this.db.sources.filter((s) => s.id !== id);
    for (const [mediaId, item] of Object.entries(this.db.items)) {
      if (item.sourceId === id) {
        delete this.db.items[mediaId];
        delete this.db.progress[mediaId];
      }
    }
    await this.persist();
  }

  // --- Media Items ---
  listItems(): MediaItem[] {
    return Object.values(this.db.items).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  getItem(mediaId: string): MediaItem | undefined {
    return this.db.items[mediaId];
  }

  async upsertItems(items: MediaItem[]): Promise<void> {
    for (const item of items) {
      this.db.items[item.id] = item;
    }
    await this.persist();
  }

  async upsertItem(item: MediaItem): Promise<MediaItem> {
    this.db.items[item.id] = item;
    await this.persist();
    return item;
  }

  // --- Watch Progress ---
  getAllProgress(): Record<string, WatchProgress> {
    return { ...this.db.progress };
  }

  getProgress(mediaId: string): WatchProgress | undefined {
    return this.db.progress[mediaId];
  }

  async setProgress(progress: WatchProgress): Promise<WatchProgress> {
    this.db.progress[progress.mediaId] = progress;
    await this.persist();
    return progress;
  }

  // --- Settings ---
  getSettings(): AppSettings {
    return { ...this.db.settings };
  }

  async saveSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
    this.db.settings = { ...this.db.settings, ...patch };
    await this.persist();
    return this.getSettings();
  }
}
