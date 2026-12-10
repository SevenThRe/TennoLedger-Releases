FROM node:24-alpine

LABEL org.opencontainers.image.title="TennoLedger Market Edge"
LABEL org.opencontainers.image.description="Self-hosted Warframe.market price cache, incremental delta feed, and clan observation aggregator for TennoLedger"
LABEL org.opencontainers.image.source="https://github.com/SevenThRe/TennoLedger-Releases"
LABEL org.opencontainers.image.licenses="MIT"

WORKDIR /app
COPY model.mjs server.mjs ./

ENV HOST=0.0.0.0
ENV PORT=8791
ENV MARKET_DB_PATH=/data/market-edge.sqlite
ENV NODE_ENV=production
ENV ENABLE_WFM_POLLER=false
ENV WFM_POLL_INTERVAL_MS=600
ENV TRUST_PROXY=false

RUN addgroup -S app && adduser -S app -G app && mkdir -p /data && chown -R app:app /app /data
USER app

EXPOSE 8791
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "const p=process.env.PORT||8791;if(process.env.MARKET_TLS_CERT_FILE){import('node:https').then(h=>h.get({hostname:'127.0.0.1',port:p,path:'/health',rejectUnauthorized:false},r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1)));}else{fetch('http://127.0.0.1:'+p+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1));}"

CMD ["node", "server.mjs"]
