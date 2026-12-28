import type { AppSettings, MediaType, MetadataSearchCandidate } from '../../shared/types';

const FETCH_TIMEOUT_MS = 10_000;

async function fetchJsonWithTimeout<T>(url: string, headers: Record<string, string> = {}): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const resp = await fetch(url, {
      headers: {
        'User-Agent': 'OpenVidHub/0.1 (https://github.com/cnsunsz/open-vidhub)',
        Accept: 'application/json',
        ...headers,
      },
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    return (await resp.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * TMDB scraper supporting custom China reverse proxy / mirror base URLs.
 */
export async function searchTmdb(
  query: string,
  mediaType: MediaType,
  year: number | undefined,
  settings: AppSettings,
): Promise<MetadataSearchCandidate[]> {
  if (!settings.tmdbApiKey.trim()) return [];
  const apiBase = (settings.tmdbApiBaseUrl || 'https://api.themoviedb.org/3').replace(/\/+$/, '');
  const imgBase = (settings.tmdbImageBaseUrl || 'https://image.tmdb.org/t/p').replace(/\/+$/, '');

  const endpoint = mediaType === 'tv' ? 'search/tv' : mediaType === 'movie' ? 'search/movie' : 'search/multi';
  const params = new URLSearchParams({
    api_key: settings.tmdbApiKey.trim(),
    language: 'zh-CN',
    query,
    include_adult: 'false',
  });
  if (year && endpoint === 'search/movie') params.set('year', String(year));
  if (year && endpoint === 'search/tv') params.set('first_air_date_year', String(year));

  interface TmdbSearchResp {
    results?: Array<{
      id: number;
      media_type?: string;
      title?: string;
      name?: string;
      original_title?: string;
      original_name?: string;
      release_date?: string;
      first_air_date?: string;
      overview?: string;
      vote_average?: number;
      poster_path?: string | null;
      backdrop_path?: string | null;
    }>;
  }

  let data = await fetchJsonWithTimeout<TmdbSearchResp>(`${apiBase}/${endpoint}?${params.toString()}`);
  // Fallback without year constraint if strict year search returned empty
  if ((!data?.results || data.results.length === 0) && year) {
    params.delete('year');
    params.delete('first_air_date_year');
    data = await fetchJsonWithTimeout<TmdbSearchResp>(`${apiBase}/${endpoint}?${params.toString()}`);
  }

  return (data?.results ?? [])
    .filter((r) => r.media_type !== 'person')
    .slice(0, 8)
    .map((r) => {
      const dateStr = r.release_date || r.first_air_date || '';
      const parsedYear = /^\d{4}/.test(dateStr) ? Number(dateStr.slice(0, 4)) : undefined;
      const inferredType: MediaType =
        r.media_type === 'tv' || endpoint === 'search/tv'
          ? 'tv'
          : 'movie';
      return {
        provider: 'tmdb' as const,
        externalId: String(r.id),
        title: r.title || r.name || query,
        originalTitle: r.original_title || r.original_name,
        year: parsedYear,
        mediaType: inferredType,
        overview: r.overview || undefined,
        rating: typeof r.vote_average === 'number' && r.vote_average > 0 ? Number(r.vote_average.toFixed(1)) : undefined,
        posterUrl: r.poster_path ? `${imgBase}/w500${r.poster_path}` : undefined,
        backdropUrl: r.backdrop_path ? `${imgBase}/w1280${r.backdrop_path}` : undefined,
      };
    });
}

/**
 * Bangumi (番组计划 api.bgm.tv) — directly accessible in Mainland China without proxy!
 * Great for anime, Japanese/Asian TV dramas, and movies.
 */
export async function searchBangumi(
  query: string,
  mediaType: MediaType,
): Promise<MetadataSearchCandidate[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    // Bangumi v0 search API: type 2 = Anime, type 6 = Real (TV/Movies)
    const types = mediaType === 'movie' ? [2, 6] : [2, 6];
    const resp = await fetch('https://api.bgm.tv/v0/search/subjects?limit=8', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'cnsunsz/open-vidhub (https://github.com/cnsunsz/open-vidhub)',
      },
      body: JSON.stringify({
        keyword: query,
        filter: { type: types },
      }),
      signal: controller.signal,
    });
    if (!resp.ok) return [];
    const data = (await resp.json()) as {
      data?: Array<{
        id: number;
        name?: string;
        name_cn?: string;
        summary?: string;
        date?: string;
        score?: number;
        rating?: { score?: number };
        images?: { large?: string; common?: string; medium?: string };
        tags?: Array<{ name: string }>;
      }>;
    };

    return (data.data ?? []).map((item) => {
      const parsedYear = item.date && /^\d{4}/.test(item.date) ? Number(item.date.slice(0, 4)) : undefined;
      const score = item.rating?.score ?? item.score;
      const poster = item.images?.large || item.images?.common || item.images?.medium;
      return {
        provider: 'bangumi' as const,
        externalId: String(item.id),
        title: item.name_cn || item.name || query,
        originalTitle: item.name,
        year: parsedYear,
        mediaType: mediaType === 'unknown' ? 'tv' : mediaType,
        overview: item.summary || undefined,
        rating: typeof score === 'number' && score > 0 ? Number(score.toFixed(1)) : undefined,
        posterUrl: poster,
        backdropUrl: poster,
        genres: item.tags?.slice(0, 4).map((t) => t.name),
      };
    });
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Douban (豆瓣) public suggest endpoint — directly accessible in Mainland China!
 * Note: Images from doubanio.com are served via StreamProxyServer with Referer header.
 */
export async function searchDouban(
  query: string,
  mediaType: MediaType,
): Promise<MetadataSearchCandidate[]> {
  const url = `https://movie.douban.com/j/subject_suggest?q=${encodeURIComponent(query)}`;
  const data = await fetchJsonWithTimeout<
    Array<{
      id: string;
      title?: string;
      sub_title?: string;
      year?: string;
      type?: string;
      img?: string;
      episode?: string;
    }>
  >(url, {
    Referer: 'https://movie.douban.com/',
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  });

  if (!Array.isArray(data)) return [];

  return data
    .filter((item) => item.type === 'movie' || item.type === 'tv' || !item.type)
    .slice(0, 8)
    .map((item) => {
      const inferredType: MediaType =
        item.episode && Number(item.episode) > 1
          ? 'tv'
          : item.type === 'tv'
            ? 'tv'
            : mediaType === 'tv'
              ? 'tv'
              : 'movie';
      // Upgrade s_ratio_poster thumbnail to larger l/m poster when possible
      const highResPoster = item.img
        ? item.img.replace('/s_ratio_poster/', '/l/').replace('view/photo/s/', 'view/photo/l/')
        : undefined;
      return {
        provider: 'douban' as const,
        externalId: String(item.id),
        title: item.title || query,
        originalTitle: item.sub_title || undefined,
        year: item.year && /^\d{4}$/.test(item.year) ? Number(item.year) : undefined,
        mediaType: inferredType,
        posterUrl: highResPoster || item.img,
      };
    });
}
