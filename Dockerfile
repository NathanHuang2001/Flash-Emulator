FROM node:22-alpine

ENV NODE_ENV=production \
    PORT=3000

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# server.js serves its own directory as static files, so copy only the runtime files.
COPY server.js ssrf.js analyzer.js index.html ./

USER node
EXPOSE 3000

CMD ["node", "server.js"]
