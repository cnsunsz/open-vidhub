import crypto from 'node:crypto';
import QRCode from 'qrcode';
import type {
  GuangyaQrLoginSession,
  GuangyaQrPollResult,
  GuangyaSourceConfig,
  MediaSource,
  RemoteEntry,
} from '../../shared/types';
import type { MediaProvider, MediaProviderContext, ResolvedStream } from './types';

const GUANGYA_API_BASE = 'https://api.guangyapan.com';
const GUANGYA_AUTH_BASE = 'https://account.guangyapan.com';
const GUANGYA_CLIENT_ID = 'atcFkeidp8ndm9yC';
const DEVICE_GRANT_TYPE = 'urn:ietf:params:oauth:grant-type:device_code';
const AUTH_EXPIRED_CODES = new Set([110, 117, 118]);

interface ActiveQrSession {
  sessionId: string;
  deviceCode: string;
  deviceId: string;
  expiresAt: number;
  intervalMs: number;
  cancelled: boolean;
}

const activeQrSessions = new Map<string, ActiveQrSession>();

function buildHeaders(deviceId: string): Record<string, string> {
  return {
    'User-Agent':
      'Mozilla/5.0 (X11; OpenVidHub) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 guangyapan-drive/1.0.3',
    'x-device-name': 'OpenVidHub',
    'x-device-model': 'OpenVidHub',
    'x-platform-version': '13',
    dt: '13',
    av: '1.0.3',
    vc: '28',
    did: deviceId,
    'x-device-id': deviceId,
  };
}

function generateDeviceUuid(): string {
  const bytes = crypto.randomBytes(16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Start an official OAuth2 Device Flow QR login session for Guangya Drive.
 */
export async function startGuangyaQrLogin(): Promise<GuangyaQrLoginSession> {
  const deviceId = generateDeviceUuid();
  const headers = {
    ...buildHeaders(deviceId),
    'Content-Type': 'application/json',
    'x-client-id': GUANGYA_CLIENT_ID,
    'x-sdk-version': '9.1.2',
    'x-client-version': 'guangyapan-drive/1.0.3',
    'x-protocol-version': '301',
  };

  // Guangya OAuth2 device code endpoint
  const resp = await fetch(`${GUANGYA_AUTH_BASE}/v1/auth/device/code`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      client_id: GUANGYA_CLIENT_ID,
      scope: 'user',
      meta: { scene: 'skill_desktop_login', device: 'OpenVidHub' },
    }),
  });

  const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  const verificationUrl =
    (typeof data.verification_uri_complete === 'string' && data.verification_uri_complete) ||
    (typeof data.short_uri_complete === 'string' && data.short_uri_complete) ||
    '';
  const deviceCode = typeof data.device_code === 'string' ? data.device_code : '';

  if (!resp.ok || !verificationUrl || !deviceCode) {
    throw new Error(
      `无法向光鸭账号服务申请登录二维码 (${resp.status}): ${String(data.error_description || data.msg || data.error || '未知错误')}`,
    );
  }

  const expiresInSec = Number(data.expires_in) > 0 ? Number(data.expires_in) : 300;
  const intervalSec = Number(data.interval) > 0 ? Number(data.interval) : 3;
  const sessionId = crypto.randomUUID();
  const expiresAt = Date.now() + expiresInSec * 1000;

  activeQrSessions.set(sessionId, {
    sessionId,
    deviceCode,
    deviceId,
    expiresAt,
    intervalMs: intervalSec * 1000,
    cancelled: false,
  });

  const qrDataUrl = await QRCode.toDataURL(verificationUrl, {
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 260,
  });

  return {
    sessionId,
    qrDataUrl,
    verificationUrl,
    expiresAt,
  };
}

