import crypto from 'node:crypto';
import type {
  EmbySourceConfig,
  GuangyaSourceConfig,
  MediaItem,
  MediaSource,
  RemoteEntry,
  ScanProgressEvent,
} from '../shared/types';
import {
  getBaseNameWithoutExt,
  getExtension,
  isBackdropImageName,
  isNfoFile,
  isPosterImageName,
  isSubtitleFile,
  isVideoFile,
} from '../shared/video-utils';
import { embyProvider, getProvider } from './providers';
import type { MetadataManager } from './metadata/metadata-manager';
import { parseMediaFilename } from './metadata/filename-parser';
import type { AppStore } from './store';

const MAX_SCAN_DEPTH = 6;
const MAX_SCAN_FOLDERS = 250;

function makeMediaId(sourceId: string, remoteId: string): string {
  return crypto.createHash('sha1').update(`${sourceId}::${remoteId}`).digest('hex').slice(0, 20);
}

function encodeSiblingAssetRef(source: MediaSource, entry: RemoteEntry): string {
  if (source.type === 'local') return `local-file://${entry.path}`;
  if (source.type === 'webdav') return `webdav-file://${entry.path}`;
  return entry.thumbnailUrl || '';
}

export class LibraryScanner {
  constructor(
    private readonly store: AppStore,
    private readonly metadataManager: MetadataManager,
    private readonly emitProgress: (ev: ScanProgressEvent) => void,
  ) {}

