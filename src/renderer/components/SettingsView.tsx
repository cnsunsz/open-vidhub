import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  FolderSearch,
  Save,
  Trash2,
  Tv2,
} from 'lucide-react';
import type { AppSettings, PosterProviderName } from '../../shared/types';

const PROVIDER_LABELS: Record<PosterProviderName, { name: string; desc: string }> = {
  emby: { name: 'Emby 原生海报', desc: '直接拉取 Emby/Jellyfin 服务器已有海报与剧集元数据' },
  nfo: { name: '同目录 NFO / 本地海报', desc: '自动解析 .nfo 与 poster.jpg / fanart.jpg（兼容 TMM/Kodi）' },
  tmdb: { name: 'TMDB（支持国内反代镜像）', desc: '电影与剧集权威中文元数据，可配置国内镜像地址' },
  bangumi: { name: 'Bangumi 番组计划（国内直连）', desc: '无需代理，精准匹配动漫、日剧、华语/亚洲剧集' },
  douban: { name: '豆瓣（国内直连）', desc: '无需代理，补充国产剧、华语电影封面与年份' },
  cloud: { name: '云盘自带缩略图 / 封面', desc: '零配置兜底，直接展示光鸭等云盘自带的视频封面' },
};

export const SettingsView: React.FC = () => {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [mpvStatus, setMpvStatus] = useState<{ found: boolean; path?: string; version?: string } | null>(null);
  const [savedHint, setSavedHint] = useState<string | null>(null);

  useEffect(() => {
    window.vidhub.getSettings().then(setSettings);
    window.vidhub.detectMpv().then(setMpvStatus);
  }, []);

  if (!settings) return null;

  const updateField = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    setSettings((prev) => (prev ? { ...prev, [key]: value } : prev));
  };

  const movePriority = (idx: number, dir: -1 | 1) => {
    const next = [...settings.posterPriority];
    const target = idx + dir;
    if (target < 0 || target >= next.length) return;
    [next[idx], next[target]] = [next[target], next[idx]];
    updateField('posterPriority', next);
  };

  const handleSave = async () => {
    const saved = await window.vidhub.saveSettings(settings);
    setSettings(saved);
    const mpv = await window.vidhub.detectMpv();
    setMpvStatus(mpv);
    setSavedHint('设置已保存');
    window.setTimeout(() => setSavedHint(null), 2500);
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6 pb-16">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-white">偏好设置</h1>
          <p className="mt-1 text-xs text-zinc-400">配置国内海报源优先级、TMDB 镜像反代以及 mpv 高阶解码内核</p>
        </div>
        <button
          type="button"
          onClick={handleSave}
          className="flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500 shadow-lg shadow-indigo-600/25 cursor-pointer"
        >
          <Save className="h-4 w-4" />
          保存设置
        </button>
      </div>

      {savedHint && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
          <CheckCircle2 className="h-4 w-4" />
          {savedHint}
        </div>
      )}

      {/* Poster Priority */}
      <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-white">海报与元数据源优先级（参考 VidHub 策略）</h2>
          <p className="text-xs text-zinc-400 mt-0.5">刮削时将按以下顺序依次尝试，匹配到海报后即停止</p>
        </div>

        <div className="space-y-2">
          {settings.posterPriority.map((p, idx) => (
            <div
              key={p}
              className="flex items-center justify-between rounded-xl border border-white/10 bg-black/30 px-4 py-2.5"
            >
              <div>
                <p className="text-sm font-medium text-zinc-100">
                  <span className="mr-2 font-mono text-xs text-indigo-400">#{idx + 1}</span>
                  {PROVIDER_LABELS[p].name}
                </p>
                <p className="text-xs text-zinc-400">{PROVIDER_LABELS[p].desc}</p>
              </div>
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => movePriority(idx, -1)}
                  disabled={idx === 0}
                  className="rounded-lg p-1.5 text-zinc-300 hover:bg-white/10 disabled:opacity-30 cursor-pointer"
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => movePriority(idx, 1)}
                  disabled={idx === settings.posterPriority.length - 1}
                  className="rounded-lg p-1.5 text-zinc-300 hover:bg-white/10 disabled:opacity-30 cursor-pointer"
                >
                  <ArrowDown className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-3 pt-2">
          <label className="flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.enableBangumi}
              onChange={(e) => updateField('enableBangumi', e.target.checked)}
              className="accent-indigo-500"
            />
            启用 Bangumi（国内直连）
          </label>
          <label className="flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.enableDouban}
              onChange={(e) => updateField('enableDouban', e.target.checked)}
              className="accent-indigo-500"
            />
            启用豆瓣搜索（国内直连 + 反防盗链代理）
          </label>
          <label className="flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.enableNfo}
              onChange={(e) => updateField('enableNfo', e.target.checked)}
              className="accent-indigo-500"
            />
            优先读取同目录 NFO / poster.jpg
          </label>
          <label className="flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.enableCloudThumbnails}
              onChange={(e) => updateField('enableCloudThumbnails', e.target.checked)}
              className="accent-indigo-500"
            />
            允许使用云盘自带缩略图兜底
          </label>
          <label className="flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer col-span-2">
            <input
              type="checkbox"
              checked={settings.autoScrapeOnScan}
              onChange={(e) => updateField('autoScrapeOnScan', e.target.checked)}
              className="accent-indigo-500"
            />
            扫描媒体源后自动刮削新增影片海报
          </label>
        </div>
      </section>

      {/* TMDB China Mirror Configuration */}
      <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-white">TMDB 国内镜像 / 反代设置</h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            开源版不内置公共 API Key。填入你的免费 TMDB API Key，并可替换为自建 Cloudflare Workers 国内反代域名。
          </p>
        </div>

        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs text-zinc-400">TMDB API Key (v3)</label>
            <input
              type="password"
              value={settings.tmdbApiKey}
              onChange={(e) => updateField('tmdbApiKey', e.target.value)}
              placeholder="留空则自动使用 Bangumi / 豆瓣 / NFO / 云盘封面"
              className="w-full rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs text-zinc-400">TMDB API Base URL（支持反代）</label>
              <input
                value={settings.tmdbApiBaseUrl}
                onChange={(e) => updateField('tmdbApiBaseUrl', e.target.value)}
                placeholder="https://api.themoviedb.org/3"
                className="w-full rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-zinc-400">TMDB Image Base URL（图片反代）</label>
              <input
                value={settings.tmdbImageBaseUrl}
                onChange={(e) => updateField('tmdbImageBaseUrl', e.target.value)}
                placeholder="https://image.tmdb.org/t/p"
                className="w-full rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Player Engine & mpv */}
      <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Tv2 className="h-5 w-5 text-indigo-400" />
          <h2 className="text-base font-semibold text-white">播放内核与 mpv 配置</h2>
        </div>

        <div className="flex gap-3">
          <button
            type="button"
            onClick={() => updateField('preferredPlayer', 'builtin')}
            className={`flex-1 rounded-xl border p-3.5 text-left cursor-pointer ${
              settings.preferredPlayer === 'builtin'
                ? 'border-indigo-500 bg-indigo-500/15'
                : 'border-white/10 bg-black/25'
            }`}
          >
            <p className="text-sm font-medium text-white">内置播放器（默认）</p>
            <p className="mt-1 text-xs text-zinc-400">开箱即用，支持 MP4/WebM/HLS 及外挂字幕</p>
          </button>
          <button
            type="button"
            onClick={() => updateField('preferredPlayer', 'mpv')}
            className={`flex-1 rounded-xl border p-3.5 text-left cursor-pointer ${
              settings.preferredPlayer === 'mpv'
                ? 'border-indigo-500 bg-indigo-500/15'
                : 'border-white/10 bg-black/25'
            }`}
          >
            <p className="text-sm font-medium text-white">mpv 高阶内核（推荐 4K/MKV/杜比）</p>
            <p className="mt-1 text-xs text-zinc-400">全格式硬件解码、ASS 特效字幕、IPC 进度实时同步</p>
          </button>
        </div>

        <div>
          <label className="mb-1 block text-xs text-zinc-400">mpv 可执行文件路径（留空则自动探测系统 PATH）</label>
          <div className="flex gap-2">
            <input
              value={settings.mpvPath}
              onChange={(e) => updateField('mpvPath', e.target.value)}
              placeholder="例如 C:\Program Files\mpv\mpv.exe"
              className="flex-1 rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={async () => {
                const picked = await window.vidhub.pickExecutableFile();
                if (picked) updateField('mpvPath', picked);
              }}
              className="flex items-center gap-1.5 rounded-xl bg-white/10 px-4 py-2 text-xs text-white hover:bg-white/20 cursor-pointer"
            >
              <FolderSearch className="h-4 w-4" />
              浏览
            </button>
          </div>
          {mpvStatus && (
            <p className={`mt-2 text-xs ${mpvStatus.found ? 'text-emerald-400' : 'text-amber-300'}`}>
              {mpvStatus.found
                ? `已检测到 mpv：${mpvStatus.path} (${mpvStatus.version})`
                : '当前系统未检测到 mpv。可通过 winget install mpv 或 scoop install mpv 安装，随后点保存即可启用。'}
            </p>
          )}
        </div>
      </section>

      {/* Cache */}
      <section className="flex items-center justify-between rounded-2xl border border-white/10 bg-white/[0.03] p-5">
        <div>
          <h2 className="text-sm font-semibold text-white">本地海报缓存</h2>
          <p className="text-xs text-zinc-400 mt-0.5">清除代理缓存的海报与剧照图片</p>
        </div>
        <button
          type="button"
          onClick={async () => {
            await window.vidhub.clearPosterCache();
            setSavedHint('已清除本地海报缓存');
            window.setTimeout(() => setSavedHint(null), 2500);
          }}
          className="flex items-center gap-1.5 rounded-xl bg-rose-500/15 border border-rose-500/30 px-4 py-2 text-xs font-medium text-rose-200 hover:bg-rose-500/25 cursor-pointer"
        >
          <Trash2 className="h-3.5 w-3.5" />
          清除缓存
        </button>
      </section>
    </div>
  );
};
