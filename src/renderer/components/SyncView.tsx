import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  CloudDownload,
  CloudUpload,
  FileDown,
  FileUp,
  Github,
  HardDrive,
  KeyRound,
  Loader2,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type { MediaSource, SyncConfig, WebDavSourceConfig } from '../../shared/types';

const INITIAL_SYNC: SyncConfig = {
  backend: 'webdav',
  passphrase: '',
  autoSyncOnStartup: true,
  autoPushOnChange: true,
  includeProgress: true,
  webdavUrl: 'https://webdav.123pan.cn/webdav',
  webdavUsername: '',
  webdavPassword: '',
  webdavRemotePath: '/OpenVidHub/open-vidhub-sync.enc.json',
  githubToken: '',
  gistId: '',
};

export interface SyncViewProps {
  sources: MediaSource[];
  onDataSynced: () => Promise<void>;
}

export const SyncView: React.FC<SyncViewProps> = ({ sources, onDataSynced }) => {
  const [cfg, setCfg] = useState<SyncConfig>(INITIAL_SYNC);
  const [busy, setBusy] = useState<'none' | 'save' | 'test' | 'push' | 'pull' | 'export' | 'import'>('none');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    window.vidhub.getSettings().then((settings) => {
      if (settings.sync) {
        setCfg({
          ...INITIAL_SYNC,
          ...settings.sync,
          backend: settings.sync.backend === 'none' ? 'webdav' : settings.sync.backend,
        });
      }
    });
  }, []);

  const update = <K extends keyof SyncConfig>(key: K, value: SyncConfig[K]) => {
    setCfg((prev) => ({ ...prev, [key]: value }));
  };

  const mountedWebDav = sources.find((s) => s.type === 'webdav');

  const fillFromMountedWebDav = () => {
    if (!mountedWebDav) return;
    const dav = mountedWebDav.config as WebDavSourceConfig;
    setCfg((prev) => ({
      ...prev,
      backend: 'webdav',
      webdavUrl: dav.url,
      webdavUsername: dav.username,
      webdavPassword: dav.password,
      webdavRemotePath: '/OpenVidHub/open-vidhub-sync.enc.json',
    }));
    setFeedback({ ok: true, text: `已自动填入「${mountedWebDav.name}」的 WebDAV 账号信息，请设置同步口令后保存` });
  };

  const handleSave = async () => {
    setBusy('save');
    setFeedback(null);
    try {
      await window.vidhub.saveSettings({ sync: cfg });
      setFeedback({ ok: true, text: '同步配置已保存到本机' });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy('none');
    }
  };

  const handleTest = async () => {
    setBusy('test');
    setFeedback(null);
    try {
      const res = await window.vidhub.syncTest(cfg);
      if (res.gistId) update('gistId', res.gistId);
      setFeedback({ ok: res.ok, text: res.message });
    } finally {
      setBusy('none');
    }
  };

  const handlePush = async () => {
    setBusy('push');
    setFeedback(null);
    try {
      await window.vidhub.saveSettings({ sync: cfg });
      const res = await window.vidhub.syncPush(cfg);
      if (res.gistId) update('gistId', res.gistId);
      if (res.updatedAt) {
        setCfg((prev) => ({ ...prev, lastSyncedAt: res.updatedAt, lastSyncDirection: 'push' }));
      }
      setFeedback({ ok: res.ok, text: res.message });
    } finally {
      setBusy('none');
    }
  };

  const handlePull = async () => {
    setBusy('pull');
    setFeedback(null);
    try {
      await window.vidhub.saveSettings({ sync: cfg });
      const res = await window.vidhub.syncPull(cfg);
      if (res.gistId) update('gistId', res.gistId);
      if (res.ok) {
        await onDataSynced();
        setCfg((prev) => ({ ...prev, lastSyncedAt: res.updatedAt || Date.now(), lastSyncDirection: 'pull' }));
      }
      setFeedback({ ok: res.ok, text: res.message });
    } finally {
      setBusy('none');
    }
  };

  const handleExport = async () => {
    setBusy('export');
    setFeedback(null);
    try {
      const res = await window.vidhub.syncExportFile(cfg.passphrase);
      setFeedback({ ok: res.ok, text: res.message });
    } finally {
      setBusy('none');
    }
  };

  const handleImport = async () => {
    setBusy('import');
    setFeedback(null);
    try {
      const res = await window.vidhub.syncImportFile(cfg.passphrase);
      if (res.ok) await onDataSynced();
      setFeedback({ ok: res.ok, text: res.message });
    } finally {
      setBusy('none');
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6 pb-16">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">多端账户同步</h1>
          <p className="mt-1 text-xs text-zinc-400">
            在另一台电脑安装 Open VidHub 后，直接读取光鸭云盘 / 123云盘 / Emby 账户、TMDB 镜像配置与观看进度
          </p>
        </div>
        <button
          type="button"
          onClick={handleSave}
          disabled={busy !== 'none'}
          className="flex items-center gap-2 rounded-xl bg-white/10 px-4 py-2.5 text-sm font-medium text-white hover:bg-white/15 cursor-pointer"
        >
          <Save className="h-4 w-4" />
          保存配置
        </button>
      </div>

      {/* Security Banner */}
      <div className="flex items-start gap-3.5 rounded-2xl border border-emerald-500/25 bg-emerald-500/10 p-4 text-xs text-emerald-100 leading-relaxed">
        <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-400 mt-0.5" />
        <div>
          <p className="font-semibold text-emerald-200">端到端加密（AES-256-GCM + PBKDF2）</p>
          <p className="mt-0.5 text-emerald-200/80">
            所有云盘 Token、123 秘钥、WebDAV 密码与观看记录均先在本机使用您的「同步加密口令」加密后再上传，云端仅保存密文，无需第三方中转服务器。
          </p>
        </div>
      </div>

      {feedback && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs ${
            feedback.ok
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
          }`}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Passphrase */}
      <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 space-y-3">
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-amber-400" />
          <h2 className="text-base font-semibold text-white">1. 设置同步加密口令（多台设备填同一个口令）</h2>
        </div>
        <input
          type="password"
          value={cfg.passphrase}
          onChange={(e) => update('passphrase', e.target.value)}
          placeholder="请输入至少 4 位自定义加密口令（两台设备保持一致即可解密读取）"
          className="w-full rounded-xl border border-white/10 bg-black/35 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
        />
      </section>

      {/* Cloud Backend Selector */}
      <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 space-y-4">
        <h2 className="text-base font-semibold text-white">2. 选择云同步存储位置</h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => update('backend', 'webdav')}
            className={`flex items-start gap-3 rounded-xl border p-4 text-left cursor-pointer ${
              cfg.backend === 'webdav'
                ? 'border-indigo-500 bg-indigo-500/15'
                : 'border-white/10 bg-black/25 hover:bg-white/5'
            }`}
          >
            <HardDrive className="h-5 w-5 text-sky-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-white">WebDAV 云同步（国内直连推荐）</p>
              <p className="mt-1 text-xs text-zinc-400">
                直接存到你的 123云盘 WebDAV、坚果云、群晖 NAS 或 AList
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => update('backend', 'gist')}
            className={`flex items-start gap-3 rounded-xl border p-4 text-left cursor-pointer ${
              cfg.backend === 'gist'
                ? 'border-indigo-500 bg-indigo-500/15'
                : 'border-white/10 bg-black/25 hover:bg-white/5'
            }`}
          >
            <Github className="h-5 w-5 text-zinc-200 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-white">GitHub 私有 Gist 云同步</p>
              <p className="mt-1 text-xs text-zinc-400">
                完全免费，新设备仅填 Token + 口令即可自动发现云端密文并恢复
              </p>
            </div>
          </button>
        </div>

        {cfg.backend === 'webdav' && (
          <div className="space-y-3 pt-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  update('webdavUrl', 'https://webdav.123pan.cn/webdav');
                  update('webdavRemotePath', '/OpenVidHub/open-vidhub-sync.enc.json');
                }}
                className="rounded-lg bg-sky-500/15 border border-sky-500/30 px-3 py-1.5 text-xs text-sky-200 hover:bg-sky-500/25 cursor-pointer"
              >
                123云盘 WebDAV 预设
              </button>
              <button
                type="button"
                onClick={() => {
                  update('webdavUrl', 'https://dav.jianguoyun.com/dav');
                  update('webdavRemotePath', '/OpenVidHub/open-vidhub-sync.enc.json');
                }}
                className="rounded-lg bg-white/5 border border-white/10 px-3 py-1.5 text-xs text-zinc-300 hover:bg-white/10 cursor-pointer"
              >
                坚果云 WebDAV 预设
              </button>
              {mountedWebDav && (
                <button
                  type="button"
                  onClick={fillFromMountedWebDav}
                  className="flex items-center gap-1 rounded-lg bg-indigo-500/20 border border-indigo-400/35 px-3 py-1.5 text-xs text-indigo-200 hover:bg-indigo-500/30 cursor-pointer"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  一键复用「{mountedWebDav.name}」
                </button>
              )}
            </div>

            <div>
              <label className="mb-1 block text-xs text-zinc-400">WebDAV 地址</label>
              <input
                value={cfg.webdavUrl || ''}
                onChange={(e) => update('webdavUrl', e.target.value)}
                placeholder="https://webdav.123pan.cn/webdav"
                className="w-full rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs text-zinc-400">账号</label>
                <input
                  value={cfg.webdavUsername || ''}
                  onChange={(e) => update('webdavUsername', e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-zinc-400">应用密码</label>
                <input
                  type="password"
                  value={cfg.webdavPassword || ''}
                  onChange={(e) => update('webdavPassword', e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs text-zinc-400">同步文件保存路径</label>
              <input
                value={cfg.webdavRemotePath || ''}
                onChange={(e) => update('webdavRemotePath', e.target.value)}
                className="w-full rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>
        )}

        {cfg.backend === 'gist' && (
          <div className="space-y-3 pt-2">
            <div>
              <label className="mb-1 block text-xs text-zinc-400">
                GitHub Personal Access Token（创建 Classic Token 时仅需勾选 <code>gist</code> 权限）
              </label>
              <input
                type="password"
                value={cfg.githubToken || ''}
                onChange={(e) => update('githubToken', e.target.value)}
                placeholder="ghp_xxxxxxxxxxxxxxxxxxxx"
                className="w-full rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-zinc-400">Gist ID（留空自动发现或自动创建私密 Gist）</label>
              <input
                value={cfg.gistId || ''}
                onChange={(e) => update('gistId', e.target.value)}
                placeholder="留空即可，自动匹配同账号的同步存档"
                className="w-full rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2">
          <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={cfg.autoSyncOnStartup}
              onChange={(e) => update('autoSyncOnStartup', e.target.checked)}
              className="accent-indigo-500"
            />
            启动软件时自动拉取同步
          </label>
          <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={cfg.autoPushOnChange}
              onChange={(e) => update('autoPushOnChange', e.target.checked)}
              className="accent-indigo-500"
            />
            账户或进度变动自动上传
          </label>
          <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={cfg.includeProgress}
              onChange={(e) => update('includeProgress', e.target.checked)}
              className="accent-indigo-500"
            />
            同时同步播放进度记录
          </label>
        </div>

        {/* Cloud Sync Action Buttons */}
        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-white/10">
          <button
            type="button"
            onClick={handlePush}
            disabled={busy !== 'none'}
            className="flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500 shadow-lg shadow-indigo-600/25 disabled:opacity-50 cursor-pointer"
          >
            {busy === 'push' ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudUpload className="h-4 w-4" />}
            上传当前账户到云端
          </button>

          <button
            type="button"
            onClick={handlePull}
            disabled={busy !== 'none'}
            className="flex items-center gap-2 rounded-xl bg-emerald-600/90 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
          >
            {busy === 'pull' ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudDownload className="h-4 w-4" />}
            从云端拉取到本机
          </button>

          <button
            type="button"
            onClick={handleTest}
            disabled={busy !== 'none'}
            className="flex items-center gap-1.5 rounded-xl bg-white/10 px-4 py-2.5 text-sm text-zinc-200 hover:bg-white/15 disabled:opacity-50 cursor-pointer"
          >
            {busy === 'test' ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            测试连接
          </button>
        </div>

        {cfg.lastSyncedAt && (
          <p className="text-xs text-zinc-400">
            最近同步：{new Date(cfg.lastSyncedAt).toLocaleString()}（
            {cfg.lastSyncDirection === 'push' ? '已上传' : '已拉取'}）
          </p>
        )}
      </section>

      {/* Offline Encrypted File Transfer */}
      <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 space-y-3">
        <div>
          <h2 className="text-base font-semibold text-white">3. 离线加密配置包（免云端快速换机）</h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            使用上方同一加密口令导出 <code>.ovhsync</code> 密文文件，发到另一台电脑导入即可直接读取全部云盘账户与观看进度
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={handleExport}
            disabled={busy !== 'none'}
            className="flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-sm text-zinc-100 hover:bg-white/10 cursor-pointer"
          >
            <FileUp className="h-4 w-4 text-indigo-400" />
            导出加密配置包 (.ovhsync)
          </button>
          <button
            type="button"
            onClick={handleImport}
            disabled={busy !== 'none'}
            className="flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-sm text-zinc-100 hover:bg-white/10 cursor-pointer"
          >
            <FileDown className="h-4 w-4 text-emerald-400" />
            导入加密配置包并恢复
          </button>
        </div>
      </section>
    </div>
  );
};