  async scanSource(
    source: MediaSource,
    rootFolderIdOrPath?: string,
  ): Promise<{ added: number; updated: number; total: number }> {
    this.emitProgress({
      sourceId: source.id,
      phase: 'scanning',
      processed: 0,
      total: 0,
      currentItem: `正在连接 ${source.name}...`,
    });

    const discovered: MediaItem[] = [];
    const onSourceConfigUpdated = async (updatedSource: MediaSource) => {
      await this.store.upsertSource(updatedSource);
    };

    try {
      if (source.type === 'emby') {
        const embyCfg = source.config as EmbySourceConfig;
        const targetParentId = rootFolderIdOrPath || embyCfg.rootLibraryId || undefined;
        const entries = await embyProvider.listAllPlayableItems(source, targetParentId);
        for (const e of entries) {
          discovered.push(this.buildMediaItem(source, e, '/'));
        }
      } else if (
        source.type === 'guangya' &&
        !rootFolderIdOrPath &&
        !(source.config as GuangyaSourceConfig).rootFolderId &&
        (source.config as GuangyaSourceConfig).useAllVideosMode !== false
      ) {
        const provider = getProvider('guangya');
        const entries = await provider.listDirectory(source, '*', { onSourceConfigUpdated });
        for (const e of entries) {
          if (!e.isDirectory && isVideoFile(e.name)) {
            discovered.push(this.buildMediaItem(source, e, '/'));
          }
        }
      } else {
        await this.scanRecursive(source, rootFolderIdOrPath, 0, { visited: 0 }, discovered, onSourceConfigUpdated);
      }
    } catch (err) {
      this.emitProgress({
        sourceId: source.id,
        phase: 'error',
        processed: 0,
        total: 0,
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }

    let added = 0;
    let updated = 0;
    const toSave: MediaItem[] = [];

    for (const item of discovered) {
      const existing = this.store.getItem(item.id);
      if (existing) {
        updated += 1;
        // Preserve already scraped rich metadata unless it's Emby refreshing
        const keepMeta =
          existing.metadata.scrapedAt &&
          existing.metadata.metadataSource !== 'parsed' &&
          source.type !== 'emby';
        toSave.push({
          ...item,
          addedAt: existing.addedAt,
          metadata: keepMeta ? existing.metadata : item.metadata,
        });
      } else {
        added += 1;
        toSave.push(item);
      }
    }

    await this.store.upsertItems(toSave);

    // Auto scrape newly added items if enabled
    const settings = this.store.getSettings();
    if (settings.autoScrapeOnScan && toSave.length > 0) {
      const needScrape = toSave.filter(
        (i) => !i.metadata.scrapedAt || (i.metadata.metadataSource === 'parsed' && !i.metadata.posterUrl),
      );
      for (let i = 0; i < needScrape.length; i += 1) {
        const current = needScrape[i];
        this.emitProgress({
          sourceId: source.id,
          phase: 'scraping',
          processed: i + 1,
          total: needScrape.length,
          currentItem: current.metadata.title,
        });
        try {
          const scraped = await this.metadataManager.scrapeItem(current, source, settings);
          await this.store.upsertItem(scraped);
        } catch {
          // continue scraping remaining items
        }
      }
    }

    const totalForSource = this.store.listItems().filter((i) => i.sourceId === source.id).length;
    await this.store.upsertSource({
      ...source,
      lastSyncedAt: Date.now(),
      itemCount: totalForSource,
    });

    this.emitProgress({
      sourceId: source.id,
      phase: 'done',
      processed: discovered.length,
      total: discovered.length,
    });

    return { added, updated, total: discovered.length };
  }

  private async scanRecursive(
    source: MediaSource,
    folderIdOrPath: string | undefined,
    depth: number,
    budget: { visited: number },
    out: MediaItem[],
    onSourceConfigUpdated: (s: MediaSource) => Promise<void>,
  ): Promise<void> {
    if (depth > MAX_SCAN_DEPTH || budget.visited >= MAX_SCAN_FOLDERS) return;
    budget.visited += 1;

    const provider = getProvider(source.type);
    const entries = await provider.listDirectory(source, folderIdOrPath, { onSourceConfigUpdated });

    // Collect sibling NFOs, posters, backdrops, and subtitles in this folder
    const folderLabel = folderIdOrPath || '/';
    let folderPoster: RemoteEntry | undefined;
    let folderBackdrop: RemoteEntry | undefined;
    let tvShowNfo: RemoteEntry | undefined;
    const nfosByBase = new Map<string, RemoteEntry>();
    const subtitles: RemoteEntry[] = [];
    const videos: RemoteEntry[] = [];
    const subdirs: RemoteEntry[] = [];

    for (const entry of entries) {
      if (entry.isDirectory) {
        subdirs.push(entry);
      } else if (isVideoFile(entry.name)) {
        videos.push(entry);
      } else if (isSubtitleFile(entry.name)) {
        subtitles.push(entry);
      } else if (isNfoFile(entry.name)) {
        const lower = entry.name.toLowerCase();
        if (lower === 'tvshow.nfo' || lower === 'movie.nfo') {
          tvShowNfo = entry;
        } else {
          nfosByBase.set(getBaseNameWithoutExt(entry.name).toLowerCase(), entry);
        }
      } else if (isPosterImageName(entry.name) && !folderPoster) {
        folderPoster = entry;
      } else if (isBackdropImageName(entry.name) && !folderBackdrop) {
        folderBackdrop = entry;
      }
    }

    for (const vid of videos) {
      const base = getBaseNameWithoutExt(vid.name).toLowerCase();
      const matchedNfo = nfosByBase.get(base) || tvShowNfo;
      const matchedSubs = subtitles
        .filter((s) => {
          const sb = getBaseNameWithoutExt(s.name).toLowerCase();
          return sb === base || sb.startsWith(`${base}.`) || videos.length === 1;
        })
        .map((s) => ({
          name: s.name,
          remoteId: s.id,
          remotePath: s.path,
          format: getExtension(s.name).slice(1) as 'srt' | 'vtt' | 'ass' | 'ssa',
        }));

      const item = this.buildMediaItem(source, vid, folderLabel);
      if (matchedNfo) item.nfoPath = matchedNfo.id;
      if (folderPoster) item.siblingPosterPath = encodeSiblingAssetRef(source, folderPoster);
      if (folderBackdrop) item.siblingBackdropPath = encodeSiblingAssetRef(source, folderBackdrop);
      if (matchedSubs.length) item.subtitles = matchedSubs;

      out.push(item);
      this.emitProgress({
        sourceId: source.id,
        phase: 'scanning',
        processed: out.length,
        total: out.length,
        currentItem: vid.name,
      });
    }

    for (const dir of subdirs) {
      await this.scanRecursive(source, dir.id, depth + 1, budget, out, onSourceConfigUpdated);
    }
  }

  private buildMediaItem(source: MediaSource, entry: RemoteEntry, folderPath: string): MediaItem {
    const parsed = parseMediaFilename(entry.name, folderPath);
    const now = Date.now();
    const embyMeta = entry.embyMetadata;

    return {
      id: makeMediaId(source.id, entry.id),
      sourceId: source.id,
      sourceType: source.type,
      remoteId: entry.id,
      remotePath: entry.path,
      fileName: entry.name,
      fileSize: entry.size,
      folderPath,
      cloudThumbnailUrl: entry.thumbnailUrl,
      metadata: {
        title: embyMeta?.title || parsed.title,
        originalTitle: embyMeta?.originalTitle,
        year: embyMeta?.year ?? parsed.year,
        mediaType: embyMeta?.mediaType ?? parsed.mediaType,
        overview: embyMeta?.overview,
        rating: embyMeta?.rating,
        genres: embyMeta?.genres,
        posterUrl: embyMeta?.posterUrl || (source.type !== 'emby' ? entry.thumbnailUrl : undefined),
        backdropUrl: embyMeta?.backdropUrl,
        season: embyMeta?.season ?? parsed.season,
        episode: embyMeta?.episode ?? parsed.episode,
        episodeTitle: embyMeta?.episodeTitle,
        seriesTitle: embyMeta?.seriesTitle ?? (parsed.mediaType === 'tv' ? parsed.title : undefined),
        seriesId: embyMeta?.seriesId,
        runtimeSec: embyMeta?.runtimeSec ?? entry.durationSec,
        resolution: embyMeta?.resolution ?? parsed.resolution,
        videoCodec: embyMeta?.videoCodec ?? parsed.videoCodec,
        hdrTag: embyMeta?.hdrTag ?? parsed.hdrTag,
        metadataSource: embyMeta?.metadataSource ?? (entry.thumbnailUrl ? 'cloud' : 'parsed'),
        externalIds: embyMeta?.externalIds,
        scrapedAt: embyMeta ? now : undefined,
      },
      addedAt: now,
      updatedAt: now,
    };
  }
}
