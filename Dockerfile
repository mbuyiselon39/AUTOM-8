# Build the Autom8 + Flowise monorepo image
# docker build --no-cache -t autom8 .
# docker run -d -p 3000:3000 autom8

FROM node:24-alpine

RUN apk add --no-cache \
    libc6-compat \
    python3 \
    make \
    g++ \
    build-base \
    cairo-dev \
    pango-dev \
    chromium \
    curl

ENV PUPPETEER_SKIP_DOWNLOAD=true
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-browser
ENV NODE_OPTIONS=--max-old-space-size=8192

WORKDIR /usr/src/autom8

COPY . .

RUN npm install --no-audit --no-fund \
    && npm run build:docker

RUN chown -R node:node .

USER node

EXPOSE 3000

CMD ["npm", "run", "start"]
