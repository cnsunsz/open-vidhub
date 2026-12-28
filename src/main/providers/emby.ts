import type { EmbySourceConfig, MediaMetadata, MediaSource, RemoteEntry } from '../../shared/types';
import type { MediaProvider, ResolvedStream } from './types';

function normalizeServerUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(trimmed)) {
    return `http://${trimmed}`;
  }
  return trimmed;
}

function buildEmbyAuthHeader(token?: string): Record<string, string> {
  const auth =
    'MediaBrowser Client="OpenVidHub", Device="Desktop", DeviceId="open-vidhub-desktop", Version="0.1.0"';
  const headers: Record<string, string> = {
    'X-Emby-Authorization': token ? `${auth}, Token="${token}"` : auth,
    Accept: 'application/json',
  };
  if (token) {
    headers['X-Emby-Token'] = token;
  }
  return headers;
}

export async function authenticateEmby(input: {
  serverUrl: string;
  username: string;
  password: string;
}): Promise<{
  accessToken: string;
  userId: string;
  serverName: string;
  isJellyfin: boolean;
}> {
  const base = normalizeServerUrl(input.serverUrl);
  const resp = await fetch(`${base}/Users/AuthenticateByName`, {
    method: 'POST',
    headers: {
      ...buildEmbyAuthHeader(),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      Username: input.username,
      Pw: input.password,
    }),
  });

  if (!resp.ok) {
    throw new Error(`Emby 登录失败 (HTTP ${resp.status})，请检查服务器地址、用户名或密码`);
  }

  const data = (await resp.json()) as {
    AccessToken?: string;
    User?: { Id?: string };
    ServerId?: string;
  };
  if (!data.AccessToken || !data.User?.Id) {
    throw new Error('Emby 登录响应缺少 AccessToken 或 User.Id');
  }

  let serverName = 'Emby Server';
  let isJellyfin = false;
  try {
    const infoResp = await fetch(`${base}/System/Info/Public`);
    if (infoResp.ok) {
      const info = (await infoResp.json()) as { ServerName?: string; ProductName?: string };
      serverName = info.ServerName || serverName;
      isJellyfin = String(info.ProductName || '').toLowerCase().includes('jellyfin');
    }
  } catch {
    // optional
  }

  return {
    accessToken: data.AccessToken,
    userId: data.User.Id,
    serverName,
    isJellyfin,
  };
}

interface EmbyItemDto {
  Id: string;
  Name: string;
  OriginalTitle?: string;
  Type?: string;
  IsFolder?: boolean;
  ProductionYear?: number;
  Overview?: string;
  CommunityRating?: number;
  Genres?: string[];
  RunTimeTicks?: number;
  SeriesName?: string;
  SeriesId?: string;
  ParentIndexNumber?: number;
  IndexNumber?: number;
  ImageTags?: { Primary?: string };
  BackdropImageTags?: string[];
  SeriesPrimaryImageTag?: string;
  ParentBackdropItemId?: string;
  ParentBackdropImageTags?: string[];
  MediaSources?: Array<{
    Id?: string;
    Size?: number;
    Path?: string;
    Container?: string;
    MediaStreams?: Array<{
      Type?: string;
      Codec?: string;
      Width?: number;
      Height?: number;
      VideoRange?: string;
      DisplayTitle?: string;
      Language?: string;
      Index?: number;
      IsExternal?: boolean;
      DeliveryUrl?: string;
    }>;
  }>;
}

function buildEmbyPosterUrl(base: string, item: EmbyItemDto): string | undefined {
  if (item.ImageTags?.Primary) {
    return `${base}/Items/${item.Id}/Images/Primary?maxWidth=600&quality=90&tag=${item.ImageTags.Primary}`;
  }
  if (item.SeriesId && item.SeriesPrimaryImageTag) {
    return `${base}/Items/${item.SeriesId}/Images/Primary?maxWidth=600&quality=90&tag=${item.SeriesPrimaryImageTag}`;
  }
  return undefined;
}

function buildEmbyBackdropUrl(base: string, item: EmbyItemDto): string | undefined {
  if (item.BackdropImageTags?.length) {
    return `${base}/Items/${item.Id}/Images/Backdrop/0?maxWidth=1400&quality=88&tag=${item.BackdropImageTags[0]}`;
  }
  if (item.ParentBackdropItemId && item.ParentBackdropImageTags?.length) {
    return `${base}/Items/${item.ParentBackdropItemId}/Images/Backdrop/0?maxWidth=1400&quality=88&tag=${item.ParentBackdropImageTags[0]}`;
  }
  return undefined;
}

