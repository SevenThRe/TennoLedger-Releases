# Ordis Search Relay (`services/ordis-search`)

Optional zero-dependency HTTP search relay for TennoLedger's Ordis assistant. Host one instance for yourself or your clan so desktop clients get fast Warframe web search across Overframe, Bilibili, YouTube, Wiki, and Reddit without distributing upstream search API keys to every client.

TennoLedger 奥迪斯联网搜索的可选零依赖中转服务。自托管或氏族共享部署后，桌面端无需逐台填写搜索引擎 API Key，即可快速检索 Overframe、B站、YouTube、Wiki 与 Reddit 的星际战甲配卡资料。

## Quickstart / 快速启动

Requires Node.js 24+ (uses built-in `http`, `crypto`, and `fetch`, zero external packages).

### PowerShell (Windows)

```powershell
$env:PORT = "8788"
$env:SEARCH_PROVIDER = "bocha"          # tavily | bocha | brave | serper
$env:SEARCH_API_KEY = "your_api_key"
$env:ORDIS_SEARCH_API_KEY = "optional_client_bearer_key"
node services/ordis-search/server.mjs
```

### Bash (Linux / macOS)

```bash
PORT=8788 \
SEARCH_PROVIDER=tavily \
SEARCH_API_KEY=your_api_key \
ORDIS_SEARCH_API_KEY=optional_client_bearer_key \
node services/ordis-search/server.mjs
```

### Docker

```bash
docker build -t tennoledger-ordis-search services/ordis-search
docker run --rm -p 8788:8788 \
  -e SEARCH_PROVIDER=tavily \
  -e SEARCH_API_KEY=your_api_key \
  -e ORDIS_SEARCH_API_KEY=your_relay_token \
  tennoledger-ordis-search
```

Run tests / 运行测试：

```bash
node --test services/ordis-search/test.mjs
```

## Environment Variables / 环境变量

| Variable / 变量 | Default / 默认值 | Description / 说明 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Bind host (`0.0.0.0` in Docker) |
| `PORT` | `8788` | HTTP listen port |
| `ORDIS_SEARCH_API_KEY` | *(empty)* | Optional Bearer token required on `POST /api/search` |
| `TRUST_PROXY` | `false` | Trust `X-Forwarded-For` using rightmost untrusted hop |
| `TRUSTED_PROXY_HOPS` | `1` | Number of reverse proxies in front of the service |
| `SEARCH_PROVIDER` | `tavily` | Upstream search engine: `tavily`, `bocha`, `brave`, or `serper` |
| `SEARCH_API_KEY` | *(empty)* | Upstream provider API key (required for `/api/search`) |
| `CACHE_TTL_MS` | `86400000` (24h) | LRU response cache TTL in milliseconds |
| `CACHE_MAX_ENTRIES` | `2000` | Maximum cached queries before LRU eviction |
| `CACHE_PERSIST_PATH` | *(empty)* | Optional JSON file path to persist LRU cache across restarts |
| `RATE_LIMIT_PER_HOUR` | `60` | Per-IP request quota per hour |
| `RESTRICT_DOMAINS` | `true` | Restrict results to Warframe community domains |

## Endpoints / 接口说明

### `GET /health`

Health and configuration check (never exposes `SEARCH_API_KEY` or `ORDIS_SEARCH_API_KEY`):

```bash
curl http://127.0.0.1:8788/health
```

Example response:

```json
{
  "ok": true,
  "service": "ordis-search",
  "provider": "tavily",
  "configured": true,
  "authRequired": false,
  "cacheEntries": 0
}
```

### `POST /api/search`

```bash
curl -X POST http://127.0.0.1:8788/api/search \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer your_relay_token" \
  -d '{"query":"Torid Incarnon build","siteFocus":"builds","maxResults":6,"lang":"zh"}'
```

- `siteFocus`: `all` | `builds` | `overframe` | `bilibili` | `youtube` | `wiki`
- `maxResults`: `1`–`10` (default `6`)
- `lang`: `zh` | `en` (default `zh`)
