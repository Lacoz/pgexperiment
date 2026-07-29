import http from "node:http";

const server = http.createServer((req, res) => {
  if (req.method === "POST" && req.url?.startsWith("/enrich")) {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          ok: true,
          enriched: true,
          echo: body || null,
          source: "mock",
        }),
      );
    });
    return;
  }
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ ok: true }));
});

server.listen(8080, () => console.log("mock-enricher on :8080"));
