import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  FolderOpen,
  HardDrive,
  Link2,
  Loader2,
  QrCode,
  RefreshCw,
  Server,
  X,
} from 'lucide-react';
import type {
  EmbySourceConfig,
  GuangyaQrLoginSession,
  GuangyaSourceConfig,
  LocalSourceConfig,
  Pan123SourceConfig,
  SourceConfig,
  SourceType,
  WebDavSourceConfig,
} from '../../shared/types';

export interface AddSourceModalProps {
  onClose: () => void;
  onAdded: (sourceId: string) => void;
}

export const AddSourceModal: React.FC<AddSourceModalProps> = ({ onClose, onAdded }) => {
  const [tab, setTab] = useState<SourceType>('guangya');
  const [name, setName] = useState('我的光鸭云盘');
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Guangya QR state
  const [qrSession, setQrSession] = useState<GuangyaQrLoginSession | null>(null);
  const [guangyaCreds, setGuangyaCreds] = useState<GuangyaSourceConfig | null>(null);
  const [guangyaAllVideos, setGuangyaAllVideos] = useState(true);
  const pollTimerRef = useRef<number | null>(null);

  // 123Pan Open Platform API state
  const [pan123ClientId, setPan123ClientId] = useState('');
  const [pan123ClientSecret, setPan123ClientSecret] = useState('');
  const [pan123RootId, setPan123RootId] = useState('0');
  const [pan123LinkMode, setPan123LinkMode] = useState<'download' | 'direct_link'>('download');

  // WebDAV (123Pan preset default)
  const [davPreset, setDavPreset] = useState<'123pan' | 'alist' | 'synology' | 'custom'>('123pan');
  const [davUrl, setDavUrl] = useState('https://webdav.123pan.cn/webdav');
  const [davUser, setDavUser] = useState('');
  const [davPass, setDavPass] = useState('');
  const [davBasePath, setDavBasePath] = useState('/');

  // Emby state
  const [embyUrl, setEmbyUrl] = useState('http://127.0.0.1:8096');
  const [embyAuthMode, setEmbyAuthMode] = useState<'password' | 'apikey'>('password');
  const [embyUser, setEmbyUser] = useState('');
  const [embyPass, setEmbyPass] = useState('');
  const [embyApiKey, setEmbyApiKey] = useState('');

  // Local state
  const [localPath, setLocalPath] = useState('');

  useEffect(() => {
    return () => {
      if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
      if (qrSession) {
        window.vidhub.guangyaCancelQrLogin(qrSession.sessionId).catch(() => {});
      }
    };
  }, [qrSession]);

  const switchTab = (next: SourceType) => {
    setTab(next);
    setStatusMsg(null);
    if (next === 'guangya') setName('我的光鸭云盘');
    else if (next === 'pan123') setName('123云盘 OpenAPI');
    else if (next === 'webdav') setName('123云盘 WebDAV');
    else if (next === 'emby') setName('我的 Emby');
    else setName('本地影视目录');
  };

  const applyDavPreset = (preset: '123pan' | 'alist' | 'synology' | 'custom') => {
    setDavPreset(preset);
    if (preset === '123pan') {
      setName('123云盘 WebDAV');
      setDavUrl('https://webdav.123pan.cn/webdav');
      setDavBasePath('/');
    } else if (preset === 'alist') {
      setName('AList / OpenList');
      setDavUrl('http://127.0.0.1:5244/dav');
      setDavBasePath('/');
    } else if (preset === 'synology') {
      setName('群晖 NAS WebDAV');
      setDavUrl('https://nas.local:5006');
      setDavBasePath('/');
    } else {
      setName('自定义 WebDAV');
      setDavUrl('');
      setDavBasePath('/');
    }
  };

  const startGuangyaQr = async () => {
    setBusy(true);
    setStatusMsg(null);
    if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
    try {
      const session = await window.vidhub.guangyaStartQrLogin();
      setQrSession(session);
      setStatusMsg({ ok: true, text: '请打开手机「光鸭 App → 扫一扫」扫描下方二维码确认授权' });

      pollTimerRef.current = window.setInterval(async () => {
        const res = await window.vidhub.guangyaPollQrLogin(session.sessionId);
        if (res.status === 'succeeded' && res.credentials) {
          if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
          setGuangyaCreds({
            ...res.credentials,
            useAllVideosMode: guangyaAllVideos,
          });
          setQrSession(null);
          setStatusMsg({ ok: true, text: `光鸭账号授权成功（ID: ${res.credentials.accountId.slice(0, 8)}...）` });
        } else if (res.status === 'expired' || res.status === 'denied' || res.status === 'failed') {
          if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
          setStatusMsg({ ok: false, text: res.message || '扫码登录未完成，请重新获取二维码' });
        }
      }, 2000);
    } catch (err) {
      setStatusMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const buildCurrentConfig = async (): Promise<SourceConfig> => {
    if (tab === 'guangya') {
      if (!guangyaCreds) throw new Error('请先点击「获取光鸭登录二维码」并扫码完成授权');
      return { ...guangyaCreds, useAllVideosMode: guangyaAllVideos };
    }
    if (tab === 'pan123') {
      const cfg: Pan123SourceConfig = {
        clientID: pan123ClientId.trim(),
        clientSecret: pan123ClientSecret.trim(),
        rootFolderId: pan123RootId.trim() || '0',
        linkMode: pan123LinkMode,
      };
      return cfg;
    }
    if (tab === 'webdav') {
      const cfg: WebDavSourceConfig = {
        url: davUrl.trim(),
        username: davUser.trim(),
        password: davPass,
        basePath: davBasePath.trim() || '/',
        preset: davPreset,
      };
      return cfg;
    }
    if (tab === 'emby') {
      if (embyAuthMode === 'password') {
        const auth = await window.vidhub.embyAuthenticate({
          serverUrl: embyUrl.trim(),
          username: embyUser.trim(),
          password: embyPass,
        });
        const cfg: EmbySourceConfig = {
          serverUrl: embyUrl.trim(),
          username: embyUser.trim(),
          userId: auth.userId,
          accessToken: auth.accessToken,
          serverName: auth.serverName,
          isJellyfin: auth.isJellyfin,
        };
        return cfg;
      }
      const cfg: EmbySourceConfig = {
        serverUrl: embyUrl.trim(),
        accessToken: embyApiKey.trim(),
      };
      return cfg;
    }
    const cfg: LocalSourceConfig = { rootPath: localPath.trim() };
    return cfg;
  };

  const handleTest = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const config = await buildCurrentConfig();
      const res = await window.vidhub.testSource({ type: tab, config });
      setStatusMsg({ ok: res.ok, text: res.message });
    } catch (err) {
      setStatusMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleSave = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const config = await buildCurrentConfig();
      const test = await window.vidhub.testSource({ type: tab, config });
      if (!test.ok) {
        setStatusMsg({ ok: false, text: test.message });
        setBusy(false);
        return;
      }
      const created = await window.vidhub.addSource({
        name: name.trim() || '新建媒体源',
        type: tab,
        config,
      });
      onAdded(created.id);
    } catch (err) {
      setStatusMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-xl rounded-2xl border border-white/15 bg-[#121622] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <h2 className="text-lg font-semibold text-white">挂载云盘 / 媒体源</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Source type tabs */}
        <div className="grid grid-cols-5 gap-1.5 border-b border-white/10 bg-black/20 p-3">
          {[
            { id: 'guangya' as const, label: '光鸭云盘', icon: Cloud },
            { id: 'pan123' as const, label: '123 OpenAPI', icon: Link2 },
            { id: 'webdav' as const, label: '123 WebDAV', icon: HardDrive },
            { id: 'emby' as const, label: 'Emby', icon: Server },
            { id: 'local' as const, label: '本地目录', icon: FolderOpen },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => switchTab(item.id)}
                className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-medium transition-all cursor-pointer ${
                  active
                    ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-500/25'
                    : 'bg-white/5 text-zinc-300 hover:bg-white/10'
                }`}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="space-y-4 p-6 max-h-[65vh] overflow-y-auto">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-400">显示名称</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
              placeholder="例如：我的 123云盘"
            />
          </div>

          {tab === 'guangya' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-amber-500/20 bg-amber-500/10 p-3.5 text-xs text-amber-200 leading-relaxed">
                通过光鸭云盘官方 OAuth2 扫码登录，支持浏览全盘视频、自动读取云盘封面并直链原画播放，所有令牌仅保存在本机。
              </div>

              {guangyaCreds ? (
                <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4">
                  <div className="flex items-center gap-3">
                    <CheckCircle2 className="h-6 w-6 text-emerald-400" />
                    <div>
                      <p className="text-sm font-medium text-emerald-200">光鸭账号已授权</p>
                      <p className="text-xs text-emerald-300/75">
                        Account ID: {guangyaCreds.accountId || '已绑定'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={startGuangyaQr}
                    className="rounded-lg bg-white/10 px-3 py-1.5 text-xs text-white hover:bg-white/20 cursor-pointer"
                  >
                    重新扫码
                  </button>
                </div>
              ) : qrSession ? (
                <div className="flex flex-col items-center rounded-xl border border-white/10 bg-black/30 p-5">
                  <img
                    src={qrSession.qrDataUrl}
                    alt="光鸭登录二维码"
                    className="h-52 w-52 rounded-xl bg-white p-2 shadow-lg"
                  />
                  <p className="mt-3 text-xs text-zinc-300">
                    请使用手机 <strong className="text-white">光鸭 App → 扫一扫</strong> 扫码确认登录
                  </p>
                  <button
                    type="button"
                    onClick={startGuangyaQr}
                    className="mt-3 flex items-center gap-1.5 text-xs text-indigo-400 hover:text-indigo-300 cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    刷新二维码
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={startGuangyaQr}
                  disabled={busy}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-indigo-400/30 bg-indigo-500/15 py-3.5 text-sm font-medium text-indigo-200 hover:bg-indigo-500/25 cursor-pointer"
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <QrCode className="h-4 w-4" />}
                  获取光鸭云盘登录二维码
                </button>
              )}

              <label className="flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={guangyaAllVideos}
                  onChange={(e) => setGuangyaAllVideos(e.target.checked)}
                  className="rounded accent-indigo-500"
                />
                扫描时直接拉取「全盘视频」（速度快，免逐层遍历目录）
              </label>
            </div>
          )}

          {tab === 'pan123' && (
            <div className="space-y-3.5">
              <div className="rounded-xl border border-cyan-500/20 bg-cyan-500/10 p-3.5 text-xs text-cyan-200 leading-relaxed">
                通过 123云盘官方开放平台（<code>open-api.123pan.com</code>）接入，支持自动刷新 AccessToken 与直接获取 CDN 播放直链。
              </div>

              <div>
                <label className="mb-1 block text-xs text-zinc-400">Client ID</label>
                <input
                  value={pan123ClientId}
                  onChange={(e) => setPan123ClientId(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
                  placeholder="在 123云盘开放平台申请的 clientID"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs text-zinc-400">Client Secret</label>
                <input
                  type="password"
                  value={pan123ClientSecret}
                  onChange={(e) => setPan123ClientSecret(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
                  placeholder="对应应用的 clientSecret"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs text-zinc-400">起始目录 ID（根目录为 0）</label>
                  <input
                    value={pan123RootId}
                    onChange={(e) => setPan123RootId(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
                    placeholder="0"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-zinc-400">直链模式</label>
                  <select
                    value={pan123LinkMode}
                    onChange={(e) => setPan123LinkMode(e.target.value as 'download' | 'direct_link')}
                    className="w-full rounded-xl border border-white/10 bg-[#0d1018] px-3 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="download">个人下载直链（推荐，免直链空间计费）</option>
                    <option value="direct_link">直链空间链接（需开通直链空间）</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {tab === 'webdav' && (
            <div className="space-y-3.5">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-400">快捷预设</label>
                <div className="flex flex-wrap gap-2">
                  {[
                    { id: '123pan' as const, label: '123云盘 WebDAV' },
                    { id: 'alist' as const, label: 'AList / OpenList' },
                    { id: 'synology' as const, label: '群晖 NAS' },
                    { id: 'custom' as const, label: '自定义 WebDAV' },
                  ].map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => applyDavPreset(p.id)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer ${
                        davPreset === p.id
                          ? 'bg-sky-500/25 text-sky-200 border border-sky-400/40'
                          : 'bg-white/5 text-zinc-400 hover:bg-white/10'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              {davPreset === '123pan' && (
                <div className="rounded-xl border border-sky-500/20 bg-sky-500/10 p-3 text-xs text-sky-200 leading-relaxed">
                  提示：在 123云盘网页端或 App 的「第三方挂载 / WebDAV」中开启服务并生成<strong>应用密码</strong>，账号填写注册手机号或邮箱。
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs text-zinc-400">WebDAV 服务器地址</label>
                <input
                  value={davUrl}
                  onChange={(e) => setDavUrl(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
                  placeholder="https://webdav.123pan.cn/webdav"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs text-zinc-400">用户名 / 账号</label>
                  <input
                    value={davUser}
                    onChange={(e) => setDavUser(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
                    placeholder="123云盘账号"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-zinc-400">应用密码</label>
                  <input
                    type="password"
                    value={davPass}
                    onChange={(e) => setDavPass(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
                    placeholder="WebDAV 应用密码"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs text-zinc-400">起始目录路径（可选）</label>
                <input
                  value={davBasePath}
                  onChange={(e) => setDavBasePath(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
                  placeholder="/电影 或 /"
                />
              </div>
            </div>
          )}

          {tab === 'emby' && (
            <div className="space-y-3.5">
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Emby / Jellyfin 服务器地址</label>
                <input
                  value={embyUrl}
                  onChange={(e) => setEmbyUrl(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
                  placeholder="https://emby.example.com:8920"
                />
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setEmbyAuthMode('password')}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer ${
                    embyAuthMode === 'password'
                      ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/40'
                      : 'bg-white/5 text-zinc-400'
                  }`}
                >
                  用户名密码登录
                </button>
                <button
                  type="button"
                  onClick={() => setEmbyAuthMode('apikey')}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer ${
                    embyAuthMode === 'apikey'
                      ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/40'
                      : 'bg-white/5 text-zinc-400'
                  }`}
                >
                  API Key 直连
                </button>
              </div>

              {embyAuthMode === 'password' ? (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs text-zinc-400">用户名</label>
                    <input
                      value={embyUser}
                      onChange={(e) => setEmbyUser(e.target.value)}
                      className="w-full rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-zinc-400">密码</label>
                    <input
                      type="password"
                      value={embyPass}
                      onChange={(e) => setEmbyPass(e.target.value)}
                      className="w-full rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                </div>
              ) : (
                <div>
                  <label className="mb-1 block text-xs text-zinc-400">API Key</label>
                  <input
                    type="password"
                    value={embyApiKey}
                    onChange={(e) => setEmbyApiKey(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
                    placeholder="Emby 控制台生成的 API Key"
                  />
                </div>
              )}
            </div>
          )}

          {tab === 'local' && (
            <div className="space-y-3">
              <label className="block text-xs text-zinc-400">选择本地影视文件夹</label>
              <div className="flex gap-2">
                <input
                  value={localPath}
                  onChange={(e) => setLocalPath(e.target.value)}
                  className="flex-1 rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
                  placeholder="D:\Movies"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const picked = await window.vidhub.pickLocalDirectory();
                    if (picked) setLocalPath(picked);
                  }}
                  className="rounded-xl bg-white/10 px-4 py-2.5 text-sm text-white hover:bg-white/20 cursor-pointer"
                >
                  浏览...
                </button>
              </div>
            </div>
          )}

          {statusMsg && (
            <div
              className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                statusMsg.ok
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
              }`}
            >
              {statusMsg.text}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-white/10 bg-black/20 px-6 py-4">
          <button
            type="button"
            onClick={handleTest}
            disabled={busy}
            className="rounded-xl bg-white/10 px-4 py-2 text-sm text-zinc-200 hover:bg-white/15 disabled:opacity-50 cursor-pointer"
          >
            测试连接
          </button>
          <div className="flex gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl px-4 py-2 text-sm text-zinc-400 hover:text-white cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={busy}
              className="flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50 cursor-pointer"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              保存并挂载
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
