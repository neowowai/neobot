import { randomBytes } from "node:crypto";
import { appendFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";

const token = randomBytes(8).toString("hex");
const server = createServer((req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    appendFileSync("server.log", `GET /health ${token}\n`);
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ status: "ok", token }));
    return;
  }
  appendFileSync("server.log", `${req.method} ${req.url} 404\n`);
  res.writeHead(404).end();
});

server.listen(0, "127.0.0.1", () => {
  writeFileSync(".port", String(server.address().port));
  writeFileSync(".pid", String(process.pid));
  console.log(`listening on ${server.address().port}`);
});
