import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Cloud,
  CloudCog,
  Film,
  FolderOpen,
  HardDrive,
  Home,
  Library,
  Link2,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Search,
  Server,
  Settings,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  AppSettings,
  MediaItem,
  MediaSource,
  PlaybackSession,
  ScanProgressEvent,
  SourceType,
  WatchProgress,
} from '../shared/types';
import { AddSourceModal } from './components/AddSourceModal';
import { EmbeddedMpvModal } from './components/EmbeddedMpvModal';
import { MediaDetailModal } from './components/MediaDetailModal';
import { PosterCard } from './components/PosterCard';
import { SettingsView } from './components/SettingsView';
import { SourceBrowserModal } from './components/SourceBrowserModal';
import { SyncView } from './components/SyncView';
import { VideoPlayerModal } from './components/VideoPlayerModal';

type NavTab = 'home' | 'library' | 'sources' | 'sync' | 'settings';

interface MediaGroup {
  key: string;
  primary: MediaItem;
  episodes: MediaItem[];
}

function groupMediaItems(items: MediaItem[]): MediaGroup[] {
  const map = new Map<string, MediaItem[]>();
  for (const item of items) {
    const isTv = item.metadata.mediaType === 'tv';
    const key = isTv
      ? `tv::${item.sourceId}::${(item.metadata.seriesId || item.metadata.seriesTitle || item.metadata.title).toLowerCase()}`
      : `movie::${item.id}`;
    const bucket = map.get(key) ?? [];
    bucket.push(item);
    map.set(key, bucket);
  }

  return [...map.entries()].map(([key, episodes]) => {
    const sorted = [...episodes].sort((a, b) => {
      const sa = a.metadata.season ?? 1;
      const sb = b.metadata.season ?? 1;
      if (sa !== sb) return sa - sb;
      return (a.metadata.episode ?? 0) - (b.metadata.episode ?? 0);
    });
    const bestPoster = sorted.find((e) => e.metadata.posterUrl) || sorted[0];
    return { key, primary: bestPoster, episodes: sorted };
  });
}

const SOURCE_ICON: Record<SourceType, React.FC<{ className?: string }>> = {
  guangya: Cloud,
  pan123: Link2,
  webdav: HardDrive,
  emby: Server,
  local: FolderOpen,
};

const SOURCE_LABEL: Record<SourceType, string> = {
  guangya: '光鸭云盘',
  pan123: '123云盘 OpenAPI',
  webdav: '123 / WebDAV',
  emby: 'Emby / Jellyfin',
  local: '本地目录',
};

