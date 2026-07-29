import Fastify from "fastify";
import { registerRoutes } from "./routes.js";
import { waitForValkey } from "./valkey.js";

const app = Fastify({ logger: true });
const port = Number(process.env.PORT ?? 3003);

await waitForValkey(60000).catch((e) => {
  app.log.warn({ err: e }, "valkey wait finished with warning");
});
await registerRoutes(app);

await app.listen({ port, host: "0.0.0.0" });
