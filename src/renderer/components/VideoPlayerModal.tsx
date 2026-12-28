import React, { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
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
import type { PlaybackSession } from '../../shared/types';
import { formatDuration } from '../../shared/video-utils';

export interface VideoPlayerModalProps {
  session: PlaybackSession;
  onClose: () => void;
  onSwitchToMpv: () => void;
  onProgressUpdated: () => void;
}

const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3];

export const VideoPlayerModal: React.FC<VideoPlayerModalProps> = ({
  session,
  onClose,
  onSwitchToMpv,
  onProgressUpdated,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hideTimerRef = useRef<number | null>(null);

  const [playing, setPlaying] = useState(true);
  const [currentTime, setCurrentTime] = useState(session.resumePositionSec || 0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [activeSubId, setActiveSubId] = useState<string>(session.subtitles[0]?.id || 'off');
  const [showSubMenu, setShowSubMenu] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  // Initialize video / HLS source
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    setErrorMsg(null);
    let hls: Hls | null = null;
    const isHls = /\.m3u8(\?|$)/i.test(session.directUrl || session.streamUrl);

    if (isHls && Hls.isSupported()) {
      hls = new Hls();
      hls.loadSource(session.streamUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (session.resumePositionSec > 5) {
          video.currentTime = session.resumePositionSec;
        }
        video.play().catch(() => {});
      });
    } else {
      video.src = session.streamUrl;
      const onLoaded = () => {
        if (session.resumePositionSec > 5 && video.duration > session.resumePositionSec + 5) {
          video.currentTime = session.resumePositionSec;
        }
        video.play().catch(() => {});
      };
      video.addEventListener('loadedmetadata', onLoaded, { once: true });
    }

    return () => {
      if (video.currentTime > 2 && video.duration > 0) {
        window.vidhub
          .updateProgress(session.mediaId, video.currentTime, video.duration)
          .then(onProgressUpdated)
          .catch(() => {});
      }
      hls?.destroy();
    };
  }, [session, onProgressUpdated]);

  // Periodic progress persistence every 5 seconds
  useEffect(() => {
    const timer = window.setInterval(() => {
      const video = videoRef.current;
      if (video && !video.paused && video.duration > 0 && video.currentTime > 1) {
        window.vidhub
          .updateProgress(session.mediaId, video.currentTime, video.duration)
          .then(onProgressUpdated)
          .catch(() => {});
      }
    }, 5000);
    return () => window.clearInterval(timer);
  }, [session.mediaId, onProgressUpdated]);

  // Toggle text track visibility
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const tracks = video.textTracks;
    for (let i = 0; i < tracks.length; i += 1) {
      const sub = session.subtitles[i];
      tracks[i].mode = sub && sub.id === activeSubId ? 'showing' : 'hidden';
    }
  }, [activeSubId, session.subtitles]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const video = videoRef.current;
      if (!video) return;
      if (e.key === 'Escape') {
        if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
        } else {
          onClose();
        }
      } else if (e.key === ' ') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        video.currentTime = Math.min(video.duration || 0, video.currentTime + 10);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        video.currentTime = Math.max(0, video.currentTime - 10);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const nextVol = Math.min(1, video.volume + 0.1);
        video.volume = nextVol;
        setVolume(nextVol);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        const nextVol = Math.max(0, video.volume - 0.1);
        video.volume = nextVol;
        setVolume(nextVol);
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        video.muted = !video.muted;
        setMuted(video.muted);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const scheduleHideControls = () => {
    setShowControls(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused) {
        setShowControls(false);
        setShowSubMenu(false);
      }
    }, 3000);
  };

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().catch(() => {});
    } else {
      video.pause();
    }
  };

  const toggleFullscreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      document.exitFullscreen().then(() => setIsFullscreen(false)).catch(() => {});
    }
  };

  const cycleRate = () => {
    const video = videoRef.current;
    if (!video) return;
    const idx = PLAYBACK_RATES.indexOf(rate);
    const next = PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length];
    video.playbackRate = next;
    setRate(next);
  };

  return (
    <div
      ref={containerRef}
      onMouseMove={scheduleHideControls}
      className="fixed inset-0 z-50 flex flex-col bg-black select-none"
    >
      <video
        ref={videoRef}
        crossOrigin="anonymous"
        onClick={togglePlay}
        onDoubleClick={toggleFullscreen}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onDurationChange={(e) => setDuration(e.currentTarget.duration || 0)}
        onError={() =>
          setErrorMsg(
            '内置 Chromium 播放器无法直接解码该视频封装/音频编码（常见于 HEVC/MKV/DTS/杜比）。推荐使用 mpv 高阶内核播放。',
          )
        }
        className="h-full w-full object-contain bg-black"
      >
        {session.subtitles.map((sub, idx) => (
          <track
            key={sub.id}
            kind="subtitles"
            src={sub.url}
            label={sub.label}
            default={idx === 0}
          />
        ))}
      </video>

      {/* Top Bar */}
      <div
        className={`absolute left-0 right-0 top-0 flex items-center justify-between bg-gradient-to-b from-black/85 via-black/45 to-transparent px-6 py-4 transition-opacity duration-300 ${
          showControls || errorMsg ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        <div className="flex items-center gap-4 min-w-0">
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 backdrop-blur-md cursor-pointer"
            title="返回 (Esc)"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-white">{session.title}</h2>
            {session.subtitle && (
              <p className="truncate text-xs text-zinc-300">{session.subtitle}</p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {session.directUrl && (
            <button
              type="button"
              onClick={() => {
                navigator.clipboard
                  .writeText(session.directUrl!)
                  .then(() => {
                    setCopiedLink(true);
                    window.setTimeout(() => setCopiedLink(false), 2000);
                  })
                  .catch(() => {});
              }}
              className="flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-3 py-2 text-xs font-medium text-zinc-100 hover:bg-white/20 backdrop-blur-md cursor-pointer"
              title="复制最终 CDN 直链"
            >
              {copiedLink ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedLink ? '已复制直链' : '复制直链'}
            </button>
          )}
          <button
            type="button"
            onClick={onSwitchToMpv}
            className="flex items-center gap-2 rounded-lg border border-indigo-400/40 bg-indigo-500/20 px-3.5 py-2 text-xs font-medium text-indigo-200 hover:bg-indigo-500/35 backdrop-blur-md cursor-pointer"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            使用 mpv 直链播放
          </button>
        </div>
      </div>

      {/* Unsupported codec / error prompt */}
      {errorMsg && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/75 backdrop-blur-sm p-6">
          <div className="max-w-md rounded-2xl border border-white/15 bg-zinc-900/95 p-6 text-center shadow-2xl">
            <AlertTriangle className="mx-auto mb-3 h-10 w-10 text-amber-400" />
            <h3 className="text-lg font-semibold text-white">内置播放器不支持此视频编码</h3>
            <p className="mt-2 text-sm text-zinc-300 leading-relaxed">{errorMsg}</p>
            <div className="mt-5 flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={onSwitchToMpv}
                className="flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-500 cursor-pointer"
              >
                <ExternalLink className="h-4 w-4" />
                改用 mpv 播放（支持 4K/MKV/HDR）
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl bg-white/10 px-4 py-2.5 text-sm text-zinc-200 hover:bg-white/20 cursor-pointer"
              >
                返回
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bottom Controls */}
      <div
        className={`absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-6 pb-5 pt-10 transition-opacity duration-300 ${
          showControls ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        {/* Seek bar */}
        <div className="mb-3 flex items-center gap-3">
          <span className="w-14 text-right font-mono text-xs text-zinc-300">
            {formatDuration(currentTime) || '0:00'}
          </span>
          <input
            type="range"
            min={0}
            max={duration || 100}
            step={0.5}
            value={Math.min(currentTime, duration || 100)}
            onChange={(e) => {
              const t = Number(e.target.value);
              if (videoRef.current) videoRef.current.currentTime = t;
              setCurrentTime(t);
            }}
            className="h-1.5 flex-1 cursor-pointer accent-indigo-500"
          />
          <span className="w-14 font-mono text-xs text-zinc-400">
            {formatDuration(duration) || '--:--'}
          </span>
        </div>

        {/* Buttons row */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={togglePlay}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-black hover:bg-zinc-200 cursor-pointer"
            >
              {playing ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5 ml-0.5 fill-black" />}
            </button>
            <button
              type="button"
              onClick={() => {
                if (videoRef.current) videoRef.current.currentTime = Math.max(0, videoRef.current.currentTime - 10);
              }}
              className="rounded-lg p-2 text-zinc-200 hover:bg-white/10 cursor-pointer"
              title="快退 10 秒"
            >
              <RotateCcw className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => {
                if (videoRef.current) videoRef.current.currentTime = Math.min(duration, videoRef.current.currentTime + 10);
              }}
              className="rounded-lg p-2 text-zinc-200 hover:bg-white/10 cursor-pointer"
              title="快进 10 秒"
            >
              <RotateCw className="h-5 w-5" />
            </button>

            {/* Volume */}
            <div className="flex items-center gap-2 ml-2">
              <button
                type="button"
                onClick={() => {
                  if (!videoRef.current) return;
                  videoRef.current.muted = !videoRef.current.muted;
                  setMuted(videoRef.current.muted);
                }}
                className="rounded-lg p-2 text-zinc-200 hover:bg-white/10 cursor-pointer"
              >
                {muted || volume === 0 ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (videoRef.current) {
                    videoRef.current.volume = v;
                    videoRef.current.muted = v === 0;
                  }
                  setVolume(v);
                  setMuted(v === 0);
                }}
                className="w-24 accent-indigo-500 cursor-pointer"
              />
            </div>
          </div>

          <div className="flex items-center gap-2 relative">
            <button
              type="button"
              onClick={cycleRate}
              className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/20 cursor-pointer"
              title="切换倍速"
            >
              {rate}x
            </button>

            {session.subtitles.length > 0 && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowSubMenu((v) => !v)}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer ${
                    activeSubId !== 'off'
                      ? 'bg-indigo-500/30 text-indigo-200 border border-indigo-400/40'
                      : 'bg-white/10 text-zinc-200 hover:bg-white/20'
                  }`}
                >
                  <Subtitles className="h-4 w-4" />
                  字幕
                </button>
                {showSubMenu && (
                  <div className="absolute bottom-11 right-0 w-60 rounded-xl border border-white/15 bg-zinc-900/95 p-1.5 shadow-2xl backdrop-blur-xl">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveSubId('off');
                        setShowSubMenu(false);
                      }}
                      className={`w-full rounded-lg px-3 py-2 text-left text-xs cursor-pointer ${
                        activeSubId === 'off' ? 'bg-indigo-600 text-white' : 'text-zinc-300 hover:bg-white/10'
                      }`}
                    >
                      关闭字幕
                    </button>
                    {session.subtitles.map((sub) => (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => {
                          setActiveSubId(sub.id);
                          setShowSubMenu(false);
                        }}
                        className={`mt-0.5 w-full truncate rounded-lg px-3 py-2 text-left text-xs cursor-pointer ${
                          activeSubId === sub.id ? 'bg-indigo-600 text-white' : 'text-zinc-300 hover:bg-white/10'
                        }`}
                      >
                        {sub.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={toggleFullscreen}
              className="rounded-lg p-2 text-zinc-200 hover:bg-white/10 cursor-pointer"
              title="全屏 (F)"
            >
              {isFullscreen ? <Minimize className="h-5 w-5" /> : <Maximize className="h-5 w-5" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
