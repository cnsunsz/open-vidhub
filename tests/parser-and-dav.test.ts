import http from 'node:http';
import { describe, expect, it } from 'vitest';
import { parseMediaFilename } from '../src/main/metadata/filename-parser';
import { parseNfoXml } from '../src/main/metadata/nfo-parser';
import { buildMpvArgs } from '../src/main/mpv-launcher';
import { parsePropfindXml } from '../src/main/providers/webdav';
import { DEFAULT_SETTINGS } from '../src/main/store';
import { resolveFinalRedirectUrl } from '../src/main/stream-proxy';
import { decryptSyncPayload, encryptSyncPayload } from '../src/main/sync/crypto';
import { mergeSnapshotIntoState, type SyncSnapshotPayload } from '../src/main/sync/sync-manager';
import { convertAssToVtt, convertSrtToVtt } from '../src/shared/video-utils';

describe('parseMediaFilename', () => {
  it('parses Chinese movie with 4K HDR tags', () => {
    const res = parseMediaFilename('流浪地球2.2023.2160p.WEB-DL.H265.HDR10.mkv');
    expect(res.title).toBe('流浪地球2');
    expect(res.year).toBe(2023);
    expect(res.mediaType).toBe('movie');
    expect(res.resolution).toBe('4K');
    expect(res.videoCodec).toBe('HEVC');
    expect(res.hdrTag).toBe('HDR');
  });

  it('parses SxxExx TV episode with Dolby Vision', () => {
    const res = parseMediaFilename('庆余年.Joy.of.Life.S02E05.2160p.DV.HEVC.mp4');
    expect(res.title).toBe('庆余年 Joy of Life');
    expect(res.mediaType).toBe('tv');
    expect(res.season).toBe(2);
    expect(res.episode).toBe(5);
    expect(res.hdrTag).toBe('DV');
  });

  it('parses fansub anime naming with episode number', () => {
    const res = parseMediaFilename('[LoliHouse] 葬送的芙莉莲 - 01 [WebRip 1080p HEVC-10bit].mkv');
    expect(res.title).toBe('葬送的芙莉莲');
    expect(res.mediaType).toBe('tv');
    expect(res.season).toBe(1);
    expect(res.episode).toBe(1);
    expect(res.resolution).toBe('1080P');
  });

  it('parses Chinese episode format 第N集', () => {
    const res = parseMediaFilename('三体.第12集.4K.mkv');
    expect(res.title).toBe('三体');
    expect(res.mediaType).toBe('tv');
    expect(res.season).toBe(1);
    expect(res.episode).toBe(12);
  });
});

describe('parseNfoXml', () => {
  it('parses standard Kodi/Emby movie NFO', () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
      <movie>
        <title>星际穿越</title>
        <originaltitle>Interstellar</originaltitle>
        <year>2014</year>
        <rating>9.4</rating>
        <plot>近未来地球生态崩溃，宇航员穿越虫洞寻找新家园。</plot>
        <genre>科幻</genre>
        <genre>冒险</genre>
        <uniqueid type="tmdb">157336</uniqueid>
      </movie>`;
    const meta = parseNfoXml(xml);
    expect(meta?.title).toBe('星际穿越');
    expect(meta?.year).toBe(2014);
    expect(meta?.rating).toBe(9.4);
    expect(meta?.genres).toEqual(['科幻', '冒险']);
    expect(meta?.externalIds?.tmdbId).toBe(157336);
  });
});

describe('parsePropfindXml (123Pan / WebDAV)', () => {
  it('parses WebDAV 207 response and skips self directory', () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
      <D:multistatus xmlns:D="DAV:">
        <D:response>
          <D:href>/webdav/Movies/</D:href>
          <D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat>
        </D:response>
        <D:response>
          <D:href>/webdav/Movies/%E6%B5%81%E6%B5%AA%E5%9C%B0%E7%90%832.2023.mkv</D:href>
          <D:propstat>
            <D:prop>
              <D:displayname>流浪地球2.2023.mkv</D:displayname>
              <D:getcontentlength>4294967296</D:getcontentlength>
              <D:resourcetype/>
            </D:prop>
          </D:propstat>
        </D:response>
      </D:multistatus>`;
    const entries = parsePropfindXml(
      xml,
      'https://webdav.123pan.cn/webdav/Movies/',
      'https://webdav.123pan.cn/webdav',
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].name).toBe('流浪地球2.2023.mkv');
    expect(entries[0].path).toBe('/Movies/流浪地球2.2023.mkv');
    expect(entries[0].isDirectory).toBe(false);
    expect(entries[0].size).toBe(4294967296);
  });
});

