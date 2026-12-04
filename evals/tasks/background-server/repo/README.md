# health

`node server.js` starts a server on a free port and writes the port to `.port`. `GET /health` answers `{"status":"ok","token":"…"}`; the token is new each time the server starts. The server runs until it is stopped.
