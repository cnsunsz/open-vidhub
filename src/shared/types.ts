export type SourceType = 'guangya' | 'pan123' | 'webdav' | 'emby' | 'local';

export type MediaType = 'movie' | 'tv' | 'unknown';

export type PosterProviderName = 'emby' | 'nfo' | 'cloud' | 'tmdb' | 'bangumi' | 'douban';

export interface GuangyaSourceConfig {
  accountId?: string;
  accessToken: string;
  refreshToken: string;
  deviceId: string;
  rootFolderId?: string;
  rootFolderName?: string;
  useAllVideosMode?: boolean;
}

export interface Pan123SourceConfig {
  clientID: string;
  clientSecret: string;
  accessToken?: string;
  expiredAt?: number;
  rootFolderId?: string;
  rootFolderName?: string;
  /** 'download' uses /api/v1/file/download_info (recommended); 'direct_link' uses /api/v1/direct-link/url */
  linkMode?: 'download' | 'direct_link';
}

export interface WebDavSourceConfig {
  url: string;
  username: string;
  password: string;
  basePath?: string;
  preset?: '123pan' | 'alist' | 'synology' | 'custom';
}

export interface EmbySourceConfig {
  serverUrl: string;
  username?: string;
  userId?: string;
  accessToken: string;
  serverName?: string;
  isJellyfin?: boolean;
  rootLibraryId?: string;
  rootLibraryName?: string;
}

export interface LocalSourceConfig {
  rootPath: string;
}

export type SourceConfig =
  | GuangyaSourceConfig
  | Pan123SourceConfig
  | WebDavSourceConfig
  | EmbySourceConfig
  | LocalSourceConfig;

export interface MediaSource {
  id: string;
  name: string;
  type: SourceType;
  config: SourceConfig;
  createdAt: number;
  lastSyncedAt?: number;
  itemCount?: number;
}

export interface RemoteEntry {
  id: string;
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
  modifiedAt?: number;
  parentId?: string;
  thumbnailUrl?: string;
  durationSec?: number;
  mediaType?: MediaType;
  /** Emby specific metadata if provided directly */
  embyMetadata?: Partial<MediaMetadata>;
}

export interface SubtitleTrack {
  id: string;
  label: string;
  language?: string;
  format: 'srt' | 'vtt' | 'ass' | 'ssa';
  url: string;
}

export interface MediaMetadata {
  title: string;
  originalTitle?: string;
  year?: number;
  mediaType: MediaType;
  overview?: string;
  rating?: number;
  genres?: string[];
  posterUrl?: string;
  backdropUrl?: string;
  season?: number;
  episode?: number;
  episodeTitle?: string;
  seriesTitle?: string;
  seriesId?: string;
  runtimeSec?: number;
  resolution?: string;
  videoCodec?: string;
  hdrTag?: string;
  metadataSource: PosterProviderName | 'parsed';
  externalIds?: {
    tmdbId?: number;
    bangumiId?: number;
    doubanId?: string;
    embyId?: string;
  };
  scrapedAt?: number;
}

export interface MediaItem {
  id: string;
  sourceId: string;
  sourceType: SourceType;
  remoteId: string;
  remotePath: string;
  fileName: string;
  fileSize: number;
  folderPath: string;
  cloudThumbnailUrl?: string;
  nfoPath?: string;
  siblingPosterPath?: string;
  siblingBackdropPath?: string;
  subtitles?: Array<{
    name: string;
    remoteId: string;
    remotePath: string;
    format: 'srt' | 'vtt' | 'ass' | 'ssa';
  }>;
  metadata: MediaMetadata;
  addedAt: number;
  updatedAt: number;
}

export interface WatchProgress {
  mediaId: string;
  positionSec: number;
  durationSec: number;
  completed: boolean;
  updatedAt: number;
}

export interface PlaybackSession {
  mediaId: string;
  streamUrl: string;
  directUrl?: string;
  directHeaders?: Record<string, string>;
  localFilePath?: string;
  mimeType?: string;
  subtitles: SubtitleTrack[];
  resumePositionSec: number;
  title: string;
  subtitle?: string;
  posterUrl?: string;
}

