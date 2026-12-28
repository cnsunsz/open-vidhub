import type {
  AppSettings,
  MediaItem,
  MediaMetadata,
  MediaSource,
  MediaType,
  MetadataSearchCandidate,
  PosterProviderName,
} from '../../shared/types';
import { getProvider, webDavProvider } from '../providers';
import type { StreamProxyServer } from '../stream-proxy';
import { parseNfoXml } from './nfo-parser';
import { searchBangumi, searchDouban, searchTmdb } from './scrapers';

export class MetadataManager {
  constructor(private readonly proxy: StreamProxyServer) {}

  /**
   * Wrap any image URL (local, WebDAV, Emby, Douban, TMDB, cloud) into a clean local proxy URL
   * so authentication headers, Referer rules, and disk caching work transparently.
   */
  resolveDisplayImageUrl(
    rawUrl: string | undefined,
    source?: MediaSource,
    isLocalFilePath = false,
  ): string | undefined {
    if (!rawUrl) return undefined;
    if (rawUrl.startsWith(this.proxy.baseUrl)) return rawUrl;

    if (isLocalFilePath) {
      return this.proxy.registerImage({ kind: 'local', filePath: rawUrl });
    }

    const headers = source ? getProvider(source.type).getImageProxyHeaders?.(source) : undefined;
    return this.proxy.registerImage({
      kind: 'remote',
      url: rawUrl,
      headers,
    });
  }

  /**
   * Hydrate proxy URLs for an existing MediaItem before sending to the renderer
   * (since proxy ports change on each app restart).
   */
  hydrateItemForRenderer(item: MediaItem, source?: MediaSource): MediaItem {
    const clone: MediaItem = {
      ...item,
      metadata: { ...item.metadata },
    };

    const resolveField = (val?: string): string | undefined => {
      if (!val) return undefined;
      if (val.startsWith('http://127.0.0.1:')) return undefined; // stale port from previous run
      if (val.startsWith('local-file://')) {
        return this.resolveDisplayImageUrl(val.slice('local-file://'.length), source, true);
      }
      if (val.startsWith('webdav-file://') && source) {
        const rel = val.slice('webdav-file://'.length);
        const fullUrl = webDavProvider.buildFileUrl(source, rel);
        return this.resolveDisplayImageUrl(fullUrl, source, false);
      }
      if (/^https?:\/\//i.test(val)) {
        return this.resolveDisplayImageUrl(val, source, false);
      }
      return val;
    };

    clone.metadata.posterUrl =
      resolveField(item.metadata.posterUrl) ||
      resolveField(item.siblingPosterPath) ||
      resolveField(item.cloudThumbnailUrl);

    clone.metadata.backdropUrl =
      resolveField(item.metadata.backdropUrl) ||
      resolveField(item.siblingBackdropPath) ||
      clone.metadata.posterUrl;

    return clone;
  }

  async searchAllSources(
    query: string,
    mediaType: MediaType,
    year: number | undefined,
    settings: AppSettings,
  ): Promise<MetadataSearchCandidate[]> {
    const tasks: Array<Promise<MetadataSearchCandidate[]>> = [];
    if (settings.tmdbApiKey.trim()) {
      tasks.push(searchTmdb(query, mediaType, year, settings));
    }
    if (settings.enableBangumi) {
      tasks.push(searchBangumi(query, mediaType));
    }
    if (settings.enableDouban) {
      tasks.push(searchDouban(query, mediaType));
    }

    const settled = await Promise.all(tasks);
    const merged = settled.flat();

    // Proxy poster URLs so renderer previews work seamlessly (including Douban)
    return merged.map((c) => ({
      ...c,
      posterUrl: c.posterUrl ? this.proxy.registerImage({ kind: 'remote', url: c.posterUrl }) : undefined,
      backdropUrl: c.backdropUrl ? this.proxy.registerImage({ kind: 'remote', url: c.backdropUrl }) : undefined,
    }));
  }

  /**
   * Scrape metadata for a single MediaItem following the user's configured priority cascade:
   * Emby -> NFO/sibling posters -> TMDB (with China mirror) -> Bangumi -> Douban -> Cloud Thumbnails
   */
  async scrapeItem(item: MediaItem, source: MediaSource, settings: AppSettings): Promise<MediaItem> {
    const updated: MediaItem = {
      ...item,
      metadata: { ...item.metadata },
      updatedAt: Date.now(),
    };

    // Emby already provides authoritative native metadata
    if (source.type === 'emby' && updated.metadata.metadataSource === 'emby' && updated.metadata.posterUrl) {
      updated.metadata.scrapedAt = Date.now();
      return updated;
    }

    for (const providerName of settings.posterPriority) {
      const matched = await this.tryProvider(providerName, updated, source, settings);
      if (matched) {
        updated.metadata = {
          ...updated.metadata,
          ...matched,
          // Preserve technical tags parsed from filename
          resolution: updated.metadata.resolution || matched.resolution,
          videoCodec: updated.metadata.videoCodec || matched.videoCodec,
          hdrTag: updated.metadata.hdrTag || matched.hdrTag,
          season: updated.metadata.season ?? matched.season,
          episode: updated.metadata.episode ?? matched.episode,
          scrapedAt: Date.now(),
        };
        if (updated.metadata.posterUrl) {
          return updated;
        }
      }
    }

    // Final fallback: sibling poster or cloud drive native thumbnail
    if (!updated.metadata.posterUrl && settings.enableNfo && updated.siblingPosterPath) {
      updated.metadata.posterUrl = updated.siblingPosterPath;
      updated.metadata.metadataSource = 'nfo';
    }
    if (!updated.metadata.backdropUrl && settings.enableNfo && updated.siblingBackdropPath) {
      updated.metadata.backdropUrl = updated.siblingBackdropPath;
    }
    if (!updated.metadata.posterUrl && settings.enableCloudThumbnails && updated.cloudThumbnailUrl) {
      updated.metadata.posterUrl = updated.cloudThumbnailUrl;
      updated.metadata.metadataSource = 'cloud';
    }

    updated.metadata.scrapedAt = Date.now();
    return updated;
  }

