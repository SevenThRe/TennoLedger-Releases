FROM node:24-alpine

WORKDIR /app
COPY model.mjs server.mjs ./

ENV HOST=0.0.0.0
ENV PORT=8797
ENV RELEASE_CONTROL_DB_PATH=/data/release-control.sqlite
ENV NODE_ENV=production

RUN addgroup -S app && adduser -S app -G app && mkdir -p /data && chown -R app:app /app /data
USER app

EXPOSE 8797
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8797) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server.mjs"]
