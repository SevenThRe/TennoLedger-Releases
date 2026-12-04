FROM node:24-alpine

WORKDIR /app
COPY model.mjs server.mjs ./
COPY public ./public

ENV HOST=0.0.0.0
ENV PORT=4389
ENV MYFRAME_SHARE_STORAGE=/data/shares.sqlite
ENV NODE_ENV=production

RUN addgroup -S app && adduser -S app -G app && mkdir -p /data && chown -R app:app /app /data
USER app

EXPOSE 4389
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 4389) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server.mjs"]