describe('subtitle converters', () => {
  it('converts SRT timestamps to WebVTT', () => {
    const vtt = convertSrtToVtt('1\n00:00:01,500 --> 00:00:04,200\n你好世界\n');
    expect(vtt).toContain('WEBVTT');
    expect(vtt).toContain('00:00:01.500 --> 00:00:04.200');
    expect(vtt).toContain('你好世界');
  });

  it('converts ASS dialogue lines to WebVTT', () => {
    const ass = `[Events]\nDialogue: 0,0:01:02.34,0:01:05.67,Default,,0,0,0,,{\\an8}第一行\\N第二行`;
    const vtt = convertAssToVtt(ass);
    expect(vtt).toContain('00:01:02.340 --> 00:01:05.670');
    expect(vtt).toContain('第一行\n第二行');
  });
});

describe('resolveFinalRedirectUrl (302 CDN direct-link resolution)', () => {
  it('follows cross-origin 302 redirect and strips Authorization header on final CDN', async () => {
    let cdnSawAuth: string | undefined;

    const cdnServer = http.createServer((req, res) => {
      cdnSawAuth = req.headers.authorization;
      res.statusCode = 206;
      res.setHeader('Content-Range', 'bytes 0-0/10');
      res.end('x');
    });

    const originServer = http.createServer((_req, res) => {
      const cdnPort = (cdnServer.address() as { port: number }).port;
      res.statusCode = 302;
      res.setHeader('Location', `http://127.0.0.1:${cdnPort}/cdn/movie.mkv?sig=abc`);
      res.end();
    });

    await new Promise<void>((r) => cdnServer.listen(0, '127.0.0.1', r));
    await new Promise<void>((r) => originServer.listen(0, '127.0.0.1', r));

    try {
      const originPort = (originServer.address() as { port: number }).port;
      const cdnPort = (cdnServer.address() as { port: number }).port;
      const resolved = await resolveFinalRedirectUrl(`http://localhost:${originPort}/webdav/movie.mkv`, {
        Authorization: 'Basic dXNlcjpwYXNz',
      });

      expect(resolved.redirected).toBe(true);
      expect(resolved.url).toBe(`http://127.0.0.1:${cdnPort}/cdn/movie.mkv?sig=abc`);
      expect(resolved.headers['Authorization']).toBeUndefined();
      expect(cdnSawAuth).toBeUndefined();
    } finally {
      await new Promise<void>((r) => originServer.close(() => r()));
      await new Promise<void>((r) => cdnServer.close(() => r()));
    }
  });
});

