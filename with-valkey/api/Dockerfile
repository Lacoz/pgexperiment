FROM node:22-alpine
WORKDIR /app
COPY shared /app/shared
RUN cd /app/shared && npm install
COPY with-valkey/api /app/with-valkey/api
WORKDIR /app/with-valkey/api
RUN npm install
EXPOSE 3003
CMD ["npm", "start"]
