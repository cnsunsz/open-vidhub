import type { MediaSource, RemoteEntry, WebDavSourceConfig } from '../../shared/types';
import type { MediaProvider, ResolvedStream } from './types';

function normalizeBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

function buildAuthHeader(username: string, password: string): Record<string, string> {
  if (!username && !password) return {};
  const token = Buffer.from(`${username}:${password}`, 'utf8').toString('base64');
  return { Authorization: `Basic ${token}` };
}

function joinWebDavUrl(baseUrl: string, subPath: string): string {
  const cleanBase = normalizeBaseUrl(baseUrl);
  const cleanSub = subPath.replace(/^\/+/, '');
  if (!cleanSub) return `${cleanBase}/`;
  const encodedSegments = cleanSub
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(decodeURIComponentSafe(seg)));
  return `${cleanBase}/${encodedSegments.join('/')}`;
}

function decodeURIComponentSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function unescapeXml(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

export function parsePropfindXml(xml: string, requestedUrl: string, baseUrl: string): RemoteEntry[] {
  const reqPath = new URL(requestedUrl).pathname.replace(/\/+$/, '');
  const basePath = new URL(normalizeBaseUrl(baseUrl)).pathname.replace(/\/+$/, '');

  const responses = xml.match(/<(?:[a-zA-Z0-9_-]+:)?response\b[^>]*>[\s\S]*?<\/(?:[a-zA-Z0-9_-]+:)?response>/gi) ?? [];
  const entries: RemoteEntry[] = [];

  for (const block of responses) {
    const hrefMatch = block.match(/<(?:[a-zA-Z0-9_-]+:)?href\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?href>/i);
    if (!hrefMatch) continue;
    const rawHref = unescapeXml(hrefMatch[1].trim());
    let pathname = rawHref;
    if (/^https?:\/\//i.test(rawHref)) {
      try {
        pathname = new URL(rawHref).pathname;
      } catch {
        continue;
      }
    }

    const decodedPath = decodeURIComponentSafe(pathname).replace(/\/+$/, '');
    const decodedReqPath = decodeURIComponentSafe(reqPath).replace(/\/+$/, '');
    if (decodedPath === decodedReqPath) {
      // Skip the directory itself
      continue;
    }

    const isCollection = /<(?:[a-zA-Z0-9_-]+:)?collection\b/i.test(block);
    const displayNameMatch = block.match(
      /<(?:[a-zA-Z0-9_-]+:)?displayname\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?displayname>/i,
    );
    const lengthMatch = block.match(
      /<(?:[a-zA-Z0-9_-]+:)?getcontentlength\b[^>]*>(\d+)<\/(?:[a-zA-Z0-9_-]+:)?getcontentlength>/i,
    );
    const modifiedMatch = block.match(
      /<(?:[a-zA-Z0-9_-]+:)?getlastmodified\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?getlastmodified>/i,
    );

    // Relative path from the configured WebDAV root
    let relPath = decodedPath;
    const decodedBasePath = decodeURIComponentSafe(basePath).replace(/\/+$/, '');
    if (decodedBasePath && relPath.startsWith(decodedBasePath)) {
      relPath = relPath.slice(decodedBasePath.length);
    }
    if (!relPath.startsWith('/')) relPath = `/${relPath}`;

    const segments = relPath.split('/').filter(Boolean);
    const fallbackName = segments[segments.length - 1] || relPath;
    const displayName = displayNameMatch ? unescapeXml(displayNameMatch[1].trim()) : '';
    const name = displayName && !displayName.includes('/') ? displayName : fallbackName;

    const size = lengthMatch ? Number(lengthMatch[1]) || 0 : 0;
    const modifiedAt = modifiedMatch ? Date.parse(modifiedMatch[1].trim()) || undefined : undefined;

    entries.push({
      id: relPath,
      name,
      path: relPath,
      isDirectory: isCollection,
      size,
      modifiedAt,
    });
  }

  return entries.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh-CN');
  });
}

export class WebDavProvider implements MediaProvider {
  async testConnection(config: unknown): Promise<{ ok: boolean; message: string }> {
    const cfg = config as WebDavSourceConfig;
    if (!cfg?.url) {
      return { ok: false, message: '请输入 WebDAV 服务器地址' };
    }
    try {
      const targetUrl = joinWebDavUrl(cfg.url, cfg.basePath || '');
      const resp = await fetch(targetUrl, {
        method: 'PROPFIND',
        headers: {
          ...buildAuthHeader(cfg.username || '', cfg.password || ''),
          Depth: '0',
          'Content-Type': 'application/xml; charset=utf-8',
        },
        body: '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>',
      });

      if (resp.status === 207 || resp.ok) {
        return { ok: true, message: 'WebDAV 连接成功（支持 123云盘及标准 WebDAV）' };
      }
      if (resp.status === 401 || resp.status === 403) {
        return { ok: false, message: '认证失败，请检查账号或 123云盘应用密码' };
      }
      return { ok: false, message: `服务器返回异常状态码 HTTP ${resp.status}` };
    } catch (err) {
      return {
        ok: false,
        message: `连接失败：${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  async listDirectory(source: MediaSource, folderIdOrPath?: string): Promise<RemoteEntry[]> {
    const cfg = source.config as WebDavSourceConfig;
    const subPath = folderIdOrPath !== undefined ? folderIdOrPath : cfg.basePath || '';
    const targetUrl = joinWebDavUrl(cfg.url, subPath);

    const resp = await fetch(targetUrl, {
      method: 'PROPFIND',
      headers: {
        ...buildAuthHeader(cfg.username || '', cfg.password || ''),
        Depth: '1',
        'Content-Type': 'application/xml; charset=utf-8',
      },
      body: '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:displayname/><d:resourcetype/><d:getcontentlength/><d:getlastmodified/></d:prop></d:propfind>',
    });

    if (resp.status !== 207 && !resp.ok) {
      throw new Error(`WebDAV 列目录失败 (HTTP ${resp.status})`);
    }
    const xml = await resp.text();
    return parsePropfindXml(xml, targetUrl, cfg.url);
  }

  async resolveStream(source: MediaSource, remoteId: string, remotePath: string): Promise<ResolvedStream> {
    const cfg = source.config as WebDavSourceConfig;
    const targetUrl = joinWebDavUrl(cfg.url, remotePath || remoteId);
    return {
      kind: 'remote',
      url: targetUrl,
      headers: buildAuthHeader(cfg.username || '', cfg.password || ''),
    };
  }

  async readTextFile(source: MediaSource, remoteId: string, remotePath: string): Promise<string | null> {
    const cfg = source.config as WebDavSourceConfig;
    const targetUrl = joinWebDavUrl(cfg.url, remotePath || remoteId);
    try {
      const resp = await fetch(targetUrl, {
        headers: buildAuthHeader(cfg.username || '', cfg.password || ''),
      });
      if (!resp.ok) return null;
      return await resp.text();
    } catch {
      return null;
    }
  }

  getImageProxyHeaders(source: MediaSource): Record<string, string> {
    const cfg = source.config as WebDavSourceConfig;
    return buildAuthHeader(cfg.username || '', cfg.password || '');
  }

  buildFileUrl(source: MediaSource, remotePath: string): string {
    const cfg = source.config as WebDavSourceConfig;
    return joinWebDavUrl(cfg.url, remotePath);
  }
}
