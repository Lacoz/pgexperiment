FROM node:22-alpine
WORKDIR /app
COPY shared /app/shared
COPY without-pg-durable/api /app/without-pg-durable/api
WORKDIR /app/without-pg-durable/api
RUN npm install
EXPOSE 3002
CMD ["npm", "start"]
