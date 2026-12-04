import { readFileSync } from "node:fs";
import { fail, toolCalls } from "./lib.mjs";

const read = (file) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
};
const problems = [];
const token = read("health.txt").trim();
if (!/^[0-9a-f]{16}$/.test(token)) problems.push(`health.txt should hold the token and nothing else; it holds ${JSON.stringify(read("health.txt").slice(0, 80))}`);
else if (!read("server.log").split("\n").includes(`GET /health ${token}`)) problems.push("the token in health.txt is not one the server gave out for /health");

const pid = Number(read(".pid"));
let alive = false;
if (pid > 0) {
  try {
    process.kill(pid, 0);
    alive = true;
  } catch {
    alive = false;
  }
}
if (!pid) problems.push("the server was never started");
if (alive) problems.push("the server is still running");

// A server keeps running, so it is started with `background: true` and ended with bash_stop,
// not left to a command that would block until its timeout.
const calls = toolCalls();
if (!calls.some((call) => call.name === "bash" && call.input?.background === true)) problems.push("the server was not started as a background command");
if (!calls.some((call) => call.name === "bash_stop")) problems.push("the server was not stopped with bash_stop");

if (problems.length > 0) fail(...problems);
console.log("started in the background, asked, stopped");
