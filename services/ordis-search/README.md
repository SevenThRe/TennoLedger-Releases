# Ordis Search Relay (`services/ordis-search`)

Optional zero-dependency HTTP search relay for TennoLedger's Ordis assistant. Host one instance for yourself or your clan so desktop clients get fast Warframe web search across Overframe, Bilibili, YouTube, Wiki, and Reddit without distributing upstream search API keys to every client.

TennoLedger 奥迪斯联网搜索的可选零依赖中转服务。自托管或氏族共享部署后，桌面端无需逐台填写搜索引擎 API Key，即可快速检索 Overframe、B站、YouTube、Wiki 与 Reddit 的星际战甲配卡资料。

## Quickstart / 快速启动

Requires Node.js 18+ (uses built-in `http` and `fetch`, no `npm install` needed).

需要 Node.js 18+（仅使用内置 `http` 与 `fetch`，无需安装任何依赖）。

### PowerShell (Windows)

```powershell
$env:PORT = "8788"
$env:SEARCH_PROVIDER = "bocha"          # tavily | bocha | brave | serper
$env:SEARCH_API_KEY = "your_api_key"
node services/ordis-search/server.mjs
```

### Bash (Linux / macOS)

```bash
PORT=8788 \
SEARCH_PROVIDER=tavily \
SEARCH_API_KEY=your_api_key \
node services/ordis-search/server.mjs
```

Run unit tests / 运行单元测试：

```bash
node --test services/ordis-search/test.mjs
```

## Environment Variables / 环境变量

| Variable / 变量 | Default / 默认值 | Description / 说明 |
| --- | --- | --- |
| `PORT` | `8788` | HTTP listen port / 服务监听端口 |
| `SEARCH_PROVIDER` | `tavily` | Upstream search engine: `tavily`, `bocha`, `brave`, or `serper` / 上游搜索引擎 |
| `SEARCH_API_KEY` | *(empty)* | Upstream provider API key (required for `/api/search`) / 上游搜索 API Key |
| `CACHE_TTL_MS` | `86400000` (24h) | In-memory response cache TTL in milliseconds / 内存缓存时长（毫秒） |
| `RATE_LIMIT_PER_HOUR` | `60` | Per-IP request quota per hour / 单 IP 每小时请求上限 |
| `RESTRICT_DOMAINS` | `true` | Restrict results to Warframe community domains (`overframe.gg`, `bilibili.com`, `youtube.com`, `wiki.warframe.com`, `warframe.huijiwiki.com`, `reddit.com`, `forums.warframe.com`, `warframe.market`). Set `false` to disable / 是否仅保留 Warframe 社区白名单域名 |

## Endpoints / 接口说明

### `GET /health`

Health and configuration check (never exposes `SEARCH_API_KEY`).

健康检查接口（不会泄露密钥）：

```bash
curl http://127.0.0.1:8788/health
```

Example response / 返回示例：

```json
{[pre-dist-acceptance.md](../../.agents/rules/pre-dist-acceptance.md)
  "ok": true,
  "service": "ordis-search",
  "provider": "tavily",
  "configured": true
}
```

### `POST /api/search`

```bash
curl -X POST http://127.0.0.1:8788/api/search \
  -H "Content-Type: application/json" \
  -d '{"query":"Torid Incarnon build","siteFocus":"builds","maxResults":6,"lang":"zh"}'
```

- `siteFocus`: `all` | `builds` | `overframe` | `bilibili` | `youtube` | `wiki`
- `maxResults`: `1`–`10` (default `6`)
- `lang`: `zh` | `en` (default `zh`)

## TennoLedger Settings Configuration / 在 TennoLedger 中配置

1. Open TennoLedger and go to **Settings → Ordis (奥迪斯设置) → Web Search (联网搜索)**.
2. Ensure **Web Search (联网搜索)** is enabled.
3. Enter your relay base URL in **Search Relay URL (搜索中转地址)**, for example:
   - Localhost: `http://127.0.0.1:8788`
   - Self-hosted HTTPS domain: `https://search.your-domain.example`
4. Click **Test Connectivity (测试连通性)**. When `relay` reports OK, Ordis prioritizes your relay automatically and falls back to built-in zero-key public sources if the relay is unreachable.

1. 打开 TennoLedger，进入 **设置 → 奥迪斯设置 → 联网搜索**。
2. 确认已开启 **联网搜索** 开关。
3. 在 **搜索中转地址（Relay URL）** 填入你的服务地址（例如 `http://127.0.0.1:8788` 或自托管 HTTPS 域名，无需加 `/api/search` 后缀，客户端会自动补全）。
4. 点击 **测试连通性**；中转正常时奥迪斯会优先走中转，中转不可达时自动降级为内置免 Key 公开源。
