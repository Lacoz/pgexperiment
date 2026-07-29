FROM node:22-alpine
WORKDIR /app
COPY shared /app/shared
COPY with-aws-serverless/package.json /app/with-aws-serverless/
COPY with-aws-serverless/tsconfig.json /app/with-aws-serverless/
COPY with-aws-serverless/src /app/with-aws-serverless/src
WORKDIR /app/with-aws-serverless
RUN npm install
EXPOSE 3004
CMD ["npm", "start"]
