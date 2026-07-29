import Fastify from "fastify";
import { handleRequest } from "./lib/router.js";

const app = Fastify({ logger: true });
const port = Number(process.env.PORT ?? 3004);

app.all("/*", async (req, reply) => {
  const path = req.url.split("?")[0] || "/";
  const rawBody =
    req.body === undefined || req.body === null
      ? undefined
      : typeof req.body === "string"
        ? req.body
        : JSON.stringify(req.body);
  const result = await handleRequest(req.method, path, rawBody);
  return reply.code(result.statusCode).send(result.body);
});

await app.listen({ port, host: "0.0.0.0" });
