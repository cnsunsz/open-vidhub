import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { AppSettings, SubtitleTrack } from '../shared/types';

const execFileAsync = promisify(execFile);

const COMMON_WINDOWS_MPV_PATHS = [
  'C:\\Program Files\\mpv\\mpv.exe',
  'C:\\Program Files (x86)\\mpv\\mpv.exe',
  path.join(os.homedir(), 'scoop', 'shims', 'mpv.exe'),
  path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'mpv', 'mpv.exe'),
  path.join(os.homedir(), 'AppData', 'Local', 'Microsoft', 'WinGet', 'Links', 'mpv.exe'),
  'D:\\Software\\mpv\\mpv.exe',
  'D:\\mpv\\mpv.exe',
];

const COMMON_MAC_MPV_PATHS = [
  '/opt/homebrew/bin/mpv',
  '/usr/local/bin/mpv',
  '/Applications/mpv.app/Contents/MacOS/mpv',
];

export function supportsEmbeddedMpv(): boolean {
  if (process.platform === 'win32') return true;
  if (process.platform === 'linux') {
    // X11 supports --wid cleanly; Wayland falls back to standalone window
    return (process.env.XDG_SESSION_TYPE || '').toLowerCase() !== 'wayland';
  }
  return false;
}

export async function detectMpvBinary(configuredPath?: string): Promise<{
  found: boolean;
  path?: string;
  version?: string;
  supportsEmbedded: boolean;
}> {
  const candidates: string[] = [];
  if (configuredPath?.trim()) candidates.push(configuredPath.trim());
  if (process.resourcesPath) {
    candidates.push(
      path.join(
        process.resourcesPath,
        'mpv',
        process.platform === 'win32' ? 'mpv.exe' : 'mpv',
      ),
    );
  }
  candidates.push('mpv');
  if (process.platform === 'win32') {
    candidates.push(...COMMON_WINDOWS_MPV_PATHS);
  } else if (process.platform === 'darwin') {
    candidates.push(...COMMON_MAC_MPV_PATHS);
  } else {
    candidates.push('/usr/bin/mpv', '/usr/local/bin/mpv');
  }

  for (const bin of candidates) {
    if (bin !== 'mpv' && !fs.existsSync(bin)) continue;
    try {
      const { stdout } = await execFileAsync(bin, ['--version'], { timeout: 3500 });
      const firstLine = stdout.split(/\r?\n/)[0]?.trim() || 'mpv';
      return {
        found: true,
        path: bin,
        version: firstLine,
        supportsEmbedded: supportsEmbeddedMpv(),
      };
    } catch {
      // try next candidate
    }
  }
  return { found: false, supportsEmbedded: supportsEmbeddedMpv() };
}

export interface BuildMpvArgsOptions {
  streamUrl: string;
  ipcPath: string;
  title: string;
  resumePositionSec: number;
  subtitles: SubtitleTrack[];
  headers?: Record<string, string>;
  settings: Pick<AppSettings, 'mpvVo' | 'mpvHwdec' | 'mpvHdrMode'>;
  wid?: string;
  voOverride?: 'gpu-next' | 'gpu';
}

/**
 * Builds high-decode, cross-platform mpv arguments tuned for 4K HDR10, Dolby Vision,
 * HEVC 10bit, AV1, DTS/TrueHD, ASS subtitles, and resilient cloud direct-link streaming.
 */