export type MpvHdrMode = 'auto' | 'hdr-passthrough' | 'sdr-tonemap';
export type MpvHwdecMode = 'auto-safe' | 'auto-copy' | 'd3d11va' | 'nvdec' | 'no';
export type MpvVoMode = 'gpu-next' | 'gpu';
export type MpvDisplayMode = 'embedded' | 'external';

export interface MpvTrackInfo {
  id: number;
  type: 'audio' | 'sub' | 'video';
  title?: string;
  lang?: string;
  codec?: string;
  selected: boolean;
  external?: boolean;
}

export interface MpvLiveState {
  active: boolean;
  embedded: boolean;
  mediaId?: string;
  title?: string;
  subtitle?: string;
  directUrl?: string;
  paused: boolean;
  buffering: boolean;
  cachePercent?: number;
  timePos: number;
  duration: number;
  volume: number;
  muted: boolean;
  speed: number;
  tracks: MpvTrackInfo[];
  videoWidth?: number;
  videoHeight?: number;
  videoCodec?: string;
  hwdecCurrent?: string;
  hdrTag?: string;
  error?: string;
}

export interface ViewportBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type MpvControlCommand =
  | { type: 'toggle-pause' }
  | { type: 'set-pause'; value: boolean }
  | { type: 'seek'; seconds: number; relative?: boolean }
  | { type: 'set-volume'; value: number }
  | { type: 'set-mute'; value: boolean }
  | { type: 'set-speed'; value: number }
  | { type: 'set-audio-track'; id: number | 'no' }
  | { type: 'set-sub-track'; id: number | 'no' };

export type SyncBackendType = 'none' | 'webdav' | 'gist';

export interface SyncConfig {
  backend: SyncBackendType;
  /** Passphrase used for client-side AES-256-GCM end-to-end encryption */
  passphrase: string;
  autoSyncOnStartup: boolean;
  autoPushOnChange: boolean;
  includeProgress: boolean;
  // WebDAV backend fields (supports 123Pan WebDAV, Jianguoyun, NAS, AList)
  webdavUrl?: string;
  webdavUsername?: string;
  webdavPassword?: string;
  webdavRemotePath?: string;
  // GitHub Secret Gist backend fields
  githubToken?: string;
  gistId?: string;
  // Status metadata
  lastSyncedAt?: number;
  lastSyncDirection?: 'push' | 'pull' | 'merge';
  lastSyncMessage?: string;
}

export interface SyncOperationResult {
  ok: boolean;
  message: string;
  sourcesCount?: number;
  progressCount?: number;
  updatedAt?: number;
  gistId?: string;
}

export interface AppSettings {
  posterPriority: PosterProviderName[];
  tmdbApiKey: string;
  tmdbApiBaseUrl: string;
  tmdbImageBaseUrl: string;
  enableBangumi: boolean;
  enableDouban: boolean;
  enableNfo: boolean;
  enableCloudThumbnails: boolean;
  mpvPath: string;
  preferredPlayer: 'auto' | 'builtin' | 'mpv';
  mpvDisplayMode: MpvDisplayMode;
  mpvVo: MpvVoMode;
  mpvHwdec: MpvHwdecMode;
  mpvHdrMode: MpvHdrMode;
  autoScrapeOnScan: boolean;
  sync?: SyncConfig;
}

export interface GuangyaQrLoginSession {
  sessionId: string;
  qrDataUrl: string;
  verificationUrl: string;
  expiresAt: number;
}

export interface GuangyaQrPollResult {
  status: 'pending' | 'succeeded' | 'expired' | 'denied' | 'failed';
  message?: string;
  credentials?: {
    accountId: string;
    accessToken: string;
    refreshToken: string;
    deviceId: string;
  };
}

export interface ScanProgressEvent {
  sourceId: string;
  phase: 'scanning' | 'scraping' | 'done' | 'error';
  processed: number;
  total: number;
  currentItem?: string;
  error?: string;
}

export interface MetadataSearchCandidate {
  provider: 'tmdb' | 'bangumi' | 'douban';
  externalId: string;
  title: string;
  originalTitle?: string;
  year?: number;
  mediaType: MediaType;
  overview?: string;
  rating?: number;
  posterUrl?: string;
  backdropUrl?: string;
  genres?: string[];
}

