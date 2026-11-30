/*
 * Simple multiplayer relay for "I have no idea".
 * Run: npm install && npm start
 * Default port: 3000 (override with PORT environment variable).
 *
 * Client connects to: ws://YOUR_HOST:PORT/?room=prototype1&name=Player
 *
 * Messages (JSON):
 *   ->  { type: "join", name: "Player" }
 *   <-  { type: "welcome", id, room, players: [...] }
 *   <-  { type: "playerJoined", player }
 *   ->  { type: "move", x, y, z, ry, anim, t }
 *   <-  { type: "move", id, x, y, z, ry, anim, t }
 *   ->  { type: "chat", text: "hi" }
 *   <-  { type: "chat", id, name, text, t }
 *   <-  { type: "playerLeft", id }
 *   <-> { type: "ping" } / { type: "pong", t }
 */

'use strict';

const http = require('http');
const WebSocket = require('ws');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const MAX_PLAYERS_PER_ROOM = 16;
const MAX_NAME_LENGTH = 24;
const MAX_CHAT_LENGTH = 200;

const server = http.createServer((req, res) => {
  // Health check / status endpoint for hosting panels.
  if (req.url && req.url.startsWith('/health')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size, uptime: process.uptime() }));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('I have no idea - multiplayer relay is running.');
});

const wss = new WebSocket.Server({ server });

const rooms = new Map(); // roomName -> Map(clientId -> clientState)
const clients = new Set(); // all connected sockets (for global room list updates)

function safeRoom(name) {
  const room = typeof name === 'string' ? name.trim().slice(0, 32) : '';
  return room || 'prototype1';
}

function safeName(name) {
  const result = typeof name === 'string' ? name.trim().slice(0, MAX_NAME_LENGTH) : '';
  return result || 'Player';
}

function send(ws, obj) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(obj));
  }
}

function broadcast(roomName, obj, exceptId) {
  const room = rooms.get(roomName);
  if (!room) return;
  for (const [id, state] of room) {
    if (id !== exceptId) send(state.ws, obj);
  }
}

function roomList() {
  const result = [];
  for (const [name, room] of rooms) {
    result.push({ name, count: room.size });
  }
  result.sort((a, b) => a.name.localeCompare(b.name));
  return result;
}

function broadcastRoomList() {
  const msg = { type: 'roomList', rooms: roomList() };
  for (const ws of clients) send(ws, msg);
}

function leaveRoom(client) {
  if (!client.room) return;
  const room = rooms.get(client.room);
  if (room) {
    room.delete(client.id);
    if (room.size === 0) rooms.delete(client.room);
    else {
      broadcast(client.room, { type: 'playerLeft', id: client.id });
      broadcast(client.room, {
        type: 'chat',
        id: client.id,
        name: 'Server',
        text: client.name + ' leave from the room',
        t: Date.now(),
      });
    }
  }
  client.room = null;
  broadcastRoomList();
}

let nextId = 1;

