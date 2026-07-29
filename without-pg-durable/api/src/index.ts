import Fastify from "fastify";
import { registerRoutes } from "./routes.js";

const app = Fastify({ logger: true });
const port = Number(process.env.PORT ?? 3002);

await registerRoutes(app);
await app.listen({ port, host: "0.0.0.0" });
