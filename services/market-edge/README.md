# TennoLedger Market Edge (`services/market-edge`)

Independent Warframe market aggregator eliminating `api.alecaframe.com` and `riven.market` runtime dependencies. Built with Node 24 (`node:http` + `node:sqlite` WAL mode) and zero external packages.

## Features

- **Anti-Manipulation Pricing**: Tukey IQR fence filtering discards wash-trading and price-fixing outliers before computing median, ask/bid spread, and manipulation risk.
- **OHLCV Candles**: 30d / 90d / 365d daily candlesticks from ingested WFM v2 ticks.
- **Ducat/Plat Arbitrage**: Liquidity-adjusted Ducat-per-Platinum opportunity ranker.
- **Independent Riven Valuation**: Synergy + disposition + roll-count model fused with live comparable auctions.

## API Contract

- `GET /health`
- `GET /api/v1/feed/status?platform=pc` — Self-hosted feed status, revision, item coverage, and auth capability probe.
- `GET /api/v1/feed/snapshot.json.gz?platform=pc` — Gzipped v2 full catalog quote snapshot (`ETag` / `If-None-Match` `304` supported; isomorphic with official static feed).
- `GET /api/v1/feed/delta?platform=pc&since=<rev>` — Minimal incremental quote delta since client revision.
- `POST /api/v1/feed/observations` (Bearer `MARKET_CONTRIBUTE_TOKEN`) — Crowd-contributed public WFM `/top` orderbook observations from trusted clients, recalculated and outlier-guarded server-side.
- `POST /api/v1/ingest/wfm` (Bearer `MARKET_ADMIN_TOKEN`) — Ingest WFM v2 orders and Ducat catalog metadata.
- `POST /api/v1/ingest/rivens` (Bearer `MARKET_ADMIN_TOKEN`) — Ingest Riven auction comparables.
- `GET /api/v1/items/:slug/summary` — Anti-manipulation median, ask/bid, spread, volume.
- `GET /api/v1/items/:slug/candles?range=30d|90d|365d` — Daily OHLCV candlesticks.
- `GET /api/v1/arbitrage/ducats?limit=25&minDucats=15&maxPlat=500` — Ranked Ducat arbitrage list.
- `POST /api/v1/rivens/evaluate` — Independent Riven price range & grade estimation.

## One-Liner Full-Auto Deployment (`install.sh`)

```bash
curl -fsSL https://raw.githubusercontent.com/SevenThRe/TennoLedger-Releases/main/services/market-edge/install.sh | sudo bash
```

Supports interactive wizard or unattended flags (`--domain market.example.com --yes`, `--mode docker|systemd`, `--private-read`), auto-provisions Let's Encrypt HTTPS via Caddy, bootstraps 256-bit `tlk_...` CSPRNG keys + NIST FIPS 203/204 PQC keyring (`ML-KEM-768` + `ML-DSA-65`), and installs `/usr/local/bin/tl-market-edge` (`status | key | logs | update | restart | uninstall`).

## Manual Docker Deployment

```bash
docker run -d --name tennoledger-market-edge \
  --read-only --cap-drop ALL --security-opt no-new-privileges:true --tmpfs /tmp \
  -p 127.0.0.1:8791:8791 \
  -e ENABLE_WFM_POLLER=true \
  -v market_edge_data:/data \
  ghcr.io/seventhre/tennoledger-market-edge:latest

docker exec tennoledger-market-edge node server.mjs --print-key
```