  private async tryProvider(
    providerName: PosterProviderName,
    item: MediaItem,
    source: MediaSource,
    settings: AppSettings,
  ): Promise<Partial<MediaMetadata> | null> {
    if (providerName === 'emby') {
      if (source.type === 'emby' && item.metadata.posterUrl) {
        return { metadataSource: 'emby' };
      }
      return null;
    }

    if (providerName === 'nfo') {
      if (!settings.enableNfo) return null;
      let nfoMeta: Partial<MediaMetadata> | null = null;
      if (item.nfoPath) {
        const provider = getProvider(source.type);
        if (provider.readTextFile) {
          const xml = await provider.readTextFile(source, item.nfoPath, item.nfoPath);
          if (xml) nfoMeta = parseNfoXml(xml);
        }
      }
      if (nfoMeta || item.siblingPosterPath) {
        return {
          ...(nfoMeta ?? {}),
          posterUrl: item.siblingPosterPath || nfoMeta?.posterUrl,
          backdropUrl: item.siblingBackdropPath || nfoMeta?.backdropUrl,
          metadataSource: 'nfo',
        };
      }
      return null;
    }

    if (providerName === 'cloud') {
      if (!settings.enableCloudThumbnails || !item.cloudThumbnailUrl) return null;
      return {
        posterUrl: item.cloudThumbnailUrl,
        metadataSource: 'cloud',
      };
    }

    const query = item.metadata.seriesTitle || item.metadata.title;
    if (!query) return null;

    if (providerName === 'tmdb') {
      if (!settings.tmdbApiKey.trim()) return null;
      const results = await searchTmdb(query, item.metadata.mediaType, item.metadata.year, settings);
      const best = pickBestMatch(results, query, item.metadata.year);
      if (!best) return null;
      return candidateToMetadata(best);
    }

    if (providerName === 'bangumi') {
      if (!settings.enableBangumi) return null;
      const results = await searchBangumi(query, item.metadata.mediaType);
      const best = pickBestMatch(results, query, item.metadata.year);
      if (!best) return null;
      return candidateToMetadata(best);
    }

    if (providerName === 'douban') {
      if (!settings.enableDouban) return null;
      const results = await searchDouban(query, item.metadata.mediaType);
      const best = pickBestMatch(results, query, item.metadata.year);
      if (!best) return null;
      return candidateToMetadata(best);
    }

    return null;
  }
}

function pickBestMatch(
  candidates: MetadataSearchCandidate[],
  query: string,
  year?: number,
): MetadataSearchCandidate | null {
  if (!candidates.length) return null;
  const normQuery = query.toLowerCase().replace(/\s+/g, '');

  let best = candidates[0];
  let bestScore = -1;

  for (const c of candidates) {
    let score = 0;
    const normTitle = (c.title || '').toLowerCase().replace(/\s+/g, '');
    const normOrig = (c.originalTitle || '').toLowerCase().replace(/\s+/g, '');

    if (normTitle === normQuery || normOrig === normQuery) score += 50;
    else if (normTitle.includes(normQuery) || normQuery.includes(normTitle)) score += 25;

    if (year && c.year) {
      if (c.year === year) score += 30;
      else if (Math.abs(c.year - year) <= 1) score += 10;
    }
    if (c.posterUrl) score += 15;
    if (c.overview) score += 5;

    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

export function candidateToMetadata(c: MetadataSearchCandidate): Partial<MediaMetadata> {
  return {
    title: c.title,
    originalTitle: c.originalTitle,
    year: c.year,
    mediaType: c.mediaType,
    overview: c.overview,
    rating: c.rating,
    genres: c.genres,
    posterUrl: c.posterUrl,
    backdropUrl: c.backdropUrl,
    metadataSource: c.provider,
    externalIds:
      c.provider === 'tmdb'
        ? { tmdbId: Number(c.externalId) }
        : c.provider === 'bangumi'
          ? { bangumiId: Number(c.externalId) }
          : { doubanId: c.externalId },
  };
}