export async function pollGuangyaQrLogin(sessionId: string): Promise<GuangyaQrPollResult> {
  const session = activeQrSessions.get(sessionId);
  if (!session) {
    return { status: 'expired', message: '登录会话不存在或已失效' };
  }
  if (session.cancelled) {
    activeQrSessions.delete(sessionId);
    return { status: 'denied', message: '已取消登录' };
  }
  if (Date.now() >= session.expiresAt) {
    activeQrSessions.delete(sessionId);
    return { status: 'expired', message: '二维码已过期，请刷新重试' };
  }

  const headers = {
    ...buildHeaders(session.deviceId),
    'Content-Type': 'application/json',
    'x-client-id': GUANGYA_CLIENT_ID,
    'x-sdk-version': '9.1.2',
    'x-client-version': 'guangyapan-drive/1.0.3',
    'x-protocol-version': '301',
  };

  try {
    const resp = await fetch(`${GUANGYA_AUTH_BASE}/v1/auth/token`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        grant_type: DEVICE_GRANT_TYPE,
        device_code: session.deviceCode,
        client_id: GUANGYA_CLIENT_ID,
      }),
    });

    const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
    if (resp.ok && typeof data.access_token === 'string' && typeof data.refresh_token === 'string') {
      activeQrSessions.delete(sessionId);
      return {
        status: 'succeeded',
        credentials: {
          accountId: String(data.sub || ''),
          accessToken: data.access_token,
          refreshToken: data.refresh_token,
          deviceId: session.deviceId,
        },
      };
    }

    const err = String(data.error || '').toLowerCase();
    if (err === 'authorization_pending' || err === 'slow_down' || Number(data.error_code) === 4050) {
      return { status: 'pending', message: '请使用光鸭 App 扫一扫并点击「确认登录」' };
    }
    if (err === 'access_denied') {
      activeQrSessions.delete(sessionId);
      return { status: 'denied', message: '用户取消了登录授权' };
    }
    if (err === 'expired_token') {
      activeQrSessions.delete(sessionId);
      return { status: 'expired', message: '二维码已过期，请刷新' };
    }
    return {
      status: 'failed',
      message: String(data.error_description || data.msg || `登录失败 (${resp.status})`),
    };
  } catch (err) {
    return {
      status: 'pending',
      message: `网络波动，继续等待扫码 (${err instanceof Error ? err.message : String(err)})`,
    };
  }
}

export function cancelGuangyaQrLogin(sessionId: string): void {
  const s = activeQrSessions.get(sessionId);
  if (s) s.cancelled = true;
  activeQrSessions.delete(sessionId);
}

async function refreshAccessToken(
  cfg: GuangyaSourceConfig,
): Promise<{ accessToken: string; refreshToken: string }> {
  const resp = await fetch(`${GUANGYA_AUTH_BASE}/v1/auth/token`, {
    method: 'POST',
    headers: {
      ...buildHeaders(cfg.deviceId),
      'Content-Type': 'application/json',
      'x-client-id': GUANGYA_CLIENT_ID,
      'x-sdk-version': '9.1.2',
      'x-client-version': 'guangyapan-drive/1.0.3',
      'x-protocol-version': '301',
      'x-action': '401',
    },
    body: JSON.stringify({
      grant_type: 'refresh_token',
      refresh_token: cfg.refreshToken,
      client_id: GUANGYA_CLIENT_ID,
    }),
  });
  const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  if (!resp.ok || typeof data.access_token !== 'string' || typeof data.refresh_token !== 'string') {
    throw new Error('光鸭云盘登录态已过期，请重新扫码授权');
  }
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
  };
}

function extractCloudThumbnail(raw: Record<string, unknown>): string | undefined {
  const directCandidates = [
    raw.thumbnailUrl,
    raw.thumbUrl,
    raw.coverUrl,
    raw.posterUrl,
    raw.thumbnail,
    raw.cover,
    raw.snapshotUrl,
    raw.previewUrl,
  ];
  for (const c of directCandidates) {
    if (typeof c === 'string' && c.startsWith('http')) return c;
  }
  const nested = [raw.videoMeta, raw.mediaInfo, raw.extra, raw.ext];
  for (const obj of nested) {
    if (obj && typeof obj === 'object') {
      const rec = obj as Record<string, unknown>;
      for (const k of ['coverUrl', 'thumbnailUrl', 'thumbUrl', 'poster', 'snapshot']) {
        if (typeof rec[k] === 'string' && (rec[k] as string).startsWith('http')) {
          return rec[k] as string;
        }
      }
    }
  }
  return undefined;
}

function extractDurationSec(raw: Record<string, unknown>): number | undefined {
  const candidates = [
    raw.duration,
    raw.durationSec,
    (raw.videoMeta as Record<string, unknown> | undefined)?.duration,
    (raw.mediaInfo as Record<string, unknown> | undefined)?.duration,
  ];
  for (const c of candidates) {
    const n = Number(c);
    if (Number.isFinite(n) && n > 0) {
      // Handle milliseconds vs seconds heuristic
      return n > 86400 ? Math.round(n / 1000) : Math.round(n);
    }
  }
  return undefined;
}

