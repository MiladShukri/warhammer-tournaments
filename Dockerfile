FROM node:22-slim

ENV NODE_ENV=production \
    PORT=3000 \
    DATABASE_PATH=/data/tournaments.db

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src
COPY public ./public

RUN mkdir /data && chown node:node /data
VOLUME /data
USER node

EXPOSE 3000
CMD ["node", "src/server.ts"]