wss.on('connection', (ws, req) => {
  clients.add(ws);
  send(ws, { type: 'roomList', rooms: roomList() });

  const url = new URL(req.url || '/', 'http://localhost');
  const client = {
    id: 'p' + (nextId++),
    name: 'Player',
    room: null,
    ws,
    state: { x: 0, y: 0, z: 0, ry: 0, anim: 'idle' },
    lastSeen: Date.now(),
  };

  const requestedRoom = safeRoom(url.searchParams.get('room'));
  const requestedName = safeName(url.searchParams.get('name'));

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch (e) {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;

    client.lastSeen = Date.now();

    if (msg.type === 'listRooms') {
      send(ws, { type: 'roomList', rooms: roomList() });
      return;
    }

    if (msg.type === 'join' || msg.type === 'hello' || msg.type === 'createRoom') {
      leaveRoom(client);

      const targetRoom = safeRoom(msg.room || requestedRoom);
      let room = rooms.get(targetRoom);
      if (!room) {
        room = new Map();
        rooms.set(targetRoom, room);
      }
      if (room.size >= MAX_PLAYERS_PER_ROOM) {
        send(ws, { type: 'error', message: 'Room is full' });
        ws.close();
        return;
      }

      client.name = msg.name ? safeName(msg.name) : requestedName;
      client.room = targetRoom;
      client.state = { x: 0, y: 0, z: 0, ry: 0, anim: 'idle' };
      room.set(client.id, client);

      const players = [];
      for (const [id, state] of room) {
        if (id !== client.id) {
          players.push({
            id,
            name: state.name,
            x: state.state.x,
            y: state.state.y,
            z: state.state.z,
            ry: state.state.ry,
            anim: state.state.anim,
          });
        }
      }

      send(ws, { type: 'welcome', id: client.id, room: client.room, players });
      broadcast(client.room, {
        type: 'playerJoined',
        player: {
          id: client.id,
          name: client.name,
          x: client.state.x,
          y: client.state.y,
          z: client.state.z,
          ry: client.state.ry,
          anim: client.state.anim,
        },
      }, client.id);
      broadcast(client.room, {
        type: 'chat',
        id: client.id,
        name: 'Server',
        text: client.name + ' joined to the room',
        t: Date.now(),
      }, client.id);
      broadcastRoomList();
      return;
    }

    if (!client.room) return;

    if (msg.type === 'move') {
      const num = (v, fallback) => (typeof v === 'number' && isFinite(v) ? Math.max(-1000, Math.min(1000, v)) : fallback);
      client.state.x = num(msg.x, client.state.x);
      client.state.y = num(msg.y, client.state.y);
      client.state.z = num(msg.z, client.state.z);
      client.state.ry = num(msg.ry, client.state.ry);
      if (typeof msg.anim === 'string') client.state.anim = msg.anim.slice(0, 16);

      broadcast(client.room, {
        type: 'move',
        id: client.id,
        x: client.state.x,
        y: client.state.y,
        z: client.state.z,
        ry: client.state.ry,
        anim: client.state.anim,
        t: Date.now(),
      }, client.id);
      return;
    }

    if (msg.type === 'chat') {
      const text = typeof msg.text === 'string' ? msg.text.trim().slice(0, MAX_CHAT_LENGTH) : '';
      if (!text) return;
      broadcast(client.room, {
        type: 'chat',
        id: client.id,
        name: client.name,
        text,
        t: Date.now(),
      });
      return;
    }

    if (msg.type === 'hit') {
      broadcast(client.room, {
        type: 'hit',
        id: client.id,
        target: typeof msg.target === 'string' ? msg.target.slice(0, 40) : '',
        damage: typeof msg.damage === 'number' ? Math.max(1, Math.min(100, msg.damage)) : 10,
      }, client.id);
      return;
    }

    if (msg.type === 'weapon') {
      broadcast(client.room, {
        type: 'weapon',
        id: client.id,
        weapon: typeof msg.weapon === 'string' ? msg.weapon.slice(0, 40) : '',
      }, client.id);
      return;
    }

    if (msg.type === 'ping') {
      send(ws, { type: 'pong', t: msg.t || Date.now() });
    }
  });

  ws.on('close', () => { clients.delete(ws); leaveRoom(client); });
  ws.on('error', () => { clients.delete(ws); leaveRoom(client); });
});

// Drop stale clients and keep the server alive behind hosting platforms.
setInterval(() => {
  const now = Date.now();
  for (const [roomName, room] of rooms) {
    for (const [id, state] of room) {
      if (now - state.lastSeen > 120000) {
        state.ws.terminate();
        room.delete(id);
      }
    }
    if (room.size === 0) rooms.delete(roomName);
  }
}, 30000);

server.listen(PORT, HOST, () => {
  console.log(`Multiplayer relay listening on ${HOST}:${PORT}`);
});
