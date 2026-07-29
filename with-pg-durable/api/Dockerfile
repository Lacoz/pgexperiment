FROM node:22-alpine
WORKDIR /app
COPY shared /app/shared
COPY with-pg-durable/api /app/with-pg-durable/api
WORKDIR /app/with-pg-durable/api
RUN npm install
EXPOSE 3001
CMD ["npm", "start"]