function mapEmbyMetadata(base: string, item: EmbyItemDto): Partial<MediaMetadata> {
  const mediaSource = item.MediaSources?.[0];
  const videoStream = mediaSource?.MediaStreams?.find((s) => s.Type === 'Video');
  let resolution: string | undefined;
  if (videoStream?.Width) {
    if (videoStream.Width >= 3800) resolution = '4K';
    else if (videoStream.Width >= 1900) resolution = '1080P';
    else if (videoStream.Width >= 1200) resolution = '720P';
  }

  const isEpisode = item.Type === 'Episode';
  const isSeries = item.Type === 'Series';

  return {
    title: isEpisode && item.SeriesName ? item.SeriesName : item.Name,
    originalTitle: item.OriginalTitle,
    year: item.ProductionYear,
    mediaType: isEpisode || isSeries ? 'tv' : item.Type === 'Movie' ? 'movie' : 'unknown',
    overview: item.Overview,
    rating: typeof item.CommunityRating === 'number' ? Number(item.CommunityRating.toFixed(1)) : undefined,
    genres: item.Genres,
    posterUrl: buildEmbyPosterUrl(base, item),
    backdropUrl: buildEmbyBackdropUrl(base, item),
    season: isEpisode ? item.ParentIndexNumber : undefined,
    episode: isEpisode ? item.IndexNumber : undefined,
    episodeTitle: isEpisode ? item.Name : undefined,
    seriesTitle: item.SeriesName,
    seriesId: item.SeriesId,
    runtimeSec: item.RunTimeTicks ? Math.round(item.RunTimeTicks / 10_000_000) : undefined,
    resolution,
    videoCodec: videoStream?.Codec?.toUpperCase(),
    hdrTag: videoStream?.VideoRange && videoStream.VideoRange !== 'SDR' ? videoStream.VideoRange : undefined,
    metadataSource: 'emby',
    externalIds: { embyId: item.Id },
  };
}

export class EmbyProvider implements MediaProvider {
  async testConnection(config: unknown): Promise<{ ok: boolean; message: string; serverName?: string }> {
    const cfg = config as EmbySourceConfig;
    if (!cfg?.serverUrl || !cfg?.accessToken) {
      return { ok: false, message: '请提供 Emby 服务器地址和访问令牌（或先使用账号密码登录）' };
    }
    const base = normalizeServerUrl(cfg.serverUrl);
    try {
      const resp = await fetch(`${base}/System/Info`, {
        headers: buildEmbyAuthHeader(cfg.accessToken),
      });
      if (!resp.ok) {
        return { ok: false, message: `Emby 连接失败 (HTTP ${resp.status})` };
      }
      const info = (await resp.json()) as { ServerName?: string; Version?: string };
      return {
        ok: true,
        serverName: info.ServerName,
        message: `已连接到 ${info.ServerName || 'Emby'} (${info.Version || 'unknown'})`,
      };
    } catch (err) {
      return { ok: false, message: `连接失败：${err instanceof Error ? err.message : String(err)}` };
    }
  }

  private async resolveUserId(cfg: EmbySourceConfig): Promise<string> {
    if (cfg.userId) return cfg.userId;
    const base = normalizeServerUrl(cfg.serverUrl);
    const resp = await fetch(`${base}/Users`, {
      headers: buildEmbyAuthHeader(cfg.accessToken),
    });
    if (!resp.ok) throw new Error(`获取 Emby 用户列表失败 (HTTP ${resp.status})`);
    const users = (await resp.json()) as Array<{ Id: string }>;
    if (!users.length) throw new Error('Emby 服务器未返回任何可用用户');
    cfg.userId = users[0].Id;
    return cfg.userId;
  }

