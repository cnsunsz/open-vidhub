import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Readable } from 'node:stream';
import { convertAssToVtt, convertSrtToVtt, getExtension } from '../shared/video-utils';

export interface StreamRegistration {
  kind: 'remote' | 'local';
  url?: string;
  filePath?: string;
  headers?: Record<string, string>;
  mimeType?: string;
  expiresAt: number;
}

export interface SubtitleRegistration {
  kind: 'remote' | 'local';
  url?: string;
  filePath?: string;
  headers?: Record<string, string>;
  format: 'srt' | 'vtt' | 'ass' | 'ssa';
  expiresAt: number;
}

export interface ImageRegistration {
  kind: 'remote' | 'local';
  url?: string;
  filePath?: string;
  headers?: Record<string, string>;
}

const MIME_MAP: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.mov': 'video/quicktime',
  '.avi': 'video/x-msvideo',
  '.ts': 'video/mp2t',
  '.m2ts': 'video/mp2t',
  '.flv': 'video/x-flv',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

export class StreamProxyServer {
  private server: http.Server | null = null;
  private port = 0;
  private readonly streams = new Map<string, StreamRegistration>();
  private readonly subtitles = new Map<string, SubtitleRegistration>();
  private readonly images = new Map<string, ImageRegistration>();
  private readonly imageCacheDir: string;

  constructor(cacheDir: string) {
    this.imageCacheDir = path.join(cacheDir, 'posters');
  }

