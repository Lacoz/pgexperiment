FROM node:22-alpine
WORKDIR /app
COPY shared /app/shared
RUN cd /app/shared && npm install
COPY with-valkey/worker /app/with-valkey/worker
WORKDIR /app/with-valkey/worker
RUN npm install
CMD ["npm", "start"]