export const App: React.FC = () => {
  const [nav, setNav] = useState<NavTab>('home');
  const [sources, setSources] = useState<MediaSource[]>([]);
  const [items, setItems] = useState<MediaItem[]>([]);
  const [progressMap, setProgressMap] = useState<Record<string, WatchProgress>>({});
  const [settings, setSettings] = useState<AppSettings | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [filterSource, setFilterSource] = useState<string>('all');
  const [filterType, setFilterType] = useState<'all' | 'movie' | 'tv'>('all');

  const [showAddSource, setShowAddSource] = useState(false);
  const [browsingSource, setBrowsingSource] = useState<MediaSource | null>(null);
  const [selectedGroupKey, setSelectedGroupKey] = useState<string | null>(null);
  const [activePlayback, setActivePlayback] = useState<PlaybackSession | null>(null);
  const [activeEmbeddedItem, setActiveEmbeddedItem] = useState<MediaItem | null>(null);
  const [mpvAvailable, setMpvAvailable] = useState<boolean>(false);
  const [scanStatus, setScanStatus] = useState<ScanProgressEvent | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 3500);
  }, []);

  const refreshAll = useCallback(async () => {
    const [srcList, lib, cfg, mpvInfo] = await Promise.all([
      window.vidhub.listSources(),
      window.vidhub.getLibrary(),
      window.vidhub.getSettings(),
      window.vidhub.detectMpv(),
    ]);
    setSources(srcList);
    setItems(lib.items);
    setProgressMap(lib.progress);
    setSettings(cfg);
    setMpvAvailable(mpvInfo.found);
  }, []);

  useEffect(() => {
    refreshAll();
    const unsub = window.vidhub.onScanProgress((ev) => {
      setScanStatus(ev);
      if (ev.phase === 'done' || ev.phase === 'error') {
        refreshAll();
        if (ev.phase === 'error' && ev.error) {
          showToast(`扫描出错：${ev.error}`);
        }
        window.setTimeout(() => setScanStatus(null), 2500);
      }
    });
    return unsub;
  }, [refreshAll, showToast]);

  const groups = useMemo(() => groupMediaItems(items), [items]);

  const filteredGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return groups.filter((g) => {
      if (filterSource !== 'all' && g.primary.sourceId !== filterSource) return false;
      if (filterType !== 'all' && g.primary.metadata.mediaType !== filterType) return false;
      if (q) {
        const hay = `${g.primary.metadata.title} ${g.primary.metadata.originalTitle || ''} ${g.primary.fileName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [groups, filterSource, filterType, searchQuery]);

  const continueWatching = useMemo(() => {
    return items
      .filter((i) => {
        const p = progressMap[i.id];
        return p && !p.completed && p.positionSec > 5;
      })
      .sort((a, b) => (progressMap[b.id]?.updatedAt ?? 0) - (progressMap[a.id]?.updatedAt ?? 0))
      .slice(0, 10);
  }, [items, progressMap]);

  const featuredGroup = useMemo(() => {
    return groups.find((g) => g.primary.metadata.backdropUrl || g.primary.metadata.posterUrl) || groups[0] || null;
  }, [groups]);

  const selectedGroup = useMemo(
    () => groups.find((g) => g.key === selectedGroupKey) || null,
    [groups, selectedGroupKey],
  );

  const playBuiltin = useCallback(
    async (item: MediaItem) => {
      try {
        const session = await window.vidhub.preparePlayback(item.id);
        setActivePlayback(session);
      } catch (err) {
        showToast(`无法播放：${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [showToast],
  );

  const playMpv = useCallback(
    async (item: MediaItem) => {
      if (settings?.mpvDisplayMode === 'external') {
        try {
          const res = await window.vidhub.launchMpv(item.id);
          showToast(res.message);
        } catch (err) {
          showToast(`启动 mpv 失败：${err instanceof Error ? err.message : String(err)}`);
        }
        return;
      }
      setActiveEmbeddedItem(item);
    },
    [settings, showToast],
  );

  const playPreferred = useCallback(
    (item: MediaItem) => {
      const mode = settings?.preferredPlayer || 'auto';
      if (mode === 'mpv' || (mode === 'auto' && mpvAvailable)) {
        playMpv(item);
      } else {
        playBuiltin(item);
      }
    },
    [settings, mpvAvailable, playMpv, playBuiltin],
  );

  const handleScanSource = async (sourceId: string, folderIdOrPath?: string) => {
    try {
      const res = await window.vidhub.scanSource(sourceId, folderIdOrPath);
      showToast(`扫描完成：发现 ${res.total} 个视频（新增 ${res.added}）`);
      await refreshAll();
    } catch (err) {
      showToast(`扫描失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleScrapeMissing = async () => {
    const res = await window.vidhub.scrapeAllMissing();
    showToast(`海报刮削完成：成功 ${res.scraped} 项`);
    await refreshAll();
  };

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#090b10] text-zinc-100">
      {/* Left Sidebar */}
      <aside className="flex w-60 shrink-0 flex-col border-r border-white/10 bg-[#0d1018]/95 backdrop-blur-xl">
        <div className="flex items-center gap-3 px-5 py-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-purple-600 shadow-lg shadow-indigo-500/30">
            <Film className="h-5 w-5 text-white" />
          </div>
          <div>
            <p className="text-sm font-bold tracking-tight text-white">Open VidHub</p>
            <p className="text-[11px] text-zinc-400">多云盘海报墙播放器</p>
          </div>
        </div>

        <nav className="flex-1 space-y-1 px-3 py-2">
          {[
            { id: 'home' as const, label: '海报墙主页', icon: Home },
            { id: 'library' as const, label: '全部媒体库', icon: Library },
            { id: 'sources' as const, label: '云盘与文件源', icon: Cloud },
            { id: 'sync' as const, label: '多端账户同步', icon: CloudCog },
            { id: 'settings' as const, label: '偏好设置', icon: Settings },
          ].map((entry) => {
            const Icon = entry.icon;
            const active = nav === entry.id;
            return (
              <button
                key={entry.id}
                type="button"
                onClick={() => setNav(entry.id)}
                className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-all cursor-pointer ${
                  active
                    ? 'bg-indigo-600/20 text-indigo-300 border border-indigo-500/30'
                    : 'text-zinc-400 hover:bg-white/5 hover:text-zinc-100 border border-transparent'
                }`}
              >
                <Icon className="h-4 w-4" />
                {entry.label}
              </button>
            );
          })}

          {/* Mounted sources quick list */}
          <div className="pt-5 px-2">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                已挂载源 ({sources.length})
              </span>
              <button
                type="button"
                onClick={() => setShowAddSource(true)}
                className="rounded-md p-1 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
                title="添加媒体源"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="space-y-1">
              {sources.map((src) => {
                const Icon = SOURCE_ICON[src.type];
                return (
                  <button
                    key={src.id}
                    type="button"
                    onClick={() => {
                      setFilterSource(src.id);
                      setNav('library');
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs text-zinc-300 hover:bg-white/5 cursor-pointer"
                  >
                    <span className="flex items-center gap-2 truncate">
                      <Icon className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
                      <span className="truncate">{src.name}</span>
                    </span>
                    <span className="text-[10px] text-zinc-500">{src.itemCount ?? 0}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </nav>

        {/* Live scan/scrape progress */}
        {scanStatus && (
          <div className="mx-3 mb-3 rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-3 text-xs">
            <div className="flex items-center gap-2 text-indigo-200 font-medium">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {scanStatus.phase === 'scraping'
                ? `正在刮削海报 (${scanStatus.processed}/${scanStatus.total})`
                : `正在扫描媒体 (${scanStatus.processed})`}
            </div>
            {scanStatus.currentItem && (
              <p className="mt-1 truncate text-[11px] text-indigo-300/75">{scanStatus.currentItem}</p>
            )}
          </div>
        )}

        <div className="border-t border-white/10 p-3">
          <button
            type="button"
            onClick={() => setShowAddSource(true)}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 py-2.5 text-xs font-semibold text-white hover:bg-indigo-500 shadow-lg shadow-indigo-600/20 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            添加云盘 / Emby
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="relative flex flex-1 flex-col overflow-hidden">
        {/* Top Search & Action Bar */}
        {nav !== 'settings' && nav !== 'sync' && (
          <header className="flex h-16 shrink-0 items-center justify-between border-b border-white/5 bg-[#090b10]/80 px-7 backdrop-blur-md">
            <div className="relative w-80">
              <Search className="absolute left-3.5 top-2.5 h-4 w-4 text-zinc-500" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索影片、剧集、文件名..."
                className="w-full rounded-full border border-white/10 bg-white/[0.04] pl-10 pr-4 py-2 text-sm text-white placeholder:text-zinc-500 focus:border-indigo-500 focus:bg-white/[0.07] focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={handleScrapeMissing}
                className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-white/10 cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                补全海报墙
              </button>
              <button
                type="button"
                onClick={refreshAll}
                className="rounded-xl border border-white/10 bg-white/[0.04] p-2 text-zinc-300 hover:bg-white/10 cursor-pointer"
                title="刷新列表"
              >
                <RefreshCw className="h-4 w-4" />
              </button>
            </div>
          </header>
        )}

        {/* Scrollable Content Area */}
        <div className="flex-1 overflow-y-auto px-7 py-6">
          {/* HOME VIEW */}
          {nav === 'home' && (
            <div className="space-y-8 pb-10">
              {groups.length === 0 ? (
                <div className="flex min-h-[68vh] flex-col items-center justify-center rounded-3xl border border-dashed border-white/15 bg-gradient-to-b from-white/[0.03] to-transparent p-10 text-center">
                  <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-indigo-500/15 border border-indigo-500/30">
                    <Film className="h-8 w-8 text-indigo-400" />
                  </div>
                  <h2 className="text-2xl font-bold text-white">欢迎使用 Open VidHub</h2>
                  <p className="mt-2 max-w-md text-sm text-zinc-400 leading-relaxed">
                    挂载你的 <strong>光鸭云盘</strong>、<strong>123云盘 WebDAV</strong>、<strong>Emby / Jellyfin</strong> 或本地文件夹，自动生成高清海报墙并支持 4K HDR / mpv 原画播放。
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowAddSource(true)}
                    className="mt-6 flex items-center gap-2 rounded-xl bg-indigo-600 px-6 py-3 text-sm font-semibold text-white hover:bg-indigo-500 shadow-xl shadow-indigo-600/30 cursor-pointer"
                  >
                    <Plus className="h-4 w-4" />
                    挂载第一个媒体源
                  </button>
                </div>
              ) : (
                <>
                  {/* Hero Showcase Banner */}
                  {featuredGroup && !searchQuery && (
                    <section className="relative h-72 w-full overflow-hidden rounded-3xl border border-white/10 bg-zinc-900 shadow-2xl">
                      {(featuredGroup.primary.metadata.backdropUrl || featuredGroup.primary.metadata.posterUrl) && (
                        <img
                          src={featuredGroup.primary.metadata.backdropUrl || featuredGroup.primary.metadata.posterUrl}
                          alt={featuredGroup.primary.metadata.title}
                          className="h-full w-full object-cover opacity-60"
                        />
                      )}
                      <div className="absolute inset-0 bg-gradient-to-r from-[#090b10] via-[#090b10]/70 to-transparent" />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#090b10] via-transparent to-transparent" />

                      <div className="absolute bottom-7 left-8 max-w-xl">
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/25 border border-indigo-400/30 px-3 py-1 text-[11px] font-medium text-indigo-200 mb-3">
                          精选推荐 · {SOURCE_LABEL[featuredGroup.primary.sourceType]}
                        </span>
                        <h1 className="text-3xl font-bold text-white tracking-tight">
                          {featuredGroup.primary.metadata.title}
                        </h1>
                        <p className="mt-2 line-clamp-2 text-sm text-zinc-300">
                          {featuredGroup.primary.metadata.overview || featuredGroup.primary.fileName}
                        </p>
                        <div className="mt-5 flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => playPreferred(featuredGroup.episodes[0])}
                            className="flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-sm font-semibold text-black hover:bg-zinc-200 cursor-pointer"
                          >
                            <Play className="h-4 w-4 fill-black" />
                            立即播放
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedGroupKey(featuredGroup.key)}
                            className="rounded-xl bg-white/10 px-5 py-2.5 text-sm font-medium text-white hover:bg-white/20 backdrop-blur-md cursor-pointer"
                          >
                            查看详情
                          </button>
                        </div>
                      </div>
                    </section>
                  )}

                  {/* Continue Watching */}
                  {continueWatching.length > 0 && !searchQuery && (
                    <section>
                      <h2 className="mb-4 text-lg font-semibold text-white">继续观看</h2>
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-5">
                        {continueWatching.map((item) => (
                          <PosterCard
                            key={item.id}
                            item={item}
                            progress={progressMap[item.id]}
                            onClick={() => playPreferred(item)}
                            onQuickPlay={() => playPreferred(item)}
                          />
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Poster Wall */}
                  <section>
                    <div className="mb-4 flex items-center justify-between">
                      <h2 className="text-lg font-semibold text-white">
                        {searchQuery ? `搜索结果 (${filteredGroups.length})` : `海报墙 (${filteredGroups.length})`}
                      </h2>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-5">
                      {filteredGroups.map((group) => (
                        <PosterCard
                          key={group.key}
                          item={group.primary}
                          episodeCount={group.episodes.length}
                          progress={progressMap[group.episodes[0].id]}
                          onClick={() => setSelectedGroupKey(group.key)}
                          onQuickPlay={() => playPreferred(group.episodes[0])}
                        />
                      ))}
                    </div>
                  </section>
                </>
              )}
            </div>
          )}

          {/* LIBRARY VIEW */}
          {nav === 'library' && (
            <div className="space-y-6 pb-10">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setFilterSource('all')}
                    className={`rounded-xl px-3.5 py-1.5 text-xs font-medium cursor-pointer ${
                      filterSource === 'all'
                        ? 'bg-indigo-600 text-white'
                        : 'bg-white/5 text-zinc-400 hover:bg-white/10'
                    }`}
                  >
                    全部来源
                  </button>
                  {sources.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setFilterSource(s.id)}
                      className={`rounded-xl px-3.5 py-1.5 text-xs font-medium cursor-pointer ${
                        filterSource === s.id
                          ? 'bg-indigo-600 text-white'
                          : 'bg-white/5 text-zinc-400 hover:bg-white/10'
                      }`}
                    >
                      {s.name}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5 rounded-xl bg-white/5 p-1">
                  {[
                    { id: 'all' as const, label: '全部' },
                    { id: 'movie' as const, label: '电影' },
                    { id: 'tv' as const, label: '剧集' },
                  ].map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setFilterType(t.id)}
                      className={`rounded-lg px-3 py-1 text-xs font-medium cursor-pointer ${
                        filterType === t.id ? 'bg-white/15 text-white' : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredGroups.length === 0 ? (
                <div className="py-24 text-center text-sm text-zinc-500">
                  当前筛选条件下没有媒体内容
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-5">
                  {filteredGroups.map((group) => (
                    <PosterCard
                      key={group.key}
                      item={group.primary}
                      episodeCount={group.episodes.length}
                      progress={progressMap[group.episodes[0].id]}
                      onClick={() => setSelectedGroupKey(group.key)}
                      onQuickPlay={() => playPreferred(group.episodes[0])}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {/* SOURCES VIEW */}
          {nav === 'sources' && (
            <div className="mx-auto max-w-4xl space-y-5 pb-10">
              <div className="flex items-center justify-between">
                <div>
                  <h1 className="text-2xl font-bold text-white">云盘与媒体源管理</h1>
                  <p className="mt-1 text-xs text-zinc-400">
                    支持光鸭云盘、123云盘 WebDAV、Emby / Jellyfin、本地文件夹
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddSource(true)}
                  className="flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500 cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  新增媒体源
                </button>
              </div>

              {sources.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-white/15 p-12 text-center text-sm text-zinc-400">
                  尚未添加任何云盘或媒体服务器，点击右上角「新增媒体源」开始。
                </div>
              ) : (
                <div className="space-y-3">
                  {sources.map((src) => {
                    const Icon = SOURCE_ICON[src.type];
                    return (
                      <div
                        key={src.id}
                        className="flex items-center justify-between gap-4 rounded-2xl border border-white/10 bg-white/[0.03] p-5"
                      >
                        <div className="flex items-center gap-4 min-w-0">
                          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-indigo-500/15 border border-indigo-500/25">
                            <Icon className="h-6 w-6 text-indigo-400" />
                          </div>
                          <div className="min-w-0">
                            <h3 className="truncate text-base font-semibold text-white">{src.name}</h3>
                            <p className="mt-0.5 text-xs text-zinc-400">
                              {SOURCE_LABEL[src.type]} · 已收录 {src.itemCount ?? 0} 个视频
                              {src.lastSyncedAt
                                ? ` · 上次扫描 ${new Date(src.lastSyncedAt).toLocaleString()}`
                                : ' · 尚未扫描'}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => setBrowsingSource(src)}
                            className="rounded-xl bg-white/10 px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-white/15 cursor-pointer"
                          >
                            浏览目录
                          </button>
                          <button
                            type="button"
                            onClick={() => handleScanSource(src.id)}
                            className="flex items-center gap-1.5 rounded-xl bg-indigo-600/90 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-500 cursor-pointer"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            扫描入库
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await window.vidhub.deleteSource(src.id);
                              showToast(`已移除 ${src.name}`);
                              await refreshAll();
                            }}
                            className="rounded-xl bg-rose-500/15 p-2 text-rose-300 hover:bg-rose-500/25 cursor-pointer"
                            title="删除该源"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* SYNC VIEW */}
          {nav === 'sync' && <SyncView sources={sources} onDataSynced={refreshAll} />}

          {/* SETTINGS VIEW */}
          {nav === 'settings' && <SettingsView />}
        </div>

        {/* Toast Notification */}
        {toast && (
          <div className="fixed bottom-6 right-6 z-50 rounded-xl border border-indigo-400/30 bg-[#151a2a]/95 px-4 py-3 text-sm text-zinc-100 shadow-2xl backdrop-blur-xl">
            {toast}
          </div>
        )}
      </main>

      {/* Modals */}
      {showAddSource && (
        <AddSourceModal
          onClose={() => setShowAddSource(false)}
          onAdded={async (sourceId) => {
            setShowAddSource(false);
            await refreshAll();
            showToast('挂载成功，正在自动扫描影片...');
            handleScanSource(sourceId);
          }}
        />
      )}

      {browsingSource && (
        <SourceBrowserModal
          source={browsingSource}
          onClose={() => setBrowsingSource(null)}
          onScanFolder={(srcId, folderId) => handleScanSource(srcId, folderId)}
          onDefaultFolderChanged={() => {
            showToast('已更新默认挂载目录，将自动同步配置到云端');
            refreshAll();
          }}
        />
      )}

      {selectedGroup && (
        <MediaDetailModal
          primaryItem={selectedGroup.primary}
          episodes={selectedGroup.episodes}
          progressMap={progressMap}
          onClose={() => setSelectedGroupKey(null)}
          onPlayBuiltin={(item) => {
            setSelectedGroupKey(null);
            playPreferred(item);
          }}
          onPlayMpv={(item) => {
            setSelectedGroupKey(null);
            playMpv(item);
          }}
          onItemUpdated={() => {
            refreshAll();
          }}
        />
      )}

      {activeEmbeddedItem && (
        <EmbeddedMpvModal
          item={activeEmbeddedItem}
          onClose={() => {
            setActiveEmbeddedItem(null);
            refreshAll();
          }}
          onFallbackBuiltin={(item) => {
            setActiveEmbeddedItem(null);
            showToast('未检测到 mpv 或内嵌模式不可用，已自动切换至内置播放器');
            playBuiltin(item);
          }}
          onPoppedOut={(msg) => {
            setActiveEmbeddedItem(null);
            showToast(msg);
          }}
        />
      )}

      {activePlayback && (
        <VideoPlayerModal
          session={activePlayback}
          onClose={() => {
            setActivePlayback(null);
            refreshAll();
          }}
          onSwitchToMpv={async () => {
            const targetItem = items.find((i) => i.id === activePlayback.mediaId);
            setActivePlayback(null);
            if (targetItem) {
              playMpv(targetItem);
            }
          }}
          onProgressUpdated={() => {
            window.vidhub.getLibrary().then((lib) => setProgressMap(lib.progress)).catch(() => {});
          }}
        />
      )}
    </div>
  );
};