  async start(): Promise<number> {
    if (this.server) return this.port;
    fs.mkdirSync(this.imageCacheDir, { recursive: true });

    this.server = http.createServer((req, res) => {
      this.handleRequest(req, res).catch((err) => {
        if (!res.headersSent) {
          res.statusCode = 502;
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.end(`Proxy error: ${err instanceof Error ? err.message : String(err)}`);
        } else {
          res.destroy();
        }
      });
    });

    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = this.server.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Failed to bind local stream proxy port');
    }
    this.port = addr.port;
    return this.port;
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    await new Promise<void>((resolve) => this.server!.close(() => resolve()));
    this.server = null;
  }

  get baseUrl(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  registerStream(reg: Omit<StreamRegistration, 'expiresAt'>, ttlMs = 6 * 3600 * 1000): string {
    const token = crypto.randomBytes(16).toString('hex');
    this.streams.set(token, { ...reg, expiresAt: Date.now() + ttlMs });
    this.pruneExpired();
    return `${this.baseUrl}/stream/${token}`;
  }

  registerSubtitle(reg: Omit<SubtitleRegistration, 'expiresAt'>, ttlMs = 6 * 3600 * 1000): string {
    const token = crypto.randomBytes(16).toString('hex');
    this.subtitles.set(token, { ...reg, expiresAt: Date.now() + ttlMs });
    return `${this.baseUrl}/subtitle/${token}.vtt`;
  }

  registerImage(reg: ImageRegistration): string {
    const keySource = reg.kind === 'local' ? `local:${reg.filePath}` : `remote:${reg.url}`;
    const token = crypto.createHash('sha1').update(keySource).digest('hex');
    this.images.set(token, reg);
    return `${this.baseUrl}/image/${token}`;
  }

  async clearImageCache(): Promise<void> {
    try {
      const files = await fs.promises.readdir(this.imageCacheDir);
      await Promise.all(
        files.map((f) => fs.promises.rm(path.join(this.imageCacheDir, f), { force: true })),
      );
    } catch {
      // ignore
    }
  }

  private pruneExpired(): void {
    const now = Date.now();
    for (const [k, v] of this.streams) {
      if (v.expiresAt < now) this.streams.delete(k);
    }
    for (const [k, v] of this.subtitles) {
      if (v.expiresAt < now) this.subtitles.delete(k);
    }
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges');

    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    const parsed = new URL(req.url || '/', this.baseUrl);
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length < 2) {
      res.statusCode = 404;
      res.end('Not Found');
      return;
    }

    const [kind, rawToken] = parts;

    if (kind === 'stream') {
      const entry = this.streams.get(rawToken);
      if (!entry || entry.expiresAt < Date.now()) {
        res.statusCode = 404;
        res.end('Stream expired or not found');
        return;
      }
      if (entry.kind === 'local' && entry.filePath) {
        await this.serveLocalFile(req, res, entry.filePath, entry.mimeType);
      } else if (entry.kind === 'remote' && entry.url) {
        await this.serveRemoteStream(req, res, entry.url, entry.headers, entry.mimeType);
      } else {
        res.statusCode = 400;
        res.end('Invalid stream registration');
      }
      return;
    }

    if (kind === 'subtitle') {
      const token = rawToken.replace(/\.vtt$/i, '');
      const entry = this.subtitles.get(token);
      if (!entry || entry.expiresAt < Date.now()) {
        res.statusCode = 404;
        res.end('Subtitle not found');
        return;
      }
      await this.serveSubtitle(res, entry);
      return;
    }

    if (kind === 'image') {
      const entry = this.images.get(rawToken);
      if (!entry) {
        res.statusCode = 404;
        res.end('Image not found');
        return;
      }
      await this.serveImage(res, rawToken, entry);
      return;
    }

    res.statusCode = 404;
    res.end('Not Found');
  }

  private async serveLocalFile(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    filePath: string,
    explicitMime?: string,
  ): Promise<void> {
    const stat = await fs.promises.stat(filePath);
    const total = stat.size;
    const contentType = explicitMime || MIME_MAP[getExtension(filePath)] || 'application/octet-stream';
    const rangeHeader = req.headers.range;

    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', contentType);

    if (rangeHeader) {
      const match = rangeHeader.match(/bytes=(\d*)-(\d*)/);
      if (match) {
        const start = match[1] ? Number(match[1]) : 0;
        const end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
        if (start >= total || start > end) {
          res.statusCode = 416;
          res.setHeader('Content-Range', `bytes */${total}`);
          res.end();
          return;
        }
        res.statusCode = 206;
        res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
        res.setHeader('Content-Length', String(end - start + 1));
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        const rs = fs.createReadStream(filePath, { start, end });
        req.on('close', () => rs.destroy());
        rs.pipe(res);
        return;
      }
    }

    res.statusCode = 200;
    res.setHeader('Content-Length', String(total));
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const rs = fs.createReadStream(filePath);
    req.on('close', () => rs.destroy());
    rs.pipe(res);
  }

  private async serveRemoteStream(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    targetUrl: string,
    extraHeaders?: Record<string, string>,
    fallbackMime?: string,
  ): Promise<void> {
    const controller = new AbortController();
    req.on('close', () => controller.abort());

    const headers: Record<string, string> = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) OpenVidHub/0.1',
      ...(extraHeaders ?? {}),
    };
    if (req.headers.range) {
      headers['Range'] = req.headers.range;
    }

    const upstream = await fetch(targetUrl, {
      method: req.method === 'HEAD' ? 'HEAD' : 'GET',
      headers,
      redirect: 'follow',
      signal: controller.signal,
    });

    res.statusCode = upstream.status;
    const passHeaders = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag'];
    for (const h of passHeaders) {
      const val = upstream.headers.get(h);
      if (val) res.setHeader(h, val);
    }
    if (!upstream.headers.get('content-type') && fallbackMime) {
      res.setHeader('Content-Type', fallbackMime);
    }
    if (!upstream.headers.get('accept-ranges')) {
      res.setHeader('Accept-Ranges', 'bytes');
    }

    if (req.method === 'HEAD' || !upstream.body) {
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
    req.on('close', () => nodeStream.destroy());
    nodeStream.pipe(res);
  }

  private async serveSubtitle(res: http.ServerResponse, entry: SubtitleRegistration): Promise<void> {
    let rawText = '';
    if (entry.kind === 'local' && entry.filePath) {
      rawText = await fs.promises.readFile(entry.filePath, 'utf8');
    } else if (entry.kind === 'remote' && entry.url) {
      const resp = await fetch(entry.url, { headers: entry.headers });
      if (!resp.ok) {
        res.statusCode = resp.status;
        res.end('Failed to fetch subtitle');
        return;
      }
      rawText = await resp.text();
    }

    let vtt = rawText;
    if (entry.format === 'srt') {
      vtt = convertSrtToVtt(rawText);
    } else if (entry.format === 'ass' || entry.format === 'ssa') {
      vtt = convertAssToVtt(rawText);
    } else if (!rawText.trimStart().startsWith('WEBVTT')) {
      vtt = `WEBVTT\n\n${rawText}`;
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    res.end(vtt);
  }

  private async serveImage(
    res: http.ServerResponse,
    token: string,
    entry: ImageRegistration,
  ): Promise<void> {
    if (entry.kind === 'local' && entry.filePath) {
      const data = await fs.promises.readFile(entry.filePath);
      res.statusCode = 200;
      res.setHeader('Content-Type', MIME_MAP[getExtension(entry.filePath)] || 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.end(data);
      return;
    }

    const cacheFile = path.join(this.imageCacheDir, token);
    const metaFile = `${cacheFile}.type`;
    try {
      const [cachedData, cachedType] = await Promise.all([
        fs.promises.readFile(cacheFile),
        fs.promises.readFile(metaFile, 'utf8').catch(() => 'image/jpeg'),
      ]);
      res.statusCode = 200;
      res.setHeader('Content-Type', cachedType.trim() || 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.end(cachedData);
      return;
    } catch {
      // cache miss
    }

    if (!entry.url) {
      res.statusCode = 404;
      res.end('Missing image URL');
      return;
    }

    const headers: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      ...(entry.headers ?? {}),
    };
    // Douban images require Referer to bypass hotlink block
    if (entry.url.includes('doubanio.com') && !headers['Referer']) {
      headers['Referer'] = 'https://movie.douban.com/';
    }

    const resp = await fetch(entry.url, { headers, redirect: 'follow' });
    if (!resp.ok) {
      res.statusCode = resp.status;
      res.end('Failed to load remote image');
      return;
    }

    const contentType = resp.headers.get('content-type') || 'image/jpeg';
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length > 0 && buf.length < 15 * 1024 * 1024) {
      await Promise.all([
        fs.promises.writeFile(cacheFile, buf).catch(() => {}),
        fs.promises.writeFile(metaFile, contentType, 'utf8').catch(() => {}),
      ]);
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.end(buf);
  }
}
