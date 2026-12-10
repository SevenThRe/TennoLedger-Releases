# TennoLedger Market Edge — 自建价格服务器指南（Getting Started）

> **摘要**：**TennoLedger Market Edge** 是面向个人、氏族或社区的轻量级自托管 Warframe.market 行情缓存与双向聚合节点。它基于 Node.js 24 内置模块（零第三方 npm 依赖）与 SQLite WAL 模式运行，可将客户端全量查价从分钟级缩短至百毫秒级，并支持氏族成员共享脱敏公共盘口缓存。

| 概览信息（Infobox） | 参数 |
| :--- | :--- |
| **镜像地址（GHCR）** | `ghcr.io/seventhre/tennoledger-market-edge:latest` |
| **支持架构** | `linux/amd64`、`linux/arm64`（兼容 x86 服务器、群晖/绿联 NAS、树莓派） |
| **默认端口** | `8791/tcp` |
| **运行时依赖** | Node.js 24（内置 `node:sqlite`，零外部数据库） |
| **资源占用** | 约 `40 ~ 80 MB` 内存，`< 50 MB` 磁盘空间 |
| **持久化目录** | `/data`（SQLite 数据库 `market-edge.sqlite`、自动生成的 `market-edge.key` 与后量子密钥环 `market-edge-pqc.json`） |
| **密码学防护** | **NIST 后量子加密**：`ML-KEM-768`（FIPS 203）+ `AES-256-GCM` 零明文信封鉴权（抗先截获后量子解密）+ `ML-DSA-65`（FIPS 204）行情签名与客户端 TOFU 公钥钉扎 |
| **隐私边界** | 仅收发公开商品 `slug` 与匿名化盘口摘要；**绝不接收或存储任何 WFM 账号 Token 或个人库存** |

---

## 目录（Contents）