  async listDirectory(source: MediaSource, folderIdOrPath?: string): Promise<RemoteEntry[]> {
    const cfg = source.config as EmbySourceConfig;
    const base = normalizeServerUrl(cfg.serverUrl);
    const userId = await this.resolveUserId(cfg);

    let url: string;
    if (!folderIdOrPath) {
      url = `${base}/Users/${userId}/Views`;
    } else {
      const params = new URLSearchParams({
        ParentId: folderIdOrPath,
        Fields: 'Overview,Genres,ProductionYear,MediaSources,RunTimeTicks,OriginalTitle,ParentBackdropItemId,ParentBackdropImageTags',
        SortBy: 'SortName',
        SortOrder: 'Ascending',
        Limit: '300',
      });
      url = `${base}/Users/${userId}/Items?${params.toString()}`;
    }

    const resp = await fetch(url, { headers: buildEmbyAuthHeader(cfg.accessToken) });
    if (!resp.ok) throw new Error(`拉取 Emby 媒体库失败 (HTTP ${resp.status})`);
    const data = (await resp.json()) as { Items?: EmbyItemDto[] };
    const items = data.Items ?? [];

    return items.map((item) => {
      const isDir =
        Boolean(item.IsFolder) ||
        item.Type === 'CollectionFolder' ||
        item.Type === 'Series' ||
        item.Type === 'Season' ||
        item.Type === 'Folder';
      const meta = mapEmbyMetadata(base, item);
      return {
        id: item.Id,
        name: item.Type === 'Episode' && item.SeriesName
          ? `${item.SeriesName} S${String(item.ParentIndexNumber ?? 1).padStart(2, '0')}E${String(item.IndexNumber ?? 1).padStart(2, '0')} - ${item.Name}`
          : item.Name,
        path: item.MediaSources?.[0]?.Path || `/emby/${item.Id}`,
        isDirectory: isDir,
        size: Number(item.MediaSources?.[0]?.Size ?? 0) || 0,
        thumbnailUrl: meta.posterUrl,
        durationSec: meta.runtimeSec,
        mediaType: meta.mediaType,
        embyMetadata: meta,
      };
    });
  }

  /**
   * Efficient recursive scan for Emby: queries Movies and Episodes directly with full metadata.
   */
  async listAllPlayableItems(source: MediaSource, parentId?: string): Promise<RemoteEntry[]> {
    const cfg = source.config as EmbySourceConfig;
    const base = normalizeServerUrl(cfg.serverUrl);
    const userId = await this.resolveUserId(cfg);

    const params = new URLSearchParams({
      Recursive: 'true',
      IncludeItemTypes: 'Movie,Episode',
      Fields: 'Overview,Genres,ProductionYear,MediaSources,RunTimeTicks,OriginalTitle,ParentBackdropItemId,ParentBackdropImageTags',
      SortBy: 'DateCreated',
      SortOrder: 'Descending',
      Limit: '500',
    });
    if (parentId) params.set('ParentId', parentId);

    const resp = await fetch(`${base}/Users/${userId}/Items?${params.toString()}`, {
      headers: buildEmbyAuthHeader(cfg.accessToken),
    });
    if (!resp.ok) throw new Error(`扫描 Emby 媒体库失败 (HTTP ${resp.status})`);
    const data = (await resp.json()) as { Items?: EmbyItemDto[] };

    return (data.Items ?? []).map((item) => {
      const meta = mapEmbyMetadata(base, item);
      return {
        id: item.Id,
        name:
          item.Type === 'Episode' && item.SeriesName
            ? `${item.SeriesName} S${String(item.ParentIndexNumber ?? 1).padStart(2, '0')}E${String(item.IndexNumber ?? 1).padStart(2, '0')} ${item.Name}`
            : item.Name,
        path: item.MediaSources?.[0]?.Path || `/emby/${item.Id}`,
        isDirectory: false,
        size: Number(item.MediaSources?.[0]?.Size ?? 0) || 0,
        thumbnailUrl: meta.posterUrl,
        durationSec: meta.runtimeSec,
        mediaType: meta.mediaType,
        embyMetadata: meta,
      };
    });
  }

  async resolveStream(source: MediaSource, remoteId: string): Promise<ResolvedStream> {
    const cfg = source.config as EmbySourceConfig;
    const base = normalizeServerUrl(cfg.serverUrl);
    const url = `${base}/Videos/${remoteId}/stream?static=true&api_key=${encodeURIComponent(cfg.accessToken)}`;
    return {
      kind: 'remote',
      url,
      headers: buildEmbyAuthHeader(cfg.accessToken),
    };
  }

  getImageProxyHeaders(source: MediaSource): Record<string, string> {
    const cfg = source.config as EmbySourceConfig;
    return buildEmbyAuthHeader(cfg.accessToken);
  }

  async reportProgress(
    source: MediaSource,
    remoteId: string,
    positionSec: number,
    _durationSec: number,
    completed: boolean,
  ): Promise<void> {
    const cfg = source.config as EmbySourceConfig;
    const base = normalizeServerUrl(cfg.serverUrl);
    const ticks = Math.max(0, Math.floor(positionSec * 10_000_000));
    const endpoint = completed ? '/Sessions/Playing/Stopped' : '/Sessions/Playing/Progress';
    try {
      await fetch(`${base}${endpoint}`, {
        method: 'POST',
        headers: {
          ...buildEmbyAuthHeader(cfg.accessToken),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ItemId: remoteId,
          PositionTicks: ticks,
          IsPaused: false,
          PlayMethod: 'DirectStream',
        }),
      });
    } catch {
      // ignore network failure during background progress sync
    }
  }
}