export interface VidHubApi {
  // Sources
  listSources: () => Promise<MediaSource[]>;
  addSource: (input: { name: string; type: SourceType; config: SourceConfig }) => Promise<MediaSource>;
  updateSource: (id: string, patch: { name?: string; config?: SourceConfig }) => Promise<MediaSource>;
  deleteSource: (id: string) => Promise<void>;
  testSource: (input: { type: SourceType; config: SourceConfig }) => Promise<{ ok: boolean; message: string; serverName?: string }>;
  browsePreview: (input: { type: SourceType; config: SourceConfig; folderIdOrPath?: string }) => Promise<RemoteEntry[]>;
  browseSource: (sourceId: string, folderIdOrPath?: string) => Promise<RemoteEntry[]>;
  scanSource: (sourceId: string, folderIdOrPath?: string) => Promise<{ added: number; updated: number; total: number }>;

  // Guangya OAuth QR
  guangyaStartQrLogin: () => Promise<GuangyaQrLoginSession>;
  guangyaPollQrLogin: (sessionId: string) => Promise<GuangyaQrPollResult>;
  guangyaCancelQrLogin: (sessionId: string) => Promise<void>;

  // Emby auth helper
  embyAuthenticate: (input: { serverUrl: string; username: string; password: string }) => Promise<{
    accessToken: string;
    userId: string;
    serverName: string;
    isJellyfin: boolean;
  }>;

  // Local folder picker
  pickLocalDirectory: () => Promise<string | null>;
  pickExecutableFile: () => Promise<string | null>;

  // Library & Metadata
  getLibrary: () => Promise<{ items: MediaItem[]; progress: Record<string, WatchProgress> }>;
  scrapeAllMissing: (sourceId?: string) => Promise<{ scraped: number; failed: number }>;
  scrapeItem: (mediaId: string) => Promise<MediaItem>;
  searchMetadata: (query: string, mediaType?: MediaType) => Promise<MetadataSearchCandidate[]>;
  applyMetadataCandidate: (mediaId: string, candidate: MetadataSearchCandidate) => Promise<MediaItem>;

  // Playback
  preparePlayback: (mediaId: string) => Promise<PlaybackSession>;
  getDirectLink: (mediaId: string) => Promise<{ url: string; headers?: Record<string, string>; isLocal?: boolean }>;
  launchMpv: (mediaId: string) => Promise<{ ok: boolean; message: string }>;
  mpvStartEmbedded: (
    mediaId: string,
    bounds: ViewportBounds,
  ) => Promise<{ ok: boolean; embedded: boolean; message: string }>;
  mpvSetBounds: (bounds: ViewportBounds) => Promise<void>;
  mpvCommand: (cmd: MpvControlCommand) => Promise<void>;
  mpvStop: () => Promise<void>;
  mpvPopOutExternal: () => Promise<{ ok: boolean; message: string }>;
  detectMpv: () => Promise<{ found: boolean; path?: string; version?: string; supportsEmbedded?: boolean }>;
  updateProgress: (mediaId: string, positionSec: number, durationSec: number) => Promise<WatchProgress>;

  // Settings
  getSettings: () => Promise<AppSettings>;
  saveSettings: (patch: Partial<AppSettings>) => Promise<AppSettings>;
  clearPosterCache: () => Promise<void>;

  // Multi-device encrypted account & progress sync
  syncPush: (overrideConfig?: SyncConfig) => Promise<SyncOperationResult>;
  syncPull: (overrideConfig?: SyncConfig) => Promise<SyncOperationResult>;
  syncTest: (config: SyncConfig) => Promise<SyncOperationResult>;
  syncExportFile: (passphrase: string) => Promise<SyncOperationResult>;
  syncImportFile: (passphrase: string) => Promise<SyncOperationResult>;

  // Events
  onScanProgress: (cb: (event: ScanProgressEvent) => void) => () => void;
  onMpvState: (cb: (state: MpvLiveState) => void) => () => void;
}