1. [工作原理与适用场景](#1-工作原理与适用场景)
2. [环境准备](#2-环境准备)
3. [快速部署（4 种方式）](#3-快速部署零手写密钥4-种方式)
   - [方式 0：一条命令全自动部署脚本（推荐，自动配环境 + HTTPS + 密钥）](#方式-0一条命令全自动部署脚本推荐)
   - [方式 A：Docker 一行命令（零配置自动生成密钥）](#方式-adocker-一行命令零配置自动生成密钥)
   - [方式 B：Docker Compose（推荐生产 / NAS）](#方式-bdocker-compose推荐生产--nas)
   - [方式 C：本地源码直接运行](#方式-c本地源码直接运行)
4. [公网 HTTPS 反向代理配置](#4-公网-https-反向代理配置)
5. [在 TennoLedger 客户端中接入](#5-在-tennoledger-客户端中接入)
6. [环境变量完整参考](#6-环境变量完整参考)
7. [HTTP 接口速查表](#7-http-接口速查表)
8. [常见问题排查（FAQ）](#8-常见问题排查faq)

---

## 1. 工作原理与适用场景

TennoLedger 客户端默认已内置**官方每小时静态快照镜像**（GitLab 国内镜像 + GitHub Release），普通玩家零配置即可秒速加载全图鉴基准价。当你希望获得以下进阶体验时，适合自建 **Market Edge** 服务器：

- **氏族 / 小团体多人共享缓存（收 + 发）**：10 位成员各自正常查价、改价直连 WFM `/top` 后，客户端可将脱敏后的纯公共盘口异步回传给自建服；所有人自动共享最新增量行情（`/api/v1/feed/delta`，单次仅 3~8 KB），大幅降低个人 IP 触发 WFM `429` 限流的概率。
- **自定义温和后台采集**：开启 `ENABLE_WFM_POLLER=true` 后，服务端按热度分层（Tier 0/1/2）与价格波动自适应退避轮询，价格稳定时自动拉长间隔，对 WFM 负载极低。
- **局域网 NAS / 私有部署**：支持在家庭局域网 NAS（如 `http://192.168.1.50:8791`）或公网 HTTPS 域名下运行；即使自建服临时维护停机，客户端也会自动无感回退到官方静态镜像。

---

## 2. 环境准备

- **使用 Docker（推荐）**：已安装 Docker Engine 20.10+（或群晖 Container Manager / 绿联 Docker / 极空间 Docker）。
- **不使用 Docker**：已安装 Node.js `>= 24.0.0`。
- **网络要求**：
  - 本机调试：可直接通过 `http://localhost:8791` 或 `http://127.0.0.1:8791` 访问。
  - 远程 / 局域网部署：为防止 Bearer 密钥在共享局域网明文泄露，TennoLedger 客户端强制所有非本机地址使用 **`https://`**（可通过 Caddy、Nginx 或 Cloudflare Tunnel 零成本套壳 HTTPS），并自动拦截解析到内网/云元数据地址的 DNS 重绑定域名。

---

## 3. 快速部署（零手写密钥，4 种方式）

### 方式 0：一条命令全自动部署脚本（推荐）

仓库内置了类 Clawbot 风格的全自动安装与运维脚本 [services/market-edge/install.sh](../services/market-edge/install.sh)，一条命令即可完成**环境安装（自动安装 Docker 或零 Docker 的隔离 Node 24 `systemd` 服务）→ 自动配置 Caddy 免费 Let's Encrypt HTTPS 证书 → CSPRNG 生成 256 位密钥与后量子身份钉扎指纹 → 注册 `tl-market-edge` 运维命令**：

```bash
# 交互式向导（海外服务器 / GitHub）
curl -fsSL https://raw.githubusercontent.com/SevenThRe/TennoLedger-Releases/main/services/market-edge/install.sh | sudo bash

# 交互式向导（国内服务器 / GitLab 镜像，GHCR 不通时自动回退本地源码构建）
curl -fsSL https://gitlab.com/SevenThRe/TennoLedger-Releases/-/raw/main/services/market-edge/install.sh | sudo bash
```

**常用无人值守参数示例**：

```bash
# 1. 没有域名（纯公网 IP 云服务器 / 未备案无 80·443 端口 / Tailscale / 家庭 NAS）：
#    自动探测 IP、生成专属 10 年期 ECDSA P-256 TLS 1.3 证书并输出 tlpair1_... 一键配对码！
curl -fsSL https://raw.githubusercontent.com/SevenThRe/TennoLedger-Releases/main/services/market-edge/install.sh \
  | sudo bash -s -- --ip auto --port 8791 --yes

# 2. 有域名：全自动绑定域名并通过 Caddy 签发免费 Let's Encrypt HTTPS
curl -fsSL https://raw.githubusercontent.com/SevenThRe/TennoLedger-Releases/main/services/market-edge/install.sh \
  | sudo bash -s -- --domain market.your-domain.com --yes

# 3. 低内存 LXC / OpenVZ 机器：免 Docker 原生 systemd 模式 + 无域名纯 IP 直连
curl -fsSL https://raw.githubusercontent.com/SevenThRe/TennoLedger-Releases/main/services/market-edge/install.sh \
  | sudo bash -s -- --mode systemd --ip auto --port 8791 --yes
```

**开机自启动与无人值守自愈机制（默认自动开启）**：
- **Docker 模式**：自动执行 `systemctl enable --now docker` 保障宿主机重启后 Docker 守护进程随系统自启，并为容器挂载 `restart: unless-stopped` 策略（进程崩溃或服务器断电重启均自动恢复，无需人工介入）。
- **`systemd` 模式**：自动注册 `/etc/systemd/system/tennoledger-market-edge.service`（`WantedBy=multi-user.target` + `systemctl enable`）并开启 `Restart=always`（`RestartSec=3`），任何重启或异常退出 3 秒内自动拉起。

部署完成后，脚本会注册全局管理命令 **`tl-market-edge`**：

| 运维命令 | 作用 |
| :--- | :--- |
| `sudo tl-market-edge status` | 查看运行模式、**开机自启动状态**、服务健康度与后量子公钥指纹（`pqc_...`） |
| `sudo tl-market-edge pairing` | 随时重新打印 **`tlpair1_...` 一键接入配对码**（含地址 + 密钥 + 专属钉扎 CA） |
| `sudo tl-market-edge key` | 随时重新查看客户端 256 位 `tlk_...` 原始密钥 |
| `sudo tl-market-edge logs` | 实时跟踪容器或 `systemd` 日志流 |
| `sudo tl-market-edge update` | 一键平滑拉取最新镜像 / 代码并重启 |
| `sudo tl-market-edge uninstall` | 卸载服务（保留数据卷；附加 `--purge` 彻底清空数据） |

---

若你选择手动容器或源码部署，同样**无需自己手写 32 位随机密钥**：

- **客户端一键生成（推荐）**：在 TennoLedger 客户端「设置 → 通用 → Warframe.market → 行情同步源与自建服务器」中点击 **「一键生成」**，客户端会基于操作系统 CSPRNG 生成 256 位 `tlk_...` 密钥并自动加密存入本地 DPAPI，点击 **「复制 Docker 命令」** 即可直接在服务器粘贴运行。
- **服务端零配置自动生成**：直接不传 `MARKET_CONTRIBUTE_TOKEN` 启动容器，服务端首次启动会自动在持久化目录生成 `/data/market-edge.key`（`0600` 权限）与后量子密钥环 `/data/market-edge-pqc.json`，随后执行一行命令即可取出密钥填入客户端：
  ```bash
  docker exec tennoledger-market-edge node server.mjs --print-key
  ```

### 方式 A：Docker 一行命令（零配置自动生成密钥）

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

取出容器自动生成的 256 位密钥（不会写入 `docker logs`，防止日志泄密）：

```bash
docker exec tennoledger-market-edge node server.mjs --print-key
```

验证服务是否启动成功：

```bash
curl http://127.0.0.1:8791/api/v1/feed/status?platform=pc
```

返回 `{"ok":true,"service":"market-edge","schemaVersion":2,...}` 即表示部署成功。

---

### 方式 B：Docker Compose（推荐生产 / NAS）

仓库已提供开箱即用的 [docker-compose.yml](../services/market-edge/docker-compose.yml)。在服务器新建目录并保存配置文件：

```bash
mkdir -p tennoledger-market-edge && cd tennoledger-market-edge
curl -fsSLO https://raw.githubusercontent.com/SevenThRe/TennoLedger-Releases/main/services/market-edge/docker-compose.yml
```

创建同级 `.env` 文件：

```env
PORT=8791
ENABLE_WFM_POLLER=true
WFM_POLL_INTERVAL_MS=600
MARKET_CONTRIBUTE_TOKEN=replace-with-your-secret-key
# 如需把读取快照也设为私有（仅凭密钥可见），取消下一行注释：
# MARKET_READ_TOKEN=replace-with-read-key
# 部署在 Nginx / Caddy 反向代理之后请设为 true：
TRUST_PROXY=false
```

启动服务：

```bash
docker compose up -d
docker compose logs -f --tail 50
```

如需从源码本地构建而不拉取 GHCR 镜像，可在克隆仓库后执行：

```bash
docker build -t tennoledger-market-edge services/market-edge
```

---

### 方式 C：本地源码直接运行

适合已安装 Node.js 24 的 Linux / Windows / macOS 主机：

```bash
git clone https://github.com/SevenThRe/TennoLedger-Releases.git
cd TennoLedger-Releases/services/market-edge

HOST=0.0.0.0 \
PORT=8791 \
ENABLE_WFM_POLLER=true \
MARKET_CONTRIBUTE_TOKEN=replace-with-your-secret-key \
node server.mjs
```

---

## 4. 公网 HTTPS 反向代理配置

如果通过公网域名对外提供服务，推荐前置 **Caddy**（自动申请与续期免费 Let's Encrypt 证书）或 **Nginx**，并记得在容器环境变量中设置 `TRUST_PROXY=true`。

### Caddy 示例（`Caddyfile`）

```caddyfile
market.your-domain.com {
    reverse_proxy 127.0.0.1:8791
}
```

### Nginx 示例

```nginx
server {
    listen 443 ssl http2;
    server_name market.your-domain.com;

    ssl_certificate     /etc/letsencrypt/live/market.your-domain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/market.your-domain.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:8791;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

---

## 5. 在 TennoLedger 客户端中接入

1. 打开 TennoLedger，进入 **设置（Settings） → 通用（General） → Warframe.market**。
2. 找到 **「行情同步源与自建服务器（Price feed & self-hosted server）」** 卡片。
3. 将 **基准行情来源** 切换为 **「自建 Market Edge 服务器」**。
4. 填写或一键生成配置项：
   - **服务器地址**：填入你的服务地址，例如 `https://market.your-domain.com`（本机调试可用 `http://localhost:8791`）。
   - **访问 / 上报密钥**：点击 **「一键生成」**（可直接复制预填好密钥的 `docker run` 命令去部署服务器），或粘贴服务端 `--print-key` 输出的密钥。客户端通过 Windows DPAPI 加密存储在本地 `price-feed-keys.dpapi`，并在通信时以 **`ML-KEM-768 + AES-256-GCM` 后量子信封**封装传输（绝不在 HTTP 头明文裸奔 Bearer 密钥）。
   - **延迟发送公共物品刷新提示至自建服**：按需开启（默认关闭；开启后以 45 秒窗口字典序混淆并经后量子信封加密上报公开 `slug`，触发服务端自查 WFM `/top`）。
5. 点击 **「测试连接」**：客户端会自动完成 **TOFU 后量子身份钉扎（`ML-DSA-65`）**，看到类似 `38 ms · 1,240 项 · 刷新提示已授权 · PQC` 即说明连通且后量子握手通过。
6. 点击 **「保存配置」**，客户端将立即拉取一次全量快照，随后每 3 分钟静默同步增量 `delta`。

> **自动降级保护**：若你的自建服临时维护、重启或离线，客户端不会弹窗报错卡死，会自动无缝回退至官方静态镜像与按需直连 WFM `/top`。

---

## 6. 环境变量完整参考

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `HOST` | `127.0.0.1`（Docker 内 `0.0.0.0`） | 监听地址 |
| `PORT` | `8791` | HTTP 监听端口 |
| `MARKET_DB_PATH` | `./data/market-edge.sqlite`（Docker 内 `/data/market-edge.sqlite`） | SQLite 数据库文件路径（WAL 模式） |
| `ENABLE_WFM_POLLER` | `false`（Docker 内 `true`） | 是否开启服务端自适应低负载后台轮询 |
| `WFM_POLL_INTERVAL_MS` | `600` | 轮询间隔毫秒数（下限 `380ms`，建议保持 `>= 500ms` 友好限速） |
| `MARKET_CONTRIBUTE_TOKEN` | 继承 `MARKET_ADMIN_TOKEN` | 客户端上报 `POST /api/v1/feed/observations` 的 Bearer 鉴权密钥 |
| `MARKET_READ_TOKEN` | 空（公开免密读） | 若配置，拉取快照/状态/增量均需携带相同 Bearer 密钥 |
| `MARKET_ADMIN_TOKEN` | 空 | 管理导入接口（`/api/v1/ingest/*`）鉴权密钥 |
| `ALLOW_OPEN_CONTRIBUTE` | `false` | 无密钥时是否允许匿名上报（**公网部署切勿设为 `true`**） |
| `TRUST_PROXY` | `false` | 是否信任反代传入的 `X-Forwarded-For` 以精确统计限流 IP |
| `TRUSTED_PROXY_HOPS` | `1` | 反向代理层数 |
| `RATE_LIMIT_PER_MIN` | `180` | 单 IP 每分钟最大请求数 |

---

## 7. HTTP 接口速查表

| 方法 | 路径 | 鉴权 | 说明 |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | 无 | 容器健康检查 |
| `GET` | `/api/v1/feed/pqc-keys` | 无 | 返回服务端 `ML-DSA-65` 签名公钥与绑定签名的 `ML-KEM-768` 封装公钥，供客户端零明文后量子握手与 TOFU 钉扎 |
| `GET` | `/api/v1/feed/status?platform=pc` | 可选 `X-TL-PQC-Envelope` / `READ_TOKEN` | 返回服务状态、当前 `revision`、条目数、后量子公钥元数据与权限探测 |
| `GET` | `/api/v1/feed/snapshot.json.gz?platform=pc` | 可选 `X-TL-PQC-Envelope` / `READ_TOKEN` | 返回附带 **`ML-DSA-65` 后量子签名** 的 Gzip v2 全量行情快照（支持 `ETag` / `304`） |
| `GET` | `/api/v1/feed/delta?platform=pc&since=<rev>` | 可选 `X-TL-PQC-Envelope` / `READ_TOKEN` | 返回附带 **`ML-DSA-65` 后量子签名** 的最小增量集 |
| `POST` | `/api/v1/feed/pqc-observations` | `ML-KEM-768 + AES-256-GCM` 信封 | 后量子加密 + `jti` 单次防重放通道，接收公开 `slug` 触发服务端优先向 WFM `/top` 自查 |
| `GET` | `/api/v1/items/:slug/summary` | 无 | 单物品抗操纵汇总统计 |
| `GET` | `/api/v1/items/:slug/candles?range=30d\|90d\|365d` | 无 | 单物品历史日 K 线（OHLCV） |
| `GET` | `/api/v1/arbitrage/ducats` | 无 | 流动性加权杜卡德/白金套利排行 |

---

## 8. 常见问题排查（FAQ）

- **Q：提示「行情服务器地址无效」或「解析到受限内网地址」？**
  - 为防止 Bearer 密钥在共享网络明文泄露与 DNS 重绑定 SSRF，所有非本机地址必须使用 `https://` 且不能解析到内网/回环/云元数据保留 IP；仅本机调试（`localhost` / `127.0.0.1`）允许 `http://`。
- **Q：测试连接显示「只读（Read-only）」而不是「上报已授权」？**
  - 说明服务端配置了 `MARKET_CONTRIBUTE_TOKEN`，但客户端未填写密钥或密钥不匹配。重新核对并填入一致的密钥即可；如只需单向拉取快照，只读模式也可正常加速。
- **Q：刚启动容器时 `itemCount` 为 0 是正常的吗？**
  - 正常。开启 `ENABLE_WFM_POLLER=true` 后，服务端会先拉取一次 WFM 目录并温和错峰轮询（避免冷启动瞬间打爆 WFM 限流）；若组内客户端同时开启了「共享公共查价快照」，几分钟内热门物品就会迅速填满缓存。
- **Q：如何备份或迁移服务器数据？**
  - 直接备份 Docker 卷 `/data/market-edge.sqlite`（及其 `-wal` / `-shm` 文件）即可，无需额外数据库导出工具。
