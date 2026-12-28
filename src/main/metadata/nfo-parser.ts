import type { MediaMetadata, MediaType } from '../../shared/types';

function unescapeXml(str: string): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .trim();
}

function extractTag(xml: string, tag: string): string | undefined {
  const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = xml.match(re);
  if (!m) return undefined;
  const val = unescapeXml(m[1]);
  return val || undefined;
}

function extractAllTags(xml: string, tag: string): string[] {
  const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'gi');
  const results: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const val = unescapeXml(m[1]);
    if (val) results.push(val);
  }
  return results;
}

/**
 * Parses Kodi / Emby / Jellyfin / tinyMediaManager .nfo XML files.
 */
export function parseNfoXml(xml: string): Partial<MediaMetadata> | null {
  if (!xml || !xml.includes('<')) return null;

  const isEpisode = /<episodedetails\b/i.test(xml);
  const isTvShow = /<tvshow\b/i.test(xml);
  const isMovie = /<movie\b/i.test(xml);

  if (!isEpisode && !isTvShow && !isMovie) return null;

  const title = extractTag(xml, 'title');
  const originalTitle = extractTag(xml, 'originaltitle');
  const showTitle = extractTag(xml, 'showtitle');
  const plot = extractTag(xml, 'plot') || extractTag(xml, 'outline');
  const yearStr = extractTag(xml, 'year') || extractTag(xml, 'premiered')?.slice(0, 4);
  const ratingStr = extractTag(xml, 'rating') || extractTag(xml, 'value');
  const seasonStr = extractTag(xml, 'season');
  const episodeStr = extractTag(xml, 'episode');
  const genres = extractAllTags(xml, 'genre');

  // Extract poster / fanart URLs if embedded in <thumb> or <fanart>
  const posterMatch = xml.match(/<thumb[^>]*aspect="poster"[^>]*>([\s\S]*?)<\/thumb>/i);
  const genericThumb = extractTag(xml, 'thumb');
  const fanartBlock = extractTag(xml, 'fanart');
  const fanartThumb = fanartBlock ? extractTag(fanartBlock, 'thumb') : undefined;

  const tmdbIdStr =
    xml.match(/<uniqueid[^>]*type="tmdb"[^>]*>(\d+)<\/uniqueid>/i)?.[1] ||
    extractTag(xml, 'tmdbid');

  const mediaType: MediaType = isEpisode || isTvShow ? 'tv' : 'movie';
  const year = yearStr && /^\d{4}$/.test(yearStr) ? Number(yearStr) : undefined;
  const ratingNum = ratingStr ? Number(ratingStr) : NaN;
  const rating = Number.isFinite(ratingNum) && ratingNum > 0 ? Number(ratingNum.toFixed(1)) : undefined;

  const posterCandidate = posterMatch ? unescapeXml(posterMatch[1]) : genericThumb;
  const posterUrl = posterCandidate && /^https?:\/\//i.test(posterCandidate) ? posterCandidate : undefined;
  const backdropUrl = fanartThumb && /^https?:\/\//i.test(fanartThumb) ? fanartThumb : undefined;

  return {
    title: isEpisode && showTitle ? showTitle : title,
    originalTitle,
    episodeTitle: isEpisode ? title : undefined,
    seriesTitle: showTitle,
    year,
    mediaType,
    overview: plot,
    rating,
    genres: genres.length ? genres : undefined,
    season: seasonStr ? Number(seasonStr) : undefined,
    episode: episodeStr ? Number(episodeStr) : undefined,
    posterUrl,
    backdropUrl,
    metadataSource: 'nfo',
    externalIds: tmdbIdStr ? { tmdbId: Number(tmdbIdStr) } : undefined,
  };
}
