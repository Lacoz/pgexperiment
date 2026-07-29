import Fastify from "fastify";
import { registerRoutes } from "./routes.js";
import { waitForDurable } from "./durable.js";

const app = Fastify({ logger: true });
const port = Number(process.env.PORT ?? 3001);

await waitForDurable(60000).catch((e) => {
  app.log.warn({ err: e }, "durable worker wait finished with warning");
});
await registerRoutes(app);

await app.listen({ port, host: "0.0.0.0" });
