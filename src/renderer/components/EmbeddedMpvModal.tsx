import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  AudioLines,
  Check,
  Copy,
  Cpu,
  ExternalLink,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Subtitles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { MediaItem, MpvLiveState, ViewportBounds } from '../../shared/types';
import { formatDuration } from '../../shared/video-utils';

export interface EmbeddedMpvModalProps {
  item: MediaItem;
  onClose: () => void;
  onFallbackBuiltin: (item: MediaItem) => void;
  onPoppedOut: (msg: string) => void;
}

const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3];

export const EmbeddedMpvModal: React.FC<EmbeddedMpvModalProps> = ({
  item,
  onClose,
  onFallbackBuiltin,
  onPoppedOut,
}) => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [mpvState, setMpvState] = useState<MpvLiveState>({
    active: true,
    embedded: true,
    mediaId: item.id,
    title: item.metadata.title,
    subtitle: item.fileName,
    paused: false,
    buffering: true,
    timePos: 0,
    duration: 0,
    volume: 100,
    muted: false,
    speed: 1,
    tracks: [],
  });
  const [openDrawer, setOpenDrawer] = useState<'none' | 'audio' | 'sub'>('none');
  const [copiedLink, setCopiedLink] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);

  const measureViewport = (): ViewportBounds => {
    const el = viewportRef.current;
    if (!el) return { x: 0, y: 56, width: window.innerWidth, height: Math.max(200, window.innerHeight - 150) };
    const r = el.getBoundingClientRect();
    return {
      x: Math.round(r.left),
      y: Math.round(r.top),
      width: Math.max(100, Math.round(r.width)),
      height: Math.max(100, Math.round(r.height)),
    };
  };

  useEffect(() => {
    const unsub = window.vidhub.onMpvState((next) => {
      setMpvState(next);
    });

    let cancelled = false;
    const startTimer = window.setTimeout(async () => {
      if (cancelled) return;
      try {
        const bounds = measureViewport();
        const res = await window.vidhub.mpvStartEmbedded(item.id, bounds);
        if (cancelled) return;
        if (!res.ok) {
          // Seamless compatibility fallback to built-in HTML5/HLS player
          onFallbackBuiltin(item);
          return;
        }
        if (!res.embedded) {
          // On macOS / Wayland / external preference: standalone mpv window opened
          onPoppedOut(res.message);
        }
      } catch (err) {
        if (!cancelled) {
          setBootError(err instanceof Error ? err.message : String(err));
        }
      }
    }, 60);

    return () => {
      cancelled = true;
      window.clearTimeout(startTimer);
      unsub();
      window.vidhub.mpvStop().catch(() => {});
    };
  }, [item, onFallbackBuiltin, onPoppedOut]);

  // Keep native mpv child window pixel-aligned whenever layout or drawer changes
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const sync = () => {
      window.vidhub.mpvSetBounds(measureViewport()).catch(() => {});
    };

    const ro = new ResizeObserver(sync);
    ro.observe(el);
    window.addEventListener('resize', sync);
    sync();

    return () => {
      ro.disconnect();
      window.removeEventListener('resize', sync);
    };
  }, [openDrawer, isFullscreen]);

  // Keyboard shortcuts forwarded directly via IPC to mpv
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
          setIsFullscreen(false);
        } else {
          onClose();
        }
      } else if (e.key === ' ') {
        e.preventDefault();
        window.vidhub.mpvCommand({ type: 'toggle-pause' });
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        window.vidhub.mpvCommand({ type: 'seek', seconds: 10, relative: true });
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        window.vidhub.mpvCommand({ type: 'seek', seconds: -10, relative: true });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        window.vidhub.mpvCommand({ type: 'set-volume', value: Math.min(130, mpvState.volume + 5) });
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        window.vidhub.mpvCommand({ type: 'set-volume', value: Math.max(0, mpvState.volume - 5) });
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        window.vidhub.mpvCommand({ type: 'set-mute', value: !mpvState.muted });
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        toggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mpvState.volume, mpvState.muted, onClose]);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement
        .requestFullscreen()
        .then(() => setIsFullscreen(true))
        .catch(() => {});
    } else {
      document
        .exitFullscreen()
        .then(() => setIsFullscreen(false))
        .catch(() => {});
    }
  };

  const cycleSpeed = () => {
    const idx = PLAYBACK_RATES.findIndex((r) => Math.abs(r - mpvState.speed) < 0.05);
    const next = PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length];
    window.vidhub.mpvCommand({ type: 'set-speed', value: next });
  };

  const audioTracks = mpvState.tracks.filter((t) => t.type === 'audio');
  const subTracks = mpvState.tracks.filter((t) => t.type === 'sub');
  const activeSub = subTracks.find((t) => t.selected);

  const resolutionLabel =
    mpvState.videoWidth && mpvState.videoHeight
      ? mpvState.videoWidth >= 3800
        ? `4K (${mpvState.videoWidth}×${mpvState.videoHeight})`
        : `${mpvState.videoWidth}×${mpvState.videoHeight}`
      : null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#06080d] select-none">
      {/* Top Cinema Bar (always above native HWND viewport) */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-white/10 bg-[#0b0e17] px-5">
        <div className="flex items-center gap-3.5 min-w-0">
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 cursor-pointer"
            title="返回 (Esc)"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-sm font-semibold text-white">
                {mpvState.title || item.metadata.title}
              </h2>
              <span className="shrink-0 rounded bg-indigo-500/25 border border-indigo-400/35 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-200">
                mpv 内嵌高解码
              </span>
            </div>
            <div className="flex items-center gap-2 text-[11px] text-zinc-400 mt-0.5">
              {resolutionLabel && <span>{resolutionLabel}</span>}
              {mpvState.videoCodec && (
                <span className="rounded bg-white/10 px-1.5 py-0.2 text-zinc-200 font-mono">
                  {mpvState.videoCodec}
                </span>
              )}
              {mpvState.hwdecCurrent && (
                <span className="flex items-center gap-1 rounded bg-emerald-500/15 border border-emerald-500/30 px-1.5 text-emerald-300 font-mono">
                  <Cpu className="h-3 w-3" />
                  {mpvState.hwdecCurrent === 'no' || mpvState.hwdecCurrent === 'sw'
                    ? '软解'
                    : `硬解:${mpvState.hwdecCurrent}`}
                </span>
              )}
              {mpvState.hdrTag && (
                <span className="rounded bg-purple-500/25 border border-purple-400/35 px-1.5 text-purple-200 font-semibold">
                  {mpvState.hdrTag}
                </span>
              )}
              {mpvState.buffering && (
                <span className="flex items-center gap-1 text-amber-300">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  缓冲中{mpvState.cachePercent ? ` ${mpvState.cachePercent}%` : '...'}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {mpvState.directUrl && (
            <button
              type="button"
              onClick={() => {
                navigator.clipboard
                  .writeText(mpvState.directUrl!)
                  .then(() => {
                    setCopiedLink(true);
                    window.setTimeout(() => setCopiedLink(false), 2000);
                  })
                  .catch(() => {});
              }}
              className="flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-xs text-zinc-200 hover:bg-white/20 cursor-pointer"
            >
              {copiedLink ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedLink ? '已复制直链' : '复制直链'}
            </button>
          )}
          <button
            type="button"
            onClick={async () => {
              const res = await window.vidhub.mpvPopOutExternal();
              onPoppedOut(res.message);
            }}
            className="flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-zinc-200 hover:bg-white/15 cursor-pointer"
            title="弹出为独立 mpv 窗口"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            弹出窗口
          </button>
        </div>
      </header>

      {/* Native mpv Child Window Viewport Host */}
      <div
        ref={viewportRef}
        className="relative flex-1 bg-black flex items-center justify-center overflow-hidden"
      >
        {(bootError || mpvState.error) ? (
          <div className="max-w-md rounded-2xl border border-rose-500/30 bg-zinc-900/95 p-6 text-center shadow-2xl">
            <AlertTriangle className="mx-auto mb-3 h-10 w-10 text-amber-400" />
            <h3 className="text-base font-semibold text-white">mpv 播放遇到异常</h3>
            <p className="mt-2 text-xs text-zinc-300 leading-relaxed">{bootError || mpvState.error}</p>
            <div className="mt-4 flex justify-center gap-2.5">
              <button
                type="button"
                onClick={() => onFallbackBuiltin(item)}
                className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500 cursor-pointer"
              >
                切换内置播放器
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl bg-white/10 px-4 py-2 text-xs text-zinc-200 hover:bg-white/20 cursor-pointer"
              >
                返回
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-2 text-xs text-zinc-500 pointer-events-none">
            <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
            <span>正在初始化 mpv 高解码渲染视口...</span>
          </div>
        )}
      </div>

      {/* Expandable Track Picker Drawer (resizes viewport automatically — zero z-order conflict!) */}
      {openDrawer !== 'none' && (
        <div className="shrink-0 border-t border-white/10 bg-[#101421] px-6 py-3">
          {openDrawer === 'audio' && (
            <div>
              <p className="mb-2 text-xs font-medium text-zinc-400">
                选择音轨（共 {audioTracks.length} 条，支持 MKV 内封 DTS / TrueHD / 杜比音轨）
              </p>
              <div className="flex flex-wrap gap-2">
                {audioTracks.length === 0 ? (
                  <span className="text-xs text-zinc-500">正在读取音轨信息...</span>
                ) : (
                  audioTracks.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        window.vidhub.mpvCommand({ type: 'set-audio-track', id: t.id });
                        setOpenDrawer('none');
                      }}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer ${
                        t.selected
                          ? 'bg-indigo-600 text-white'
                          : 'bg-white/10 text-zinc-200 hover:bg-white/20'
                      }`}
                    >
                      #{t.id} {t.title || t.lang || '默认音轨'}
                      {t.codec ? ` (${t.codec.toUpperCase()})` : ''}
                    </button>
                  ))
                )}
              </div>
            </div>
          )}

          {openDrawer === 'sub' && (
            <div>
              <p className="mb-2 text-xs font-medium text-zinc-400">
                选择字幕（支持内封 ASS/PGS/SRT 与云盘同目录外挂字幕）
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    window.vidhub.mpvCommand({ type: 'set-sub-track', id: 'no' });
                    setOpenDrawer('none');
                  }}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer ${
                    !activeSub
                      ? 'bg-indigo-600 text-white'
                      : 'bg-white/10 text-zinc-200 hover:bg-white/20'
                  }`}
                >
                  关闭字幕
                </button>
                {subTracks.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      window.vidhub.mpvCommand({ type: 'set-sub-track', id: t.id });
                      setOpenDrawer('none');
                    }}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer ${
                      t.selected
                        ? 'bg-indigo-600 text-white'
                        : 'bg-white/10 text-zinc-200 hover:bg-white/20'
                    }`}
                  >
                    #{t.id} {t.title || t.lang || '字幕轨'}
                    {t.codec ? ` · ${t.codec.toUpperCase()}` : ''}
                    {t.external ? ' [外挂]' : ''}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Bottom Cinema Control Bar (always below native HWND viewport) */}
      <footer className="shrink-0 border-t border-white/10 bg-[#0b0e17] px-6 py-3">
        <div className="mb-2.5 flex items-center gap-3">
          <span className="w-14 text-right font-mono text-xs text-zinc-300">
            {formatDuration(mpvState.timePos) || '0:00'}
          </span>
          <input
            type="range"
            min={0}
            max={mpvState.duration || 100}
            step={1}
            value={Math.min(mpvState.timePos, mpvState.duration || 100)}
            onChange={(e) => {
              const sec = Number(e.target.value);
              setMpvState((prev) => ({ ...prev, timePos: sec }));
              window.vidhub.mpvCommand({ type: 'seek', seconds: sec, relative: false });
            }}
            className="h-1.5 flex-1 cursor-pointer accent-indigo-500"
          />
          <span className="w-14 font-mono text-xs text-zinc-400">
            {formatDuration(mpvState.duration) || '--:--'}
          </span>
        </div>

        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => window.vidhub.mpvCommand({ type: 'toggle-pause' })}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-black hover:bg-zinc-200 cursor-pointer"
            >
              {mpvState.paused ? (
                <Play className="h-4 w-4 ml-0.5 fill-black" />
              ) : (
                <Pause className="h-4 w-4" />
              )}
            </button>
            <button
              type="button"
              onClick={() => window.vidhub.mpvCommand({ type: 'seek', seconds: -10, relative: true })}
              className="rounded-lg p-2 text-zinc-300 hover:bg-white/10 cursor-pointer"
              title="快退 10 秒"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => window.vidhub.mpvCommand({ type: 'seek', seconds: 10, relative: true })}
              className="rounded-lg p-2 text-zinc-300 hover:bg-white/10 cursor-pointer"
              title="快进 10 秒"
            >
              <RotateCw className="h-4 w-4" />
            </button>

            <div className="ml-2 flex items-center gap-2">
              <button
                type="button"
                onClick={() => window.vidhub.mpvCommand({ type: 'set-mute', value: !mpvState.muted })}
                className="rounded-lg p-2 text-zinc-300 hover:bg-white/10 cursor-pointer"
              >
                {mpvState.muted || mpvState.volume === 0 ? (
                  <VolumeX className="h-4 w-4" />
                ) : (
                  <Volume2 className="h-4 w-4" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={130}
                step={5}
                value={mpvState.muted ? 0 : mpvState.volume}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setMpvState((prev) => ({ ...prev, volume: v, muted: v === 0 }));
                  window.vidhub.mpvCommand({ type: 'set-volume', value: v });
                }}
                className="w-24 accent-indigo-500 cursor-pointer"
              />
              <span className="w-9 text-[11px] font-mono text-zinc-400">{mpvState.volume}%</span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={cycleSpeed}
              className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/20 cursor-pointer"
              title="切换倍速"
            >
              {mpvState.speed}x
            </button>

            <button
              type="button"
              onClick={() => setOpenDrawer((d) => (d === 'audio' ? 'none' : 'audio'))}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer ${
                openDrawer === 'audio'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-white/10 text-zinc-200 hover:bg-white/20'
              }`}
            >
              <AudioLines className="h-3.5 w-3.5" />
              音轨 ({audioTracks.length})
            </button>

            <button
              type="button"
              onClick={() => setOpenDrawer((d) => (d === 'sub' ? 'none' : 'sub'))}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer ${
                openDrawer === 'sub'
                  ? 'bg-indigo-600 text-white'
                  : activeSub
                    ? 'bg-indigo-500/25 text-indigo-200 border border-indigo-400/40'
                    : 'bg-white/10 text-zinc-200 hover:bg-white/20'
              }`}
            >
              <Subtitles className="h-3.5 w-3.5" />
              字幕 ({subTracks.length})
            </button>

            <button
              type="button"
              onClick={toggleFullscreen}
              className="rounded-lg p-2 text-zinc-300 hover:bg-white/10 cursor-pointer"
              title="全屏 (F)"
            >
              {isFullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};
