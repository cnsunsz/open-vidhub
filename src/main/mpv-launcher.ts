import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { SubtitleTrack } from '../shared/types';

const execFileAsync = promisify(execFile);

const COMMON_WINDOWS_MPV_PATHS = [
  'C:\\Program Files\\mpv\\mpv.exe',
  'C:\\Program Files (x86)\\mpv\\mpv.exe',
  path.join(os.homedir(), 'scoop', 'shims', 'mpv.exe'),
  path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'mpv', 'mpv.exe'),
  'D:\\Software\\mpv\\mpv.exe',
  'D:\\mpv\\mpv.exe',
];

const COMMON_MAC_MPV_PATHS = [
  '/opt/homebrew/bin/mpv',
  '/usr/local/bin/mpv',
  '/Applications/mpv.app/Contents/MacOS/mpv',
];

export async function detectMpvBinary(configuredPath?: string): Promise<{
  found: boolean;
  path?: string;
  version?: string;
}> {
  const candidates: string[] = [];
  if (configuredPath?.trim()) candidates.push(configuredPath.trim());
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
      const { stdout } = await execFileAsync(bin, ['--version'], { timeout: 3000 });
      const firstLine = stdout.split(/\r?\n/)[0]?.trim() || 'mpv';
      return { found: true, path: bin, version: firstLine };
    } catch {
      // try next candidate
    }
  }
  return { found: false };
}

export interface LaunchMpvOptions {
  mpvBin: string;
  /** Preferred zero-proxy target: local file path or resolved final CDN direct URL */
  streamUrl: string;
  headers?: Record<string, string>;
  title: string;
  resumePositionSec: number;
  subtitles: SubtitleTrack[];
  onProgress: (positionSec: number, durationSec: number) => void;
}

export function launchMpvPlayer(opts: LaunchMpvOptions): void {
  const ipcId = crypto.randomBytes(6).toString('hex');
  const ipcPath =
    process.platform === 'win32'
      ? `\\\\.\\pipe\\open-vidhub-mpv-${ipcId}`
      : path.join(os.tmpdir(), `open-vidhub-mpv-${ipcId}.sock`);

  const args: string[] = [
    `--force-media-title=${opts.title}`,
    `--input-ipc-server=${ipcPath}`,
    '--hwdec=auto-safe',
    '--keep-open=no',
    '--cache=yes',
    '--demuxer-max-bytes=150MiB',
  ];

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

  // Delay IPC connection briefly so mpv creates its pipe/socket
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