export class GuangyaProvider implements MediaProvider {
  private async apiPost(
    source: MediaSource,
    endpoint: string,
    body: Record<string, unknown>,
    ctx?: MediaProviderContext,
  ): Promise<Record<string, unknown>> {
    const cfg = source.config as GuangyaSourceConfig;
    const doRequest = async (accessToken: string) => {
      const resp = await fetch(`${GUANGYA_API_BASE}${endpoint}`, {
        method: 'POST',
        headers: {
          ...buildHeaders(cfg.deviceId || generateDeviceUuid()),
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify(body),
      });
      const envelope = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
      const code = Number(envelope.code ?? 0);
      const authExpired = resp.status === 401 || (resp.ok && AUTH_EXPIRED_CODES.has(code));
      return { resp, envelope, code, authExpired };
    };

    let result = await doRequest(cfg.accessToken);
    if (result.authExpired && cfg.refreshToken) {
      const refreshed = await refreshAccessToken(cfg);
      cfg.accessToken = refreshed.accessToken;
      cfg.refreshToken = refreshed.refreshToken;
      await ctx?.onSourceConfigUpdated?.(source);
      result = await doRequest(cfg.accessToken);
    }

    if (!result.resp.ok || (result.code && result.code !== 0)) {
      throw new Error(
        `光鸭 API 请求失败 (${result.code || result.resp.status}): ${String(result.envelope.msg || '未知错误')}`,
      );
    }
    return (result.envelope.data as Record<string, unknown>) ?? {};
  }

  async testConnection(config: unknown): Promise<{ ok: boolean; message: string }> {
    const cfg = config as GuangyaSourceConfig;
    if (!cfg?.accessToken) {
      return { ok: false, message: '缺少光鸭云盘授权凭据，请先扫码登录' };
    }
    try {
      const tempSource: MediaSource = {
        id: 'test',
        name: 'test',
        type: 'guangya',
        config: cfg,
        createdAt: Date.now(),
      };
      await this.apiPost(tempSource, '/assets/v1/get_assets', {
        needRights: false,
        needTrafficData: false,
      });
      return { ok: true, message: '光鸭云盘连接成功' };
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
    const cfg = source.config as GuangyaSourceConfig;
    const parentId = folderIdOrPath !== undefined ? folderIdOrPath : cfg.useAllVideosMode ? '*' : cfg.rootFolderId || '';
    const isAllVideos = parentId === '*';
    const entries: RemoteEntry[] = [];
    let page = 0;
    const pageSize = 100;

    while (page < 20) {
      const data = await this.apiPost(
        source,
        '/userres/v1/file/get_file_list',
        {
          parentId,
          page,
          pageSize,
          dirType: 0,
          orderBy: isAllVideos ? 3 : 0,
          sortType: isAllVideos ? 1 : 0,
          fileTypes: isAllVideos ? [2] : [],
          resType: isAllVideos ? 1 : 0,
          needPlayRecord: true,
          needSubFolderStat: !isAllVideos,
        },
        ctx,
      );

      const list = Array.isArray(data.list) ? (data.list as Array<Record<string, unknown>>) : [];
      for (const raw of list) {
        const id = String(raw.fileId ?? '');
        const name = String(raw.fileName ?? '');
        if (!id || !name) continue;
        const isDirectory = Number(raw.resType) === 2;
        entries.push({
          id,
          name,
          path: isAllVideos ? `/${name}` : `${parentId}/${name}`,
          isDirectory,
          size: Number(raw.fileSize ?? 0) || 0,
          parentId: String(raw.parentId ?? ''),
          thumbnailUrl: extractCloudThumbnail(raw),
          durationSec: extractDurationSec(raw),
        });
      }

      const hasMore = Boolean(data.hasMore);
      if (!hasMore || list.length < pageSize) break;
      page += 1;
    }

    return entries;
  }

  async resolveStream(
    source: MediaSource,
    remoteId: string,
    _remotePath: string,
    ctx?: MediaProviderContext,
  ): Promise<ResolvedStream> {
    const cfg = source.config as GuangyaSourceConfig;
    const data = await this.apiPost(
      source,
      '/userres/v1/get_res_download_url',
      {
        fileId: remoteId,
        requestId: crypto.randomUUID(),
      },
      ctx,
    );
    const signedUrl = typeof data.signedURL === 'string' ? data.signedURL : '';
    if (!signedUrl) {
      throw new Error('光鸭云盘未返回有效的播放直链（signedURL）');
    }
    return {
      kind: 'remote',
      url: signedUrl,
      headers: buildHeaders(cfg.deviceId || generateDeviceUuid()),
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
      const resp = await fetch(stream.url, { headers: stream.headers });
      if (!resp.ok) return null;
      return await resp.text();
    } catch {
      return null;
    }
  }
}
