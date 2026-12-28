import type { MediaSource, Pan123SourceConfig, RemoteEntry } from '../../shared/types';
import type { MediaProvider, MediaProviderContext, ResolvedStream } from './types';

const PAN123_API_BASE = 'https://open-api.123pan.com';

const OPEN_PLATFORM_HEADERS = {
  Platform: 'open_platform',
  'Content-Type': 'application/json',
};

interface Pan123Envelope<T> {
  code: number;
  message?: string;
  data?: T;
}

interface Pan123FileEntry {
  fileId: number;
  filename: string;
  parentFileId?: number;
  type: number; // 0 = file, 1 = folder
  etag?: string;
  size?: number;
  category?: number; // 0 unknown, 1 audio, 2 video, 3 image
  status?: number;
  trashed?: number;
  createAt?: string;
  updateAt?: string;
}

async function fetchAccessToken(
  clientID: string,
  clientSecret: string,
): Promise<{ accessToken: string; expiredAt: number }> {
  const resp = await fetch(`${PAN123_API_BASE}/api/v1/access_token`, {
    method: 'POST',
    headers: OPEN_PLATFORM_HEADERS,
    body: JSON.stringify({
      clientID: clientID.trim(),
      clientSecret: clientSecret.trim(),
    }),
  });

  const envelope = (await resp.json().catch(() => ({}))) as Pan123Envelope<{
    accessToken?: string;
    expiredAt?: string;
  }>;

  if (!resp.ok || envelope.code !== 0 || !envelope.data?.accessToken) {
    throw new Error(
      `123云盘开放平台认证失败 (${envelope.code ?? resp.status}): ${envelope.message || '请检查 clientID 和 clientSecret'}`,
    );
  }

  const parsedExp = envelope.data.expiredAt ? Date.parse(envelope.data.expiredAt) : NaN;
  const expiredAt = Number.isFinite(parsedExp) ? parsedExp : Date.now() + 25 * 24 * 3600 * 1000;

  return {
    accessToken: envelope.data.accessToken,
    expiredAt,
  };
}

export class Pan123Provider implements MediaProvider {
  private async ensureAccessToken(
    source: MediaSource,
    ctx?: MediaProviderContext,
    forceRefresh = false,
  ): Promise<string> {
    const cfg = source.config as Pan123SourceConfig;
    const now = Date.now();
    // Refresh if missing, forced, or expiring within 5 minutes
    if (!forceRefresh && cfg.accessToken && cfg.expiredAt && cfg.expiredAt - now > 5 * 60 * 1000) {
      return cfg.accessToken;
    }

    const token = await fetchAccessToken(cfg.clientID, cfg.clientSecret);
    cfg.accessToken = token.accessToken;
    cfg.expiredAt = token.expiredAt;
    await ctx?.onSourceConfigUpdated?.(source);
    return cfg.accessToken;
  }

  private async apiGet<T>(
    source: MediaSource,
    endpointPath: string,
    params: Record<string, string | number | undefined>,
    ctx?: MediaProviderContext,
  ): Promise<T> {
    const search = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') search.set(k, String(v));
    }
    const qs = search.toString();
    const url = `${PAN123_API_BASE}${endpointPath}${qs ? `?${qs}` : ''}`;

    const doReq = async (token: string) => {
      const resp = await fetch(url, {
        method: 'GET',
        headers: {
          ...OPEN_PLATFORM_HEADERS,
          Authorization: `Bearer ${token}`,
        },
      });
      const envelope = (await resp.json().catch(() => ({}))) as Pan123Envelope<T>;
      const authExpired = resp.status === 401 || envelope.code === 401;
      return { resp, envelope, authExpired };
    };

    let token = await this.ensureAccessToken(source, ctx, false);
    let result = await doReq(token);
    if (result.authExpired) {
      token = await this.ensureAccessToken(source, ctx, true);
      result = await doReq(token);
    }

    if (!result.resp.ok || result.envelope.code !== 0 || result.envelope.data === undefined) {
      throw new Error(
        `123云盘 API 请求失败 (${result.envelope.code ?? result.resp.status}): ${result.envelope.message || '未知错误'}`,
      );
    }