export function buildMpvArgs(opts: BuildMpvArgsOptions): string[] {
  const vo = opts.voOverride || opts.settings.mpvVo || 'gpu-next';
  const hwdec = opts.settings.mpvHwdec || 'auto-safe';
  const hdrMode = opts.settings.mpvHdrMode || 'auto';

  const args: string[] = [
    `--force-media-title=${opts.title}`,
    `--input-ipc-server=${opts.ipcPath}`,
    `--vo=${vo}`,
    `--hwdec=${hwdec}`,
    // High-bitrate cloud direct-link streaming resilience
    '--cache=yes',
    '--demuxer-max-bytes=256MiB',
    '--demuxer-max-back-bytes=64MiB',
    '--network-timeout=30',
    '--stream-lavf-o=reconnect=1,reconnect_streamed=1,reconnect_delay_max=5',
    // Audio & subtitle defaults for Chinese + international media
    '--alang=zh,chi,zho,cmn,yue,en,eng,jpn',
    '--slang=zh,chi,zho,chs,sc,zh-Hans,en,eng',
    '--sub-auto=fuzzy',
    '--audio-channels=auto-safe',
  ];

  // HDR & Dolby Vision color pipeline
  if (hdrMode === 'hdr-passthrough') {
    if (process.platform === 'win32') args.push('--gpu-api=d3d11');
    args.push('--target-colorspace-hint=yes');
  } else if (hdrMode === 'sdr-tonemap') {
    args.push(
      '--target-colorspace-hint=no',
      '--tone-mapping=bt.2446a',
      '--gamut-mapping-mode=perceptual',
      '--hdr-compute-peak=yes',
    );
  } else {
    // Auto: HDR passthrough on HDR displays + clean Dolby Vision / HDR10 tone-mapping on SDR monitors
    args.push(
      '--target-colorspace-hint=auto',
      '--tone-mapping=bt.2446a',
      '--hdr-compute-peak=yes',
    );
  }

  if (opts.wid) {
    args.push(
      `--wid=${opts.wid}`,
      '--no-border',
      '--osc=no',
      '--osd-bar=no',
      '--keep-open=yes',
    );
  } else {
    args.push('--keep-open=no');
  }

  if (opts.resumePositionSec > 5) {
    args.push(`--start=${Math.floor(opts.resumePositionSec)}`);
  }

  if (opts.headers && /^https?:\/\//i.test(opts.streamUrl)) {
    const headerPairs: string[] = [];
    for (const [k, v] of Object.entries(opts.headers)) {
      if (k.toLowerCase() === 'user-agent') {
        args.push(`--user-agent=${v}`);
      } else {
        headerPairs.push(`${k}: ${v}`);
      }
    }
    if (headerPairs.length > 0) {
      args.push(`--http-header-fields=${headerPairs.join(',')}`);
    }
  }

  for (const sub of opts.subtitles) {
    args.push(`--sub-file=${sub.url}`);
  }

  args.push(opts.streamUrl);
  return args;
}

export interface LaunchMpvOptions {
  mpvBin: string;
  streamUrl: string;
  headers?: Record<string, string>;
  title: string;
  resumePositionSec: number;
  subtitles: SubtitleTrack[];
  settings: Pick<AppSettings, 'mpvVo' | 'mpvHwdec' | 'mpvHdrMode'>;
  onProgress: (positionSec: number, durationSec: number) => void;
}

export function launchMpvPlayer(opts: LaunchMpvOptions): void {
  const ipcId = crypto.randomBytes(6).toString('hex');
  const ipcPath =
    process.platform === 'win32'
      ? `\\\\.\\pipe\\open-vidhub-mpv-${ipcId}`
      : path.join(os.tmpdir(), `open-vidhub-mpv-${ipcId}.sock`);

  const args = buildMpvArgs({
    streamUrl: opts.streamUrl,
    ipcPath,
    title: opts.title,
    resumePositionSec: opts.resumePositionSec,
    subtitles: opts.subtitles,
    headers: opts.headers,
    settings: opts.settings,
  });

  const child = spawn(opts.mpvBin, args, {
    detached: false,
    stdio: 'ignore',
  });

  let lastPos = opts.resumePositionSec;
  let lastDur = 0;
  let pollTimer: NodeJS.Timeout | null = null;
  let client: net.Socket | null = null;

  const connectIpc = () => {
    const sock = net.createConnection(ipcPath);
    client = sock;
    let buf = '';

    sock.on('connect', () => {
      sock.write(JSON.stringify({ command: ['observe_property', 1, 'time-pos'] }) + '\n');
      sock.write(JSON.stringify({ command: ['observe_property', 2, 'duration'] }) + '\n');
    });

    sock.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const msg = JSON.parse(line) as { event?: string; name?: string; data?: number };
          if (msg.event === 'property-change') {
            if (msg.name === 'time-pos' && typeof msg.data === 'number' && Number.isFinite(msg.data)) {
              lastPos = msg.data;
            } else if (msg.name === 'duration' && typeof msg.data === 'number' && Number.isFinite(msg.data)) {
              lastDur = msg.data;
            }
          }
        } catch {
          // ignore malformed line
        }
      }
    });

    sock.on('error', () => {
      // mpv may still be starting or closed
    });
  };

  const connectTimer = setTimeout(connectIpc, 1200);
  pollTimer = setInterval(() => {
    if (lastPos > 0 && lastDur > 0) {
      opts.onProgress(lastPos, lastDur);
    }
  }, 5000);

  child.on('exit', () => {
    clearTimeout(connectTimer);
    if (pollTimer) clearInterval(pollTimer);
    client?.destroy();
    if (lastPos > 0 && lastDur > 0) {
      opts.onProgress(lastPos, lastDur);
    }
  });
}
