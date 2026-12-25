const express = require('express');
const app = express();
const server = require('http').Server(app);
const io = require('socket.io')(server);

const { v4: uuidv4 } = require('uuid');
const { ExpressPeerServer } = require('peer');
const peerServer = ExpressPeerServer(server, {
  debug: true
});

const rooms = new Map();
const maxNameLength = 30;
const maxMessageLength = 500;

const describeParticipant = (participant, hostSocketId) => ({
  peerId: participant.peerId,
  name: participant.name,
  audioEnabled: participant.audioEnabled,
  videoEnabled: participant.videoEnabled,
  isHost: participant.socketId === hostSocketId
});

app.set('view engine', 'ejs');
app.use(express.static('public'));
app.use('/peerjs', peerServer);

app.get('/', (req, res) => {
  res.redirect(`/${uuidv4()}`);
});

app.get('/api/rooms/:roomId/state', (req, res) => {
  res.set('Cache-Control', 'no-store').json({
    locked: rooms.get(req.params.roomId)?.locked ?? false
  });
});

app.get('/:room', (req, res) => {
  res.render('index', { roomId: req.params.room });
});

io.on('connection', socket => {
  socket.on('join-room', (roomId, peerId, rawName, mediaStatus = {}) => {
    const name = typeof rawName === 'string' ? rawName.trim() : '';
    if (
      typeof roomId !== 'string' ||
      !roomId.trim() ||
      typeof peerId !== 'string' ||
      !peerId.trim() ||
      !name ||
      name.length > maxNameLength
    ) {
      socket.emit('join-error', {
        message: `Enter a name between 1 and ${maxNameLength} characters to join.`
      });
      return;
    }
    if (
      !mediaStatus ||
      typeof mediaStatus.audioEnabled !== 'boolean' ||
      typeof mediaStatus.videoEnabled !== 'boolean'
    ) {
      socket.emit('join-error', {
        message: 'Could not read your microphone and camera status. Refresh and try again.'
      });
      return;
    }

    let room = rooms.get(roomId);
    if (room?.locked) {
      socket.emit('room-locked');
      return;
    }

    if (!room) {
      room = {
        locked: false,
        hostSocketId: null,
        participants: new Map()
      };
    }

    if (room.participants.has(socket.id)) return;

    const participant = {
      socketId: socket.id,
      peerId: peerId.trim(),
      name,
      audioEnabled: mediaStatus.audioEnabled,
      videoEnabled: mediaStatus.videoEnabled
    };
    if (!room.hostSocketId) room.hostSocketId = socket.id;
    room.participants.set(socket.id, participant);
    rooms.set(roomId, room);
    socket.data.roomId = roomId;
    socket.join(roomId);

    socket.emit('room-state', {
      locked: room.locked,
      hostPeerId: room.participants.get(room.hostSocketId)?.peerId ?? null,
      participants: [...room.participants.values()]
        .filter(existing => existing.socketId !== socket.id)
        .map(existing => describeParticipant(existing, room.hostSocketId))
    });
    socket.to(roomId).emit(
      'user-connected',
      describeParticipant(participant, room.hostSocketId)
    );
  });

  socket.on('message', message => {
    const roomId = socket.data.roomId;
    const participant = rooms.get(roomId)?.participants.get(socket.id);
    if (!participant) {
      socket.emit('chat-error', { message: 'Join the room before sending messages.' });
      return;
    }
    if (typeof message !== 'string' || message.trim().length > maxMessageLength) {
      socket.emit('chat-error', {
        message: `Messages must be no longer than ${maxMessageLength} characters.`
      });
      return;
    }

    const trimmedMessage = message.trim();
    if (!trimmedMessage) return;
    io.to(roomId).emit('createMessage', {
      name: participant.name,
      message: trimmedMessage
    });
  });

  socket.on('media-status', status => {
    const roomId = socket.data.roomId;
    const room = rooms.get(roomId);
    const participant = room?.participants.get(socket.id);
    if (!room || !participant) {
      socket.emit('room-action-error', { message: 'Join the room before changing media status.' });
      return;
    }
    if (
      typeof status?.audioEnabled !== 'boolean' ||
      typeof status?.videoEnabled !== 'boolean'
    ) {
      socket.emit('room-action-error', { message: 'Invalid media status.' });
      return;
    }

    participant.audioEnabled = status.audioEnabled;
    participant.videoEnabled = status.videoEnabled;
    socket.to(roomId).emit('user-media-status', {
      peerId: participant.peerId,
      audioEnabled: participant.audioEnabled,
      videoEnabled: participant.videoEnabled
    });
  });

  socket.on('toggle-room-lock', locked => {
    const roomId = socket.data.roomId;
    const room = rooms.get(roomId);
    if (!room || !room.participants.has(socket.id)) {
      socket.emit('room-action-error', { message: 'Join the room before changing its lock.' });
      return;
    }
    if (room.hostSocketId !== socket.id) {
      socket.emit('room-action-error', { message: 'Only the host can lock or unlock this room.' });
      return;
    }
    if (typeof locked !== 'boolean') {
      socket.emit('room-action-error', { message: 'Invalid room lock state.' });
      return;
    }

    room.locked = locked;
    io.to(roomId).emit('room-lock-changed', { locked });
  });

  socket.on('disconnect', () => {
    const roomId = socket.data.roomId;
    const room = rooms.get(roomId);
    const participant = room?.participants.get(socket.id);
    if (!room || !participant) return;

    room.participants.delete(socket.id);
    socket.to(roomId).emit('user-disconnected', participant.peerId);

    if (room.hostSocketId === socket.id) {
      const nextHost = room.participants.values().next().value;
      room.hostSocketId = nextHost?.socketId ?? null;
      if (nextHost) {
        io.to(roomId).emit('host-changed', { peerId: nextHost.peerId });
      }
    }

    if (!room.participants.size) rooms.delete(roomId);
  });
});

const port = process.env.PORT || 8000;
server.listen(port, () => {
  console.log(`server is listening on port ${port}`);
});
