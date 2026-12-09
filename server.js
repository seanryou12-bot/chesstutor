// 로컬 전용 정적 파일 서버. 실행: node server.js [--open]
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { exec } = require('node:child_process');

const PORT = Number(process.env.PORT) || 5173;
const URL_ = `http://localhost:${PORT}`;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
};

function openBrowser() {
  if (!process.argv.includes('--open')) return;
  const cmd = process.platform === 'win32' ? 'start ""' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  exec(`${cmd} ${URL_}`);
}

const server = http.createServer((req, res) => {
  const name = req.url.split('?')[0];
  const file = path.join(__dirname, name === '/' ? 'index.html' : name);
  const type = TYPES[path.extname(file)];
  if (!file.startsWith(__dirname + path.sep) || !type) {
    res.writeHead(404).end();
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' }).end(data);
  });
});

server.on('error', (err) => {
  if (err.code !== 'EADDRINUSE') throw err;
  console.log(`포트 ${PORT}가 이미 사용 중입니다. 이미 실행 중이라면 ${URL_} 을 여세요.`);
  openBrowser();
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`체스 도우미 실행 중: ${URL_}  (종료: Ctrl+C)`);
  openBrowser();
});