    return result.envelope.data;
  }

  async testConnection(config: unknown): Promise<{ ok: boolean; message: string }> {
    const cfg = config as Pan123SourceConfig;
    if (!cfg?.clientID?.trim() || !cfg?.clientSecret?.trim()) {
      return { ok: false, message: '请输入 123云盘开放平台的 clientID 和 clientSecret' };
    }
    try {
      const token = await fetchAccessToken(cfg.clientID, cfg.clientSecret);
      cfg.accessToken = token.accessToken;
      cfg.expiredAt = token.expiredAt;
      const tempSource: MediaSource = {
        id: 'test-123',
        name: 'test-123',
        type: 'pan123',
        config: cfg,
        createdAt: Date.now(),
      };
      await this.apiGet(tempSource, '/api/v2/file/list', {
        parentFileId: cfg.rootFolderId || '0',
        limit: 1,
      });
      return { ok: true, message: '123云盘开放平台连接成功（支持官方直链播放）' };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async listDirectory(
    source: MediaSource,
    folderIdOrPath?: string,
    ctx?: MediaProviderContext,
  ): Promise<RemoteEntry[]> {
    const cfg = source.config as Pan123SourceConfig;
    const parentFileId = folderIdOrPath !== undefined && folderIdOrPath !== '' ? folderIdOrPath : cfg.rootFolderId || '0';
    const entries: RemoteEntry[] = [];
    let lastFileId: number | undefined;

    for (let page = 0; page < 30; page += 1) {
      const data = await this.apiGet<{
        lastFileId?: number;
        fileList?: Pan123FileEntry[];
      }>(
        source,
        '/api/v2/file/list',
        {
          parentFileId,
          limit: 100,
          lastFileId,
        },
        ctx,
      );

      const list = Array.isArray(data.fileList) ? data.fileList : [];
      for (const item of list) {
        if (item.trashed === 1) continue;
        const id = String(item.fileId);
        entries.push({
          id,
          name: item.filename,
          path: `/${parentFileId}/${item.filename}`,
          isDirectory: item.type === 1,
          size: Number(item.size ?? 0) || 0,
          modifiedAt: item.updateAt ? Date.parse(item.updateAt) || undefined : undefined,
          parentId: String(item.parentFileId ?? parentFileId),
        });
      }

      if (data.lastFileId === undefined || data.lastFileId === -1 || list.length < 100) {
        break;
      }
      lastFileId = data.lastFileId;
    }

    return entries.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      return a.name.localeCompare(b.name, 'zh-CN');
    });
  }

  async resolveStream(
    source: MediaSource,
    remoteId: string,
    _remotePath: string,
    ctx?: MediaProviderContext,
  ): Promise<ResolvedStream> {
    const cfg = source.config as Pan123SourceConfig;

    // Option 1: Direct Link Space URL (if user explicitly enabled it)
    if (cfg.linkMode === 'direct_link') {
      try {
        const direct = await this.apiGet<{ url?: string }>(
          source,
          '/api/v1/direct-link/url',
          { fileID: remoteId },
          ctx,
        );
        if (direct.url) {
          return {
            kind: 'remote',
            url: direct.url,
          };
        }
      } catch {
        // Fallback transparently to download_info if folder doesn't have direct-link enabled
      }
    }

    // Option 2 (default): Personal download direct link (/api/v1/file/download_info)
    const info = await this.apiGet<{ downloadUrl?: string }>(
      source,
      '/api/v1/file/download_info',
      { fileId: remoteId },
      ctx,
    );

    if (!info.downloadUrl) {
      throw new Error('123云盘未返回有效的播放直链（downloadUrl）');
    }

    return {
      kind: 'remote',
      url: info.downloadUrl,
    };
  }

  async readTextFile(
    source: MediaSource,
    remoteId: string,
    remotePath: string,
    ctx?: MediaProviderContext,
  ): Promise<string | null> {
    try {
      const stream = await this.resolveStream(source, remoteId, remotePath, ctx);
      if (!stream.url) return null;
      const resp = await fetch(stream.url, { redirect: 'follow' });
      if (!resp.ok) return null;
      return await resp.text();
    } catch {
      return null;
    }
  }
}
