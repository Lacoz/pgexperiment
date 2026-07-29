FROM node:22-alpine
WORKDIR /app
COPY without-pg-durable/worker /app/without-pg-durable/worker
WORKDIR /app/without-pg-durable/worker
RUN npm install
CMD ["npm", "start"]
