// server.js - tiny express + ws signaling relay
const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const app = express();

app.use(express.static('public')); // serve client files from public/

const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

wss.on('connection', function connection(ws) {
  console.log('Client connected, total:', wss.clients.size);

  ws.on('message', function message(data) {
    // relay incoming message to all other clients
    wss.clients.forEach(function each(client) {
      if (client !== ws && client.readyState === WebSocket.OPEN) {
        client.send(data);
      }
    });
  });

  ws.on('close', () => {
    console.log('Client disconnected, total:', wss.clients.size);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('Server running on port', PORT));