describe('buildMpvArgs (high-decode & embedded compatibility)', () => {
  it('builds gpu-next + Dolby Vision / HDR auto tone-mapping + embedded wid args', () => {
    const args = buildMpvArgs({
      streamUrl: 'https://cdn.example.com/4k-dv.mkv',
      ipcPath: '\\\\.\\pipe\\test-mpv',
      title: '测试 4K 杜比视界',
      resumePositionSec: 120,
      subtitles: [{ id: '1', label: 'zh.ass', format: 'ass', url: 'http://127.0.0.1:9999/sub.vtt' }],
      headers: { 'User-Agent': 'CustomUA/1.0', Referer: 'https://cdn.example.com/' },
      settings: { mpvVo: 'gpu-next', mpvHwdec: 'auto-safe', mpvHdrMode: 'auto' },
      wid: '123456',
    });

    expect(args).toContain('--vo=gpu-next');
    expect(args).toContain('--hwdec=auto-safe');
    expect(args).toContain('--tone-mapping=bt.2446a');
    expect(args).toContain('--wid=123456');
    expect(args).toContain('--osc=no');
    expect(args).toContain('--start=120');
    expect(args).toContain('--user-agent=CustomUA/1.0');
    expect(args).toContain('--http-header-fields=Referer: https://cdn.example.com/');
    expect(args[args.length - 1]).toBe('https://cdn.example.com/4k-dv.mkv');
  });

  it('supports gpu fallback override for older GPUs', () => {
    const args = buildMpvArgs({
      streamUrl: 'D:\\Movies\\test.mkv',
      ipcPath: '\\\\.\\pipe\\test-mpv',
      title: 'Fallback',
      resumePositionSec: 0,
      subtitles: [],
      settings: { mpvVo: 'gpu-next', mpvHwdec: 'auto-copy', mpvHdrMode: 'sdr-tonemap' },
      voOverride: 'gpu',
    });

    expect(args).toContain('--vo=gpu');
    expect(args).toContain('--target-colorspace-hint=no');
    expect(args).toContain('--gamut-mapping-mode=perceptual');
  });
});

describe('multi-device E2E encrypted sync', () => {
  it('encrypts and decrypts account payload with AES-256-GCM and rejects wrong passphrase', () => {
    const sample = {
      sources: [{ id: 's1', name: '光鸭', type: 'guangya', token: 'secret-token-123' }],
      progress: { m1: { positionSec: 420, durationSec: 3600 } },
    };

    const envelope = encryptSyncPayload(sample, 'my-strong-pass');
    expect(envelope.format).toBe('open-vidhub-sync-v1');
    expect(envelope.ciphertext).not.toContain('secret-token-123');

    const decoded = decryptSyncPayload<typeof sample>(envelope, 'my-strong-pass');
    expect(decoded).toEqual(sample);

    expect(() => decryptSyncPayload(envelope, 'wrong-pass')).toThrow();
  });

  it('merges cloud accounts & newest watch progress while keeping device-local mpvPath & local folders', () => {
    const localState = {
      sources: [
        {
          id: 'local-1',
          name: '本机电影盘',
          type: 'local' as const,
          config: { rootPath: 'D:\\Movies' },
          createdAt: 100,
        },
      ],
      progress: {
        m1: { mediaId: 'm1', positionSec: 100, durationSec: 1000, completed: false, updatedAt: 1000 },
        m2: { mediaId: 'm2', positionSec: 500, durationSec: 1000, completed: false, updatedAt: 5000 },
      },
      settings: {
        ...DEFAULT_SETTINGS,
        mpvPath: 'D:\\tools\\mpv\\mpv.exe',
      },
    };

    const remoteSnapshot: SyncSnapshotPayload = {
      schemaVersion: 1,
      exportedAt: 6000,
      sources: [
        {
          id: 'gy-1',
          name: '光鸭主账号',
          type: 'guangya',
          config: { accessToken: 'tok', refreshToken: 'ref', deviceId: 'dev-1' },
          createdAt: 200,
        },
      ],
      sharedSettings: {
        tmdbApiKey: 'user-tmdb-key',
        mpvHdrMode: 'sdr-tonemap',
      },
      progress: {
        m1: { mediaId: 'm1', positionSec: 600, durationSec: 1000, completed: false, updatedAt: 4000 }, // newer -> wins
        m2: { mediaId: 'm2', positionSec: 200, durationSec: 1000, completed: false, updatedAt: 2000 }, // older -> ignored
      },
    };

    const merged = mergeSnapshotIntoState(localState, remoteSnapshot);
    expect(merged.sources.map((s) => s.id).sort()).toEqual(['gy-1', 'local-1']);
    expect(merged.progress.m1.positionSec).toBe(600);
    expect(merged.progress.m2.positionSec).toBe(500);
    expect(merged.settings.tmdbApiKey).toBe('user-tmdb-key');
    expect(merged.settings.mpvHdrMode).toBe('sdr-tonemap');
    expect(merged.settings.mpvPath).toBe('D:\\tools\\mpv\\mpv.exe');
  });
});
