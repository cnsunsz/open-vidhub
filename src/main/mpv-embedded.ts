import { ChildProcess, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { BrowserWindow } from 'electron';
import type {
  AppSettings,
  MpvControlCommand,
  MpvLiveState,
  MpvTrackInfo,
  PlaybackSession,
  ViewportBounds,
} from '../shared/types';
import { buildMpvArgs, detectMpvBinary, launchMpvPlayer, supportsEmbeddedMpv } from './mpv-launcher';

function readNativeWindowId(win: BrowserWindow): string {
  const buf = win.getNativeWindowHandle();
  if (process.platform === 'win32') {
    if (buf.length >= 8) {
      return buf.readBigUInt64LE(0).toString();
    }
    return String(buf.readUInt32LE(0));
  }
  return String(buf.readUInt32LE(0));
}

interface RawMpvTrack {
  id: number;
  type: 'audio' | 'sub' | 'video';
  title?: string;
  lang?: string;
  codec?: string;
  selected?: boolean;
  external?: boolean;
}

const INITIAL_STATE: MpvLiveState = {
  active: false,
  embedded: false,
  paused: false,
  buffering: true,
  timePos: 0,
  duration: 0,
  volume: 100,
  muted: false,
  speed: 1,
  tracks: [],
};

/**
 * Manages a native embedded mpv viewport child window (Windows HWND / Linux X11 --wid)
 * with full bidirectional JSON IPC, live codec/HDR/track telemetry, automatic gpu-next -> gpu
 * compatibility fallback, and seamless standalone-window fallback on macOS / Wayland.
 */
export class EmbeddedMpvManager {
  private videoWindow: BrowserWindow | null = null;
  private mpvProc: ChildProcess | null = null;
  private ipcSocket: net.Socket | null = null;
  private connectTimer: NodeJS.Timeout | null = null;
  private progressTimer: NodeJS.Timeout | null = null;
  private lastViewportBounds: ViewportBounds | null = null;
  private activeSession: PlaybackSession | null = null;
  private activeSettings: AppSettings | null = null;
  private activeMpvBin: string | null = null;
  private state: MpvLiveState = { ...INITIAL_STATE };
  private disposedHandlers: Array<() => void> = [];
  private stopping = false;

  constructor(
    private readonly getMainWindow: () => BrowserWindow | null,
    private readonly onStateChange: (state: MpvLiveState) => void,
    private readonly onProgress: (mediaId: string, pos: number, dur: number) => void,
  ) {}

  private emitState(): void {
    this.onStateChange({ ...this.state, tracks: [...this.state.tracks] });
  }

  async start(
    session: PlaybackSession,
    bounds: ViewportBounds,
    settings: AppSettings,
  ): Promise<{ ok: boolean; embedded: boolean; message: string }> {
    const detected = await detectMpvBinary(settings.mpvPath);
    if (!detected.found || !detected.path) {
      return {
        ok: false,
        embedded: false,
        message: '未检测到 mpv，已自动准备内置播放器或可在「设置」中配置 mpv 路径',
      };
    }

    await this.stop();
    this.stopping = false;
    this.activeSession = session;
    this.activeSettings = settings;
    this.activeMpvBin = detected.path;
    this.lastViewportBounds = bounds;

    const mainWindow = this.getMainWindow();
    const canEmbed = Boolean(mainWindow && supportsEmbeddedMpv() && settings.mpvDisplayMode !== 'external');

    if (!canEmbed || !mainWindow) {
      // macOS / Wayland / User-chosen external mode: launch standalone mpv window cleanly
      const target = session.localFilePath || session.directUrl || session.streamUrl;
      const isDirectRemote = Boolean(!session.localFilePath && session.directUrl);
      launchMpvPlayer({
        mpvBin: detected.path,
        streamUrl: target,
        headers: isDirectRemote ? session.directHeaders : undefined,
        title: session.subtitle ? `${session.title} - ${session.subtitle}` : session.title,
        resumePositionSec: session.resumePositionSec,
        subtitles: session.subtitles,
        settings,
        onProgress: (pos, dur) => this.onProgress(session.mediaId, pos, dur),
      });
      return {
        ok: true,
        embedded: false,
        message: `已通过独立 mpv 窗口直链播放 ${session.title}`,
      };
    }

    // Create child host window aligned to the renderer's video viewport
    const screenRect = this.computeScreenBounds(mainWindow, bounds);
    this.videoWindow = new BrowserWindow({
      parent: mainWindow,
      x: screenRect.x,
      y: screenRect.y,
      width: Math.max(100, screenRect.width),
      height: Math.max(100, screenRect.height),
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      skipTaskbar: true,
      focusable: false,
      backgroundColor: '#000000',
      show: true,
      webPreferences: {
        sandbox: true,
      },
    });
    this.videoWindow.loadURL('data:text/html,<html><body style="margin:0;background:#000"></body></html>');

    this.attachParentListeners(mainWindow);

    this.state = {
      ...INITIAL_STATE,
      active: true,
      embedded: true,
      mediaId: session.mediaId,
      title: session.title,
      subtitle: session.subtitle,
      directUrl: session.directUrl,
      timePos: session.resumePositionSec || 0,
    };
    this.emitState();

    const wid = readNativeWindowId(this.videoWindow);
    this.spawnEmbeddedMpv(detected.path, session, settings, wid, false);

    return {
      ok: true,
      embedded: true,
      message: `已在窗口内启用 mpv 高解码播放 ${session.title}`,
    };
  }

  private spawnEmbeddedMpv(
    mpvBin: string,
    session: PlaybackSession,
    settings: AppSettings,
    wid: string,
    isFallbackVo: boolean,
  ): void {
    const ipcId = crypto.randomBytes(6).toString('hex');
    const ipcPath =
      process.platform === 'win32'
        ? `\\\\.\\pipe\\open-vidhub-embed-${ipcId}`
        : path.join(os.tmpdir(), `open-vidhub-embed-${ipcId}.sock`);

    const target = session.localFilePath || session.directUrl || session.streamUrl;
    const isDirectRemote = Boolean(!session.localFilePath && session.directUrl);
    const args = buildMpvArgs({
      streamUrl: target,
      ipcPath,
      title: session.subtitle ? `${session.title} - ${session.subtitle}` : session.title,
      resumePositionSec: session.resumePositionSec,
      subtitles: session.subtitles,
      headers: isDirectRemote ? session.directHeaders : undefined,
      settings,
      wid,
      voOverride: isFallbackVo ? 'gpu' : undefined,
    });

    const startedAt = Date.now();
    const child = spawn(mpvBin, args, {
      detached: false,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    this.mpvProc = child;

    let stderrBuf = '';
    child.stderr?.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
      if (stderrBuf.length > 4000) stderrBuf = stderrBuf.slice(-4000);
    });

    this.connectIpcWithRetry(ipcPath, 20);

    if (this.progressTimer) clearInterval(this.progressTimer);
    this.progressTimer = setInterval(() => {
      if (this.state.active && this.state.mediaId && this.state.timePos > 1 && this.state.duration > 0) {
        this.onProgress(this.state.mediaId, this.state.timePos, this.state.duration);
      }
    }, 5000);

    child.on('exit', (code) => {
      if (this.stopping || this.mpvProc !== child) return;

      // Compatibility fallback: if gpu-next exited quickly with error on older GPU, retry with --vo=gpu
      const elapsed = Date.now() - startedAt;
      if (!isFallbackVo && code !== 0 && elapsed < 3500 && settings.mpvVo === 'gpu-next' && this.videoWindow && !this.videoWindow.isDestroyed()) {
        this.spawnEmbeddedMpv(mpvBin, session, settings, wid, true);
        return;
      }

      if (code !== 0 && code !== null) {
        this.state.error = `mpv 播放异常退出 (code=${code})：${stderrBuf.trim().slice(-200) || '请尝试切换兼容模式或独立窗口'}`;
        this.state.buffering = false;
        this.emitState();
      }
    });
  }

  private connectIpcWithRetry(ipcPath: string, retriesLeft: number): void {
    if (this.stopping || !this.mpvProc) return;

    const sock = net.createConnection(ipcPath);
    let connected = false;
    let buf = '';

    sock.on('connect', () => {
      connected = true;
      this.ipcSocket = sock;
      const props = [
        'time-pos',
        'duration',
        'pause',
        'volume',
        'mute',
        'speed',
        'paused-for-cache',
        'cache-buffering-state',
        'track-list',
        'video-params/w',
        'video-params/h',
        'video-params/primaries',
        'video-params/sig-peak',
        'video-codec',
        'hwdec-current',
      ];
      props.forEach((prop, idx) => {
        sock.write(JSON.stringify({ command: ['observe_property', idx + 1, prop] }) + '\n');
      });
    });

    sock.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      let changed = false;
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const msg = JSON.parse(line) as { event?: string; name?: string; data?: unknown };
          if (msg.event === 'file-loaded') {
            this.state.buffering = false;
            changed = true;
          } else if (msg.event === 'property-change') {
            changed = this.applyPropertyChange(msg.name || '', msg.data) || changed;
          }
        } catch {
          // ignore malformed line
        }
      }
      if (changed) this.emitState();
    });

    sock.on('error', () => {
      if (!connected && retriesLeft > 0 && !this.stopping) {
        this.connectTimer = setTimeout(() => {
          this.connectIpcWithRetry(ipcPath, retriesLeft - 1);
        }, 200);
      }
    });
  }

  private applyPropertyChange(name: string, data: unknown): boolean {
    switch (name) {
      case 'time-pos':
        if (typeof data === 'number' && Number.isFinite(data)) {
          this.state.timePos = data;
          return true;
        }
        return false;
      case 'duration':
        if (typeof data === 'number' && Number.isFinite(data)) {
          this.state.duration = data;
          this.state.buffering = false;
          return true;
        }
        return false;
      case 'pause':
        if (typeof data === 'boolean') {
          this.state.paused = data;
          return true;
        }
        return false;
      case 'paused-for-cache':
        if (typeof data === 'boolean') {
          this.state.buffering = data;
          return true;
        }
        return false;
      case 'cache-buffering-state':
        if (typeof data === 'number') {
          this.state.cachePercent = data;
          return true;
        }
        return false;
      case 'volume':
        if (typeof data === 'number') {
          this.state.volume = Math.round(data);
          return true;
        }
        return false;
      case 'mute':
        if (typeof data === 'boolean') {
          this.state.muted = data;
          return true;
        }
        return false;
      case 'speed':
        if (typeof data === 'number') {
          this.state.speed = Number(data.toFixed(2));
          return true;
        }
        return false;
      case 'video-params/w':
        if (typeof data === 'number') {
          this.state.videoWidth = data;
          return true;
        }
        return false;
      case 'video-params/h':
        if (typeof data === 'number') {
          this.state.videoHeight = data;
          return true;
        }
        return false;
      case 'video-params/primaries':
        if (typeof data === 'string' && data.toLowerCase().includes('bt.2020')) {
          this.state.hdrTag = this.state.hdrTag || 'HDR';
          return true;
        }
        return false;
      case 'video-params/sig-peak':
        if (typeof data === 'number' && data > 1.5) {
          this.state.hdrTag = 'HDR10';
          return true;
        }
        return false;
      case 'video-codec':
        if (typeof data === 'string') {
          this.state.videoCodec = data.split(' ')[0]?.toUpperCase();
          return true;
        }
        return false;
      case 'hwdec-current':
        if (typeof data === 'string') {
          this.state.hwdecCurrent = data || 'sw';
          return true;
        }
        return false;
      case 'track-list':
        if (Array.isArray(data)) {
          const tracks: MpvTrackInfo[] = (data as RawMpvTrack[])
            .filter((t) => t.type === 'audio' || t.type === 'sub' || t.type === 'video')
            .map((t) => ({
              id: t.id,
              type: t.type,
              title: t.title,
              lang: t.lang,
              codec: t.codec,
              selected: Boolean(t.selected),
              external: Boolean(t.external),
            }));
          this.state.tracks = tracks;
          return true;
        }
        return false;
      default:
        return false;
    }
  }

  sendCommand(cmd: MpvControlCommand): void {
    if (!this.ipcSocket || this.ipcSocket.destroyed) return;
    let payload: unknown[];
    switch (cmd.type) {
      case 'toggle-pause':
        payload = ['cycle', 'pause'];
        break;
      case 'set-pause':
        payload = ['set_property', 'pause', cmd.value];
        break;
      case 'seek':
        payload = ['seek', cmd.seconds, cmd.relative ? 'relative' : 'absolute'];
        break;
      case 'set-volume':
        payload = ['set_property', 'volume', Math.max(0, Math.min(130, cmd.value))];
        break;
      case 'set-mute':
        payload = ['set_property', 'mute', cmd.value];
        break;
      case 'set-speed':
        payload = ['set_property', 'speed', cmd.value];
        break;
      case 'set-audio-track':
        payload = ['set_property', 'aid', cmd.id];
        break;
      case 'set-sub-track':
        payload = ['set_property', 'sid', cmd.id];
        break;
    }
    this.ipcSocket.write(JSON.stringify({ command: payload }) + '\n');
  }

  setViewportBounds(bounds: ViewportBounds): void {
    this.lastViewportBounds = bounds;
    const mainWindow = this.getMainWindow();
    if (!mainWindow || !this.videoWindow || this.videoWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) {
      this.videoWindow.hide();
      return;
    }
    const rect = this.computeScreenBounds(mainWindow, bounds);
    if (rect.width >= 50 && rect.height >= 50) {
      this.videoWindow.setBounds(rect);
      if (!this.videoWindow.isVisible()) {
        this.videoWindow.showInactive();
      }
    }
  }

  async popOutExternal(): Promise<{ ok: boolean; message: string }> {
    if (!this.activeSession || !this.activeMpvBin || !this.activeSettings) {
      return { ok: false, message: '当前没有活动中的 mpv 播放任务' };
    }
    const session = {
      ...this.activeSession,
      resumePositionSec: Math.max(this.state.timePos, this.activeSession.resumePositionSec),
    };
    const mpvBin = this.activeMpvBin;
    const settings = this.activeSettings;
    await this.stop();

    const target = session.localFilePath || session.directUrl || session.streamUrl;
    const isDirectRemote = Boolean(!session.localFilePath && session.directUrl);
    launchMpvPlayer({
      mpvBin,
      streamUrl: target,
      headers: isDirectRemote ? session.directHeaders : undefined,
      title: session.subtitle ? `${session.title} - ${session.subtitle}` : session.title,
      resumePositionSec: session.resumePositionSec,
      subtitles: session.subtitles,
      settings,
      onProgress: (pos, dur) => this.onProgress(session.mediaId, pos, dur),
    });
    return { ok: true, message: `已弹出独立 mpv 窗口继续播放 ${session.title}` };
  }

  async stop(): Promise<void> {
    this.stopping = true;
    if (this.connectTimer) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
    if (this.progressTimer) {
      clearInterval(this.progressTimer);
      this.progressTimer = null;
    }

    // Save final playback progress before closing
    if (this.state.active && this.state.mediaId && this.state.timePos > 2 && this.state.duration > 0) {
      this.onProgress(this.state.mediaId, this.state.timePos, this.state.duration);
    }

    if (this.ipcSocket && !this.ipcSocket.destroyed) {
      try {
        this.ipcSocket.write(JSON.stringify({ command: ['quit'] }) + '\n');
      } catch {
        // ignore
      }
      this.ipcSocket.destroy();
      this.ipcSocket = null;
    }

    if (this.mpvProc) {
      const proc = this.mpvProc;
      this.mpvProc = null;
      try {
        proc.kill();
      } catch {
        // ignore
      }
    }

    this.detachParentListeners();

    if (this.videoWindow && !this.videoWindow.isDestroyed()) {
      this.videoWindow.destroy();
    }
    this.videoWindow = null;
    this.activeSession = null;

    this.state = { ...INITIAL_STATE };
    this.emitState();
  }

  private computeScreenBounds(mainWindow: BrowserWindow, rel: ViewportBounds): ViewportBounds {
    const content = mainWindow.getContentBounds();
    return {
      x: Math.round(content.x + rel.x),
      y: Math.round(content.y + rel.y),
      width: Math.max(100, Math.round(rel.width)),
      height: Math.max(100, Math.round(rel.height)),
    };
  }

  private attachParentListeners(mainWindow: BrowserWindow): void {
    this.detachParentListeners();

    const sync = () => {
      if (this.lastViewportBounds) {
        this.setViewportBounds(this.lastViewportBounds);
      }
    };
    const onMinimize = () => {
      if (this.videoWindow && !this.videoWindow.isDestroyed()) {
        this.videoWindow.hide();
      }
    };
    const onRestore = () => {
      sync();
    };
    const onClosed = () => {
      this.stop().catch(() => {});
    };

    const events: Array<[string, () => void]> = [
      ['move', sync],
      ['resize', sync],
      ['maximize', sync],
      ['unmaximize', sync],
      ['enter-full-screen', sync],
      ['leave-full-screen', sync],
      ['minimize', onMinimize],
      ['restore', onRestore],
      ['closed', onClosed],
    ];

    for (const [ev, fn] of events) {
      mainWindow.on(ev as never, fn);
      this.disposedHandlers.push(() => {
        if (!mainWindow.isDestroyed()) {
          mainWindow.removeListener(ev as never, fn);
        }
      });
    }
  }

  private detachParentListeners(): void {
    for (const dispose of this.disposedHandlers) {
      dispose();
    }
    this.disposedHandlers = [];
  }
}
