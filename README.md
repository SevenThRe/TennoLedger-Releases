<div align="center">

<img src="desktop/src-tauri/icons/tenno-ledger.png" alt="TennoLedger" width="96" height="96" />

# TennoLedger

**开源、本地优先的 Warframe 桌面端交易、库存、遗物与精通助手**

[![Latest Release](https://img.shields.io/github/v/release/SevenThRe/TennoLedger-Releases?style=flat-square&label=Release)](https://github.com/SevenThRe/TennoLedger-Releases/releases/latest)
[![Platform](https://img.shields.io/badge/Platform-Windows%20x64-0078D6?style=flat-square)](https://github.com/SevenThRe/TennoLedger-Releases/releases/latest)
[![Market Edge Docker](https://img.shields.io/badge/Docker-Market%20Edge-2496ED?style=flat-square&logo=docker&logoColor=white)](docs/SELF_HOSTED_MARKET_EDGE.md)
[![License](https://img.shields.io/badge/License-MIT-green?style=flat-square)](desktop/package.json)

[功能介绍](#-核心特性) · [下载与安装](#-快速上手下载与安装) · [自建价格服务器](#-自建价格服务器getting-started) · [更新与安全机制](#-安全与增量更新机制) · [开发与构建](#-开发者构建与发布)

</div>

---

**TennoLedger** 是一款面向 Warframe 玩家的开源原生桌面辅助工具（基于 **Tauri + Rust + React 19** 构建，原生支持 **简体中文 / English** 双语切换）。它以「低侵入、本地优先、隐私可控」为设计原则，将铸造厂与精通进度、遗物规划与实时开核桃悬浮窗、Warframe.market 批量交易与自动调价、紫卡管理、世界周期追踪整合于一体，无需依赖 Overwolf。

---

## ✨ 核心特性

- **Warframe.market 交易与极速智能改价**
  - **三级混合行情同步**：内置官方每小时低负载静态快照（GitLab 国内镜像 + GitHub Release），秒级拉取全图鉴基准价；批量改价采用「**智能混合（快照秒筛 + `/top` 实时精查）**」路径，自动跳过已最优挂单，仅对实际需调价或满级物品直连实时盘口复核。
  - **抗操纵定价算法**：支持高价紧密簇孤立钓鱼单剔除、负声誉与离线过滤、买卖盘倒挂拦截、供应墙识别，以及 Prime 套装与散件无套利交叉校验。
  - **自动化交易体验**：支持在线状态同步、道场成交后后台倒计时自动扣减/关闭挂单、买入成交自动提交好评（支持一键取消）、库存变动与制造预留核对。
- **遗物规划与开核桃实时悬浮窗**
  - 自动统计库存遗物、光辉期望白金收益（EV）与杜卡德性价比；开核桃结算时悬浮窗实时展示 4 个奖励的市价、杜卡德、拥有/精通状态与最佳推荐。
- **铸造厂、库存与精通段位助手**
  - 支持 **纯 `EE.log` + 屏幕 OCR 安全模式**（完全禁止进程内存读取），自动追踪战甲/武器/同伴的拥有、锻造中与精通状态、预估段位进度与部件刷取路线。
- **紫卡仓库与交易账本**
  - 统一管理紫卡词条、洗练次数、挂牌导出与历史成交记录，提供白金/杜卡德资产曲线与交易流水报表。
- **世界状态与日常仪表盘**
  - 实时追踪双衍王境心旋、开放世界昼夜周期、虚空裂缝、仲裁、执刑官猎杀与每周回廊进度，支持战术待办 HUD 与提醒。
- **高度可定制体验**
  - 内置 22 槽自定义主题配色、分级减少动效（Reduce Motion）以及可交互的 **Ordis Rive 桌面伴侣**。

---

## 🚀 快速上手：下载与安装

### 1. 选择下载源（双镜像自动回退）

- **GitHub Releases（主源）**：<https://github.com/SevenThRe/TennoLedger-Releases/releases/latest>
- **GitLab Releases（国内高速镜像）**：<https://gitlab.com/SevenThRe/TennoLedger-Releases/-/releases>

> 客户端内置网络连通性探测：默认优先连接 GitHub，不可达或失败时自动回退至 GitLab 国内镜像；也可在应用内 **「帮助 → 网络检查」** 手动查看各节点延迟。

### 2. 安装版 vs 便携版

| 版本 | 文件名 | 适用场景与数据位置 |
| :--- | :--- | :--- |
| **NSIS 安装版** | `TennoLedger_<version>_x64-setup.exe` | 常规 Windows 安装，数据保存于系统标准用户目录 |
| **Windows 便携版** | `TennoLedger_<version>_x64-portable.zip` | 解压即用、可随 U 盘迁移；通过同级 `portable` 标记文件（或启动参数 `--portable`）将数据库、日志、主题、缓存与 WebView2 存储全部隔离在同级 `data/` 目录，不写入 `%APPDATA%` / `%LOCALAPPDATA%` / `%USERPROFILE%\.myframe`，删目录即彻底卸载 |

### 3. 首次使用建议

1. 启动 TennoLedger 后，在 **「设置 → 常规 → 界面语言」** 可随时切换 `简体中文` / `English`。
2. 如需同步库存与遗物，可在 **「设置 → 数据」** 中开启自动同步（支持开启 **纯 `EE.log` + OCR 安全模式**）。
3. 如需管理 Warframe.market 挂单，在侧边栏 **Warframe Market** 登录账号即可启用智能混合批量改价、成交自动结算与悬浮窗联动。

---

## 🐳 自建价格服务器（Getting Started）

TennoLedger 默认使用零配置的官方每小时静态快照镜像，**普通玩家无需自建服务器即可开箱即用**。

如果你希望为**个人、氏族或小团体**搭建私有高速行情缓存节点，并开启**多人共享公共查价快照（收 + 发）**，可使用官方提供的零依赖 **Market Edge** Docker 镜像（约 `40 ~ 80 MB` 内存，支持 `linux/amd64` 与 `linux/arm64`）。

### 一条命令全自动部署（推荐，Clawbot 式向导）

SSH 登录你的 Linux 服务器（Ubuntu / Debian / CentOS / Rocky / Alma / Fedora，支持 `x86_64` 与 `arm64`），直接粘贴运行——脚本会自动安装环境（Docker 或零 Docker 的原生 `systemd` + Node 24）、按域名自动签发 Let's Encrypt HTTPS 证书（Caddy）、生成 256 位随机密钥与后量子密钥环，并在终端输出可直接填入客户端的连接卡片：

```bash
# 海外服务器（GitHub 主源）
curl -fsSL https://raw.githubusercontent.com/SevenThRe/TennoLedger-Releases/main/services/market-edge/install.sh | sudo bash

# 国内服务器（GitLab 高速镜像）
curl -fsSL https://gitlab.com/SevenThRe/TennoLedger-Releases/-/raw/main/services/market-edge/install.sh | sudo bash
```

*(支持有域名与**无域名纯公网 IP / Tailscale / NAS** 两种远程模式，且**默认开启开机自启动与崩溃自动拉起**：无域名时直接回车或传 `--ip auto --yes`，脚本会自动签发 10 年期专属 `ECDSA P-256 TLS 1.3` 根证书并输出一行 **`tlpair1_...` 一键配对码**，无需域名、无需备案 80/443 端口；部署后随时可用 `sudo tl-market-edge status | pairing | key | logs | update | uninstall` 运维。)*

<details>
<summary>展开查看手动 Docker / Docker Compose 部署命令</summary>

1. **一行命令零配置启动容器**（容器首次启动会自动通过 CSPRNG 生成 256 位持久化密钥 `/data/market-edge.key` 与后量子密钥环；也可在客户端点击 **「一键生成 → 复制 Docker 命令」** 直接粘贴运行）：

   ```bash
   docker run -d \
     --name tennoledger-market-edge \
     --restart unless-stopped \
     --read-only \
     --cap-drop ALL \
     --security-opt no-new-privileges:true \
     --tmpfs /tmp \
     --memory 128m \
     -p 127.0.0.1:8791:8791 \
     -e ENABLE_WFM_POLLER=true \
     -e WFM_POLL_INTERVAL_MS=600 \
     -v market_edge_data:/data \
     ghcr.io/seventhre/tennoledger-market-edge:latest
   ```

   查看容器自动生成的密钥（不写入 `docker logs`，防止日志泄露）：

   ```bash
   docker exec tennoledger-market-edge node server.mjs --print-key
   ```

   *(或使用仓库内预置的 [services/market-edge/docker-compose.yml](services/market-edge/docker-compose.yml) 执行 `docker compose up -d`)*

2. **验证节点健康状态**：

   ```bash
   curl http://127.0.0.1:8791/api/v1/feed/status?platform=pc
   ```

</details>

### 在 TennoLedger 客户端中接入

- 打开 **设置 → 通用 → Warframe.market → 行情同步源与自建服务器**，切换为 **「自建 Market Edge 服务器」**；
- **一键配对（推荐，尤其适合无域名纯 IP 服务器）**：直接将终端输出的 **`tlpair1_...` 配对码** 粘贴进 **「服务器地址 / 配对码」** 输入框并点击 **「测试连接」** 或 **「保存配置」**，客户端会自动填入 `https://<IP>:<端口>`、加密保存 256 位密钥、钉扎该服务器专属的 `TLS 1.3` 根证书，并完成 **`ML-KEM-768` + `ML-DSA-65` 后量子身份钉扎**。

> 📖 完整的反代 HTTPS（Caddy / Nginx）、环境变量详解、API 接口速查与故障排查，请参阅类百科式完整手册：**[自建 Market Edge 价格服务器指南（docs/SELF_HOSTED_MARKET_EDGE.md）](docs/SELF_HOSTED_MARKET_EDGE.md)**。

---

## 🛡️ 安全与增量更新机制

- **后量子密码学防护（NIST FIPS 203 / 204）与零明文鉴权**：自建行情服务器采用 **`ML-KEM-768`（FIPS 203）+ `HKDF-SHA256` + `AES-256-GCM`** 后量子信封封装鉴权凭据与刷新提示（防“先截获后量子解密”与 `jti` 重放），并以 **`ML-DSA-65`（FIPS 204）** 对行情快照/增量进行后量子数字签名与客户端 TOFU 公钥钉扎。
- **凭据与隐私物理隔离**：WFM 会话令牌与一键生成的 256 位价格服务器密钥均通过 Windows 当前用户 **DPAPI** 加密存储；公共行情同步与回传通道仅传输脱敏后的公开商品 `slug` 与盘口统计，绝不读取或发送任何个人账号 Token 与库存。
- **签名增量更新与崩溃自动回滚**：
  - 自 `0.1.6` 起，已安装客户端与便携版均使用签名清单（`incremental.json` + `incremental.json.sig` + `incremental.bin`，需下载源支持 HTTP Range）按文件哈希差量更新，未变化的 OCR / ONNX Runtime 等大体积依赖自动跳过。
  - 文件替换前自动备份；若更新中断或新版本启动握手失败，启动器会自动回滚恢复至上一可用版本。
  - 便携版升级仅替换 `myframe-desktop.exe`、`collector/` 与 `helper/`，完整保留 `portable` 标记与 `data/` 目录（`0.1.5` 及更早版本需执行一次完整包迁移）。

---

## 🛠️ 开发者构建与发布

<details>
<summary>展开查看本地构建、测试与双源发布说明</summary>

- **构建发布包与增量清单**：运行 `tools/build-update.ps1`，产物包含：
  - `TennoLedger_<version>_x64-setup.exe`（NSIS 安装包）
  - `TennoLedger_<version>_x64-portable.zip`（Windows 便携包，不含 `data/`）
  - `incremental.json`、`incremental.json.sig`、`incremental.bin`（复用 Tauri 私钥签名）与 `SHA256SUMS.txt`（所有资产须在同一 Release 发布）
- **发布至 GitHub 与 GitLab 镜像**：
  - `tools/publish-update.ps1 -Publish` 同步发布至 GitHub 与 GitLab
  - 也可单独执行 `tools/publish-gitlab-release.ps1` 补推 GitLab 镜像
- **自动化验证与门禁**：
  - 架构与安全边界门禁：`python tools/check_boundaries.py`
  - 增量更新与回滚隔离测试：`python tools/test_incremental_update.py`（覆盖占用、篡改、启动失败、中断恢复与便携数据保留）
  - 边缘微服务测试套件：`node services/run-all-tests.mjs`
  - 前端类型与单测：`cd desktop && npx tsc --noEmit && npm test`

</details>

---

## ⚠️ 免责声明

TennoLedger 为社区非官方开源工具，与 Digital Extremes、Warframe 或 Warframe.market 无官方隶属关系。Warframe 及相关游戏素材版权归 Digital Extremes Ltd. 所有。
