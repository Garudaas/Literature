import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.PORT || 3000);
const DIST_DIR = path.resolve(process.cwd(), 'dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.wav': 'audio/wav',
  '.ico': 'image/x-icon',
};

function getLanIps() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        ips.push(net.address);
      }
    }
  }
  return ips;
}

function encodeWsText(text) {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function decodeWsFrames(buffer) {
  const frames = [];
  let offset = 0;
  while (offset + 2 <= buffer.length) {
    const first = buffer[offset];
    const second = buffer[offset + 1];
    const opcode = first & 0x0f;
    const masked = (second & 0x80) !== 0;
    let payloadLen = second & 0x7f;
    let headerLen = 2;

    if (payloadLen === 126) {
      if (offset + 4 > buffer.length) break;
      payloadLen = buffer.readUInt16BE(offset + 2);
      headerLen = 4;
    } else if (payloadLen === 127) {
      if (offset + 10 > buffer.length) break;
      payloadLen = Number(buffer.readBigUInt64BE(offset + 2));
      headerLen = 10;
    }

    const maskLen = masked ? 4 : 0;
    const totalLen = headerLen + maskLen + payloadLen;
    if (offset + totalLen > buffer.length) break;

    let payload = buffer.subarray(offset + headerLen + maskLen, offset + totalLen);
    if (masked) {
      const mask = buffer.subarray(offset + headerLen, offset + headerLen + 4);
      const unmasked = Buffer.alloc(payloadLen);
      for (let i = 0; i < payloadLen; i++) {
        unmasked[i] = payload[i] ^ mask[i % 4];
      }
      payload = unmasked;
    }

    frames.push({ opcode, payload });
    offset += totalLen;
  }
  return { frames, remaining: buffer.subarray(offset) };
}

const rooms = new Map(); // roomCode -> { host: socket, clients: Set<socket> }

function removeSocket(socket) {
  for (const [code, room] of rooms.entries()) {
    room.clients.delete(socket);
    if (room.host === socket) {
      const msg = encodeWsText(JSON.stringify({ type: 'host_closed' }));
      for (const c of room.clients) {
        try { c.write(msg); } catch {}
      }
      rooms.delete(code);
    } else if (room.clients.size === 0 && !room.host) {
      rooms.delete(code);
    }
  }
}

const server = http.createServer((req, res) => {
  const reqPath = (req.url || '/').split('?')[0];
  let filePath = path.join(DIST_DIR, reqPath === '/' ? 'index.html' : reqPath);
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(DIST_DIR, 'index.html');
  }
  if (!fs.existsSync(filePath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('dist/ not found. Run "npm run build" first.');
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return;
  }
  const accept = crypto
    .createHash('sha1')
    .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest('base64');

  socket.write(
    [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '\r\n',
    ].join('\r\n')
  );

  let buf = Buffer.alloc(0);
  socket.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    const { frames, remaining } = decodeWsFrames(buf);
    buf = remaining;

    for (const f of frames) {
      if (f.opcode === 0x8) {
        removeSocket(socket);
        socket.end();
        return;
      }
      if (f.opcode === 0x9) {
        socket.write(Buffer.from([0x8a, 0x00]));
        continue;
      }
      if (f.opcode !== 0x1) continue;

      let msg;
      try {
        msg = JSON.parse(f.payload.toString('utf8'));
      } catch {
        continue;
      }

      const code = String(msg.roomCode || '').trim().toUpperCase();
      if (msg.type === 'create_room' && code) {
        rooms.set(code, { host: socket, clients: new Set([socket]) });
        socket.write(encodeWsText(JSON.stringify({ type: 'room_created', roomCode: code })));
      } else if (msg.type === 'join_room' && code) {
        const room = rooms.get(code);
        if (!room) {
          socket.write(encodeWsText(JSON.stringify({ type: 'room_error', message: `Room ${code} not found on this Wi-Fi server.` })));
        } else {
          room.clients.add(socket);
          socket.write(encodeWsText(JSON.stringify({ type: 'room_joined', roomCode: code })));
          try {
            room.host.write(encodeWsText(JSON.stringify({ type: 'peer_joined', clientId: msg.clientId, name: msg.name })));
          } catch {}
        }
      } else if (msg.type === 'broadcast' && code) {
        const room = rooms.get(code);
        if (!room) continue;
        const out = encodeWsText(JSON.stringify(msg.payload));
        for (const c of room.clients) {
          if (c !== socket) {
            try { c.write(out); } catch {}
          }
        }
      } else if (msg.type === 'to_host' && code) {
        const room = rooms.get(code);
        if (!room?.host) continue;
        try {
          room.host.write(encodeWsText(JSON.stringify(msg.payload)));
        } catch {}
      }
    }
  });

  socket.on('close', () => removeSocket(socket));
  socket.on('error', () => removeSocket(socket));
});

server.listen(PORT, '0.0.0.0', () => {
  const ips = getLanIps();
  console.log('\n🃏 Literature Local Wi-Fi Server Running!');
  console.log('----------------------------------------');
  console.log(`Local:   http://localhost:${PORT}/?local=1`);
  ips.forEach((ip) => {
    console.log(`Wi-Fi:   http://${ip}:${PORT}/?local=1`);
    console.log(`WS URL:  ws://${ip}:${PORT}/ws`);
  });
  console.log('----------------------------------------');
  console.log('Open the Wi-Fi link on any phone/PC on the same Wi-Fi to play offline!\n');
});
