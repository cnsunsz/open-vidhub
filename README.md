# Open VidHub

<p align="center">
  <strong>开源桌面端多云盘海报墙视频播放器（类 VidHub 体验）</strong><br/>
  支持挂载 <strong>光鸭云盘</strong> · <strong>123云盘 WebDAV</strong> · <strong>Emby / Jellyfin</strong> · <strong>本地目录</strong><br/>
  内置国内直连海报刮削（TMDB 反代镜像 / Bangumi / 豆瓣 / NFO / 云盘自带封面）与 <strong>mpv 高阶解码内核</strong>
</p>

---

## 核心特性

### 1. 多平台云盘与媒体库挂载
- **光鸭云盘（原生直链）**：内置官方 OAuth2 扫码登录、Token 自动刷新、目录浏览与「全盘视频」一键快速入库，直接获取官方 CDN `signedURL` 原画直链播放。
- **123云盘开放平台 API（原生直链）**：支持 `clientID + clientSecret` 接入 `open-api.123pan.com`，自动刷新 AccessToken，支持**个人下载直链（推荐，免直链空间计费）**与**直链空间链接**双模式。
- **123云盘 / 通用 WebDAV（302 CDN 直链缓存）**：内置 123云盘 WebDAV（`https://webdav.123pan.cn/webdav`）快捷模板，同时兼容 AList / OpenList、群晖 NAS 与任意标准 WebDAV 服务，自动解析并缓存 302 最终 CDN 直链，拖动进度条无需重复鉴权。
- **Emby / Jellyfin**：支持账号密码登录与 API Key 直连，直出原生海报墙与背景图，直链播放并**实时回传观看进度**至服务器。
- **本地文件夹**：原生目录选择与递归扫描，自动识别同目录字幕与海报。

### 2. 参考手机版 VidHub 的国内友好海报墙引擎
支持自定义元数据源优先级，国内网络环境下**开箱即用**：
1. **Emby 原生元数据**（零延迟直出）
2. **同目录 NFO & 封面文件**（自动解析 `.nfo`、`poster.jpg`、`fanart.jpg`，兼容 tinyMediaManager / Kodi / Emby）
3. **TMDB（支持国内反代镜像）**：在设置中可自由配置 TMDB API Key 及自定义国内 API / 图片反代域名
4. **Bangumi 番组计划（国内直连）**：免代理精准匹配动漫、日剧及亚洲影视
5. **豆瓣公开检索（国内直连）**：补充国产剧/华语片封面，并通过内置本地代理自动解决图片防盗链
6. **云盘自带缩略图兜底**：无刮削配置时自动展示云盘封面，永不留白

### 3. 302 CDN 直链缓存 & 一体化高解码双引擎
- **302 最终直链解析与缓存**：自动解析 123 WebDAV / 开放平台 302 跳转并缓存最终 CDN 直链（跨源自动剥离敏感 `Authorization` 头，签名过期自动刷新），大幅提升拖拽 Seek 响应速度。
- **一键复制直链**：影片详情页与播放器顶部均支持「复制直链」，可直接粘贴至 PotPlayer / IINA / Infuse 等外部播放器。
- **mpv 应用内一体化高解码（智能优先）**：
  - 检测到本机 `mpv` 自动启用，在 Windows / Linux X11 下通过原生 `--wid` 无缝嵌入 Open VidHub 窗口内部（macOS / Wayland 自动兼容切换独立窗口，支持一键弹出独立窗口）；
  - 默认启用 `--vo=gpu-next` + BT.2446a 色彩映射，完整硬解 **4K HDR10 / 杜比视界 / HEVC 10bit / AV1 / MKV / DTS / TrueHD / ASS 特效字幕**（老显卡启动失败自动回退 `--vo=gpu` 保障兼容）；
  - 播放器顶部实时显示分辨率、视频编码、硬件解码器（如 `D3D11VA` / `NVDEC`）与 HDR 状态，底部支持 **MKV 内封多音轨与内外挂字幕实时切换** 及 IPC 播放进度同步。
- **内置 HTML5 + HLS 播放器（零依赖自动兜底）**：未安装 `mpv` 时自动无缝回退，支持倍速（0.5x–3x）、`.srt` / `.ass` 自动转 WebVTT 字幕与断点续播。

### 4. 多端账户与观看进度端到端加密同步
- **零中转端到端加密（AES-256-GCM + PBKDF2）**：所有光鸭云盘 Token、123云盘 OpenAPI/WebDAV 凭据、Emby 令牌、TMDB 反代镜像配置与观看进度均先在本机加密后再上传，云端仅保存密文。
- **三种跨设备同步方式**：
  1. **WebDAV 云同步（国内直连推荐）**：直接存到 123云盘 WebDAV、坚果云、群晖 NAS 或 AList，支持一键复用已挂载的 WebDAV 源；
  2. **GitHub 私有 Gist 云同步**：免费免服务器，新设备仅填 Token + 同步口令即可自动发现云端密文并恢复全部账户；
  3. **离线加密配置包（`.ovhsync`）导出 / 导入**：换机或局域网拷贝后一键导入即可直接读取。
- **智能冲突合并**：拉取同步时自动合并云端账户与最新播放进度，同时保留每台设备各自的本地文件夹与 `mpv` 路径。

---

## 快速开始

### 环境要求
- Node.js 20+
- （可选，强烈推荐用于 4K/MKV/HDR 硬解）安装 [mpv](https://mpv.io/)：
  - Windows: `winget install mpv` 或 `scoop install mpv`
  - macOS: `brew install mpv`
  - Linux: `sudo apt install mpv`

### 开发运行
```bash
git clone https://github.com/cnsunsz/open-vidhub.git
cd open-vidhub
npm install
npm run dev
```

### 生产构建与打包
```bash
# 类型检查与单元测试
npm run typecheck
npm test

# 构建并本地启动
npm run start

# 打包安装包
npm run dist:win    # Windows (.exe / portable)
npm run dist:mac    # macOS (.dmg)
npm run dist:linux  # Linux (.AppImage)
```

---

## 架构概览

```text
open-vidhub/
├── src/
│   ├── shared/                 # 跨进程共享类型、视频/字幕工具
│   ├── preload/                # 严格 contextIsolation 的 IPC 桥接
│   ├── main/
│   │   ├── index.ts            # Electron 主进程与 IPC 路由
│   │   ├── store.ts            # 原子 JSON 本地数据库（数据源/媒体库/进度/配置）
│   │   ├── stream-proxy.ts     # 本地 HTTP Range 流媒体 + 字幕转码 + 图片防盗链缓存代理
│   │   ├── mpv-launcher.ts     # mpv 自动探测与 IPC 进度同步器
│   │   ├── scanner.ts          # 多源递归扫描与同目录 NFO/海报/字幕配对
│   │   ├── providers/          # 可插拔数据源：光鸭云盘 / 123 WebDAV / Emby / 本地
│   │   └── metadata/           # 文件名解析器 / NFO 解析器 / TMDB·Bangumi·豆瓣刮削器
│   └── renderer/               # React + Tailwind 暗色影院风海报墙 UI 与播放器
└── tests/                      # Vitest 单元测试
```

---

## 隐私与开源安全说明
- 本项目完全开源，**不包含任何硬编码个人账号、Token 或私人 API Key**。
- 您的光鸭 OAuth 令牌、WebDAV 应用密码、Emby Token 和 TMDB API Key 均仅保存在本机应用数据目录中。

## License

[MIT License](./LICENSE)
