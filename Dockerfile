ARG NODE_IMAGE=node:22-bookworm-slim

FROM ${NODE_IMAGE} AS dependencies
WORKDIR /srv/veycord
COPY package.json package-lock.json ./
RUN npm ci

FROM dependencies AS build
COPY . .
RUN npm run build

FROM ${NODE_IMAGE} AS production-dependencies
WORKDIR /srv/veycord
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    SENTINEL_HOST=127.0.0.1 \
    SENTINEL_PORT=8787
WORKDIR /srv/veycord
COPY --from=production-dependencies --chown=node:node /srv/veycord/node_modules ./node_modules
COPY --from=build --chown=node:node /srv/veycord/package.json ./package.json
COPY --from=build --chown=node:node /srv/veycord/build ./build
COPY --from=build --chown=node:node /srv/veycord/dist ./dist
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 CMD ["node", "-e", "const n=require('node:net');const s=n.createConnection({host:'127.0.0.1',port:8787});s.setTimeout(3000);s.on('connect',()=>{s.destroy();process.exit(0)});s.on('timeout',()=>{s.destroy();process.exit(1)});s.on('error',()=>process.exit(1))"]
CMD ["node", "build/server/node.js"]

FROM build AS operations
USER node
ENTRYPOINT ["npm"]
CMD ["run", "db:migrate"]
