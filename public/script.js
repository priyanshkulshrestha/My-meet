const socket = io();
const joinOverlay = document.getElementById('joinOverlay');
const roomId = joinOverlay.dataset.roomId;
const main = document.getElementById('main');
const joinForm = document.getElementById('joinForm');
const joinName = document.getElementById('displayName');
const joinButton = document.getElementById('joinButton');
const joinError = document.getElementById('joinError');
const roomStatus = document.getElementById('roomStatus');
const roomLockButton = document.getElementById('roomLockButton');
const roomLockIcon = document.getElementById('roomLockIcon');
const roomLockLabel = document.getElementById('roomLockLabel');
const muteButton = document.querySelector('.main_mute_button');
const videoButton = document.querySelector('.main_video_button');
const chatForm = document.getElementById('chatForm');
const chatInput = document.getElementById('chat_message');
const chatError = document.getElementById('chatError');
const messages = document.querySelector('.messages');
const videoGrid = document.getElementById('videoGrid');
const mainVideos = document.querySelector('.main_videos');
const myVideo = document.createElement('video');
myVideo.muted = true;

const peer = new Peer(undefined, {
    path: '/peerjs',
    host: window.location.hostname,
    port: Number(window.location.port) || (window.location.protocol === 'https:' ? 443 : 80),
    secure: window.location.protocol === 'https:'
});

const participants = new Map();
const videoTiles = new Map();
let displayName = '';
let myVideoStream;
let peerId;
let pinnedPeerId = null;
let isHost = false;
let roomLocked = false;
let roomJoined = false;
let isJoining = false;

const getMediaStatus = () => {
    const audioTracks = myVideoStream?.getAudioTracks() ?? [];
    const videoTracks = myVideoStream?.getVideoTracks() ?? [];
    return {
        audioEnabled: audioTracks.length > 0 && audioTracks.every(track => track.enabled),
        videoEnabled: videoTracks.length > 0 && videoTracks.every(track => track.enabled)
    };
};

const joinRoom = () => {
    if (!peerId || !myVideoStream || !displayName || roomJoined) return;

    roomJoined = true;
    socket.emit('join-room', roomId, peerId, displayName, getMediaStatus());
};

const showJoinError = message => {
    joinError.textContent = message;
    joinError.hidden = false;
};

const showLockedRoom = () => {
    isJoining = false;
    roomJoined = false;
    myVideoStream?.getTracks().forEach(track => track.stop());
    myVideoStream = undefined;
    peer.destroy();
    socket.disconnect();
    joinButton.disabled = true;
    joinButton.textContent = 'Room locked';
    showJoinError('This room is locked. Ask the host to unlock it, then refresh this page.');
};

const createStatusIcon = (kind) => {
    const element = document.createElement('span');
    element.className = `media_status_icon media_status_icon--${kind}`;
    element.setAttribute('aria-live', 'polite');
    const icon = document.createElement('i');
    element.append(icon);
    return element;
};

const updateStatusIcon = (element, enabled, enabledIcon, disabledIcon, enabledLabel, disabledLabel) => {
    const icon = element.querySelector('i');
    icon.className = `fas ${enabled ? enabledIcon : disabledIcon}`;
    element.classList.toggle('is_disabled', !enabled);
    const label = enabled ? enabledLabel : disabledLabel;
    element.title = label;
    element.setAttribute('aria-label', label);
};

const updateMediaControls = status => {
    const audioIcon = muteButton.querySelector('i');
    const audioLabel = muteButton.querySelector('span');
    audioIcon.className = `fas ${status.audioEnabled ? 'fa-microphone' : 'fa-microphone-slash'}`;
    audioIcon.classList.toggle('unmute', !status.audioEnabled);
    audioLabel.textContent = status.audioEnabled ? 'Mute' : 'Unmute';
    muteButton.setAttribute('aria-label', status.audioEnabled ? 'Mute microphone' : 'Unmute microphone');

    const videoIcon = videoButton.querySelector('i');
    const videoLabel = videoButton.querySelector('span');
    videoIcon.className = `fas ${status.videoEnabled ? 'fa-video' : 'fa-video-slash'}`;
    videoIcon.classList.toggle('stop', !status.videoEnabled);
    videoLabel.textContent = status.videoEnabled ? 'Stop Video' : 'Play Video';
    videoButton.setAttribute('aria-label', status.videoEnabled ? 'Turn camera off' : 'Turn camera on');
};

const updateVideoTile = (peerKey, participant) => {
    let tile = videoTiles.get(peerKey);
    if (!tile) {
        const container = document.createElement('div');
        container.className = 'video_tile';
        const video = peerKey === 'local' ? myVideo : document.createElement('video');
        const pinButton = document.createElement('button');
        pinButton.type = 'button';
        pinButton.className = 'video_tile__pin';
        const pinIcon = document.createElement('i');
        pinIcon.className = 'fas fa-thumbtack';
        const pinLabel = document.createElement('span');
        pinButton.append(pinIcon, pinLabel);
        pinButton.addEventListener('click', () => {
            if (pinnedPeerId === peerKey) {
                setPinnedVideo(null);
                return;
            }

            setPinnedVideo(peerKey);
            if (typeof mainVideos.requestFullscreen === 'function') {
                mainVideos.requestFullscreen().catch(error => {
                    console.warn('Fullscreen mode is unavailable; keeping the video enlarged.', error);
                });
            }
        });
        const details = document.createElement('div');
        details.className = 'video_tile__details';
        const name = document.createElement('strong');
        name.className = 'video_tile__name';
        const status = document.createElement('div');
        status.className = 'video_tile__status';
        const audioIcon = createStatusIcon('audio');
        const videoIcon = createStatusIcon('video');

        if (peerKey === 'local') video.muted = true;
        details.append(name, status);
        status.append(audioIcon, videoIcon);
        container.append(video, pinButton, details);
        videoGrid.append(container);

        tile = { container, video, pinButton, pinIcon, pinLabel, name, audioIcon, videoIcon };
        videoTiles.set(peerKey, tile);
    }

    tile.name.textContent = `${participant.name}${participant.isHost ? ' (Host)' : ''}`;
    const isPinned = pinnedPeerId === peerKey;
    tile.container.hidden = pinnedPeerId !== null && !isPinned;
    tile.container.classList.toggle('video_tile--pinned', isPinned);
    tile.pinIcon.className = `fas ${isPinned ? 'fa-thumbtack fa-rotate-90' : 'fa-thumbtack'}`;
    tile.pinLabel.textContent = isPinned ? 'Unpin' : 'Pin';
    tile.pinButton.setAttribute(
        'aria-label',
        isPinned ? 'Unpin video and return to all participants' : `Pin video: ${tile.name.textContent}`
    );
    tile.pinButton.title = isPinned ? 'Unpin video' : `Pin video: ${tile.name.textContent}`;
    updateStatusIcon(
        tile.audioIcon,
        participant.audioEnabled,
        'fa-microphone',
        'fa-microphone-slash',
        'Microphone on',
        'Microphone muted'
    );
    updateStatusIcon(
        tile.videoIcon,
        participant.videoEnabled,
        'fa-video',
        'fa-video-slash',
        'Camera on',
        'Camera off'
    );
    if (pinnedPeerId !== null) setPinnedVideo(pinnedPeerId, false);
    return tile;
};

const setPinnedVideo = (peerKey, exitFullscreen = true) => {
    if (peerKey !== null && !videoTiles.has(peerKey)) return;

    pinnedPeerId = peerKey;
    videoGrid.classList.toggle('video_grid--pinned', pinnedPeerId !== null);
    videoTiles.forEach((tile, tilePeerId) => {
        const isPinned = tilePeerId === pinnedPeerId;
        tile.container.hidden = pinnedPeerId !== null && !isPinned;
        tile.container.classList.toggle('video_tile--pinned', isPinned);
        tile.pinIcon.className = `fas ${isPinned ? 'fa-thumbtack fa-rotate-90' : 'fa-thumbtack'}`;
        tile.pinLabel.textContent = isPinned ? 'Unpin' : 'Pin';
        tile.pinButton.setAttribute(
            'aria-label',
            isPinned ? 'Unpin video and return to all participants' : `Pin video: ${tile.name.textContent}`
        );
        tile.pinButton.title = isPinned ? 'Unpin video' : `Pin ${tile.name.textContent}`;
    });

    if (pinnedPeerId === null && exitFullscreen && document.fullscreenElement === mainVideos) {
        document.exitFullscreen().catch(error => {
            console.warn('Could not exit fullscreen mode:', error);
        });
    }
};

const setVideoStream = (peerKey, stream, participant) => {
    const tile = updateVideoTile(peerKey, participant);
    tile.video.srcObject = stream;
    tile.video.addEventListener('loadedmetadata', () => {
        tile.video.play().catch(error => {
            console.error('Unable to play participant video:', error);
        });
    }, { once: true });
};

const renderMessage = ({ name, message }) => {
    const item = document.createElement('li');
    item.className = 'message';
    const sender = document.createElement('strong');
    sender.textContent = name;
    item.append(sender, document.createElement('br'), document.createTextNode(message));
    messages.append(item);
    const chatWindow = document.querySelector('.main_chat_window');
    chatWindow.scrollTop = chatWindow.scrollHeight;
};

const updateRoomControls = () => {
    roomStatus.textContent = roomLocked ? 'Room locked' : 'Room open';
    roomLockIcon.className = `fas ${roomLocked ? 'fa-lock' : 'fa-lock-open'}`;
    roomLockLabel.textContent = isHost
        ? (roomLocked ? 'Unlock Room' : 'Lock Room')
        : (roomLocked ? 'Room Locked' : 'Host Controls');
    roomLockButton.disabled = !isHost;
    roomLockButton.setAttribute(
        'aria-label',
        isHost
            ? (roomLocked ? 'Unlock room for new participants' : 'Lock room to new participants')
            : 'Only the host can lock or unlock this room'
    );
};

const updateHostLabels = hostPeerId => {
    isHost = hostPeerId === peerId;
    participants.forEach((participant, participantPeerId) => {
        participant.isHost = participantPeerId === hostPeerId;
        updateVideoTile(participantPeerId, participant);
    });
    const localStatus = getMediaStatus();
    updateVideoTile('local', {
        name: displayName,
        isHost,
        ...localStatus
    });
    updateRoomControls();
};

const connectToNewUser = participant => {
    const call = peer.call(participant.peerId, myVideoStream);
    if (!call) {
        console.error(`Could not start a call to ${participant.name}.`);
        return;
    }
    call.on('stream', userVideoStream => {
        setVideoStream(participant.peerId, userVideoStream, participant);
    });
    call.on('error', error => {
        console.error(`Call with ${participant.name} failed:`, error);
    });
};

const removeParticipant = participantPeerId => {
    participants.delete(participantPeerId);
    if (pinnedPeerId === participantPeerId) setPinnedVideo(null);
    const tile = videoTiles.get(participantPeerId);
    if (tile) {
        tile.video.srcObject = null;
        tile.container.remove();
        videoTiles.delete(participantPeerId);
    }
    (peer.connections[participantPeerId] ?? []).forEach(call => call.close());
};

const showChatError = message => {
    chatError.textContent = message;
    chatError.hidden = false;
};

const addRoomListeners = () => {
    peer.on('call', call => {
        call.answer(myVideoStream);
        const participant = participants.get(call.peer) ?? {
            peerId: call.peer,
            name: 'Participant',
            audioEnabled: true,
            videoEnabled: true,
            isHost: false
        };
        call.on('stream', userVideoStream => {
            setVideoStream(call.peer, userVideoStream, participant);
        });
        call.on('error', error => {
            console.error(`Call from ${participant.name} failed:`, error);
        });
    });

    socket.on('room-state', state => {
        roomLocked = state.locked;
        state.participants.forEach(participant => {
            participants.set(participant.peerId, participant);
            updateVideoTile(participant.peerId, participant);
        });
        updateHostLabels(state.hostPeerId);
        joinOverlay.hidden = true;
        main.hidden = false;
        chatInput.focus();
    });

    socket.on('user-connected', participant => {
        participants.set(participant.peerId, participant);
        updateVideoTile(participant.peerId, participant);
        connectToNewUser(participant);
    });

    socket.on('user-media-status', status => {
        const participant = participants.get(status.peerId);
        if (!participant) return;
        participant.audioEnabled = status.audioEnabled;
        participant.videoEnabled = status.videoEnabled;
        updateVideoTile(status.peerId, participant);
    });

    socket.on('user-disconnected', removeParticipant);

    socket.on('host-changed', ({ peerId: hostPeerId }) => {
        updateHostLabels(hostPeerId);
    });

    socket.on('room-lock-changed', ({ locked }) => {
        roomLocked = locked;
        updateRoomControls();
    });

    socket.on('room-locked', showLockedRoom);
    socket.on('join-error', ({ message }) => {
        roomJoined = false;
        isJoining = false;
        joinButton.disabled = false;
        showJoinError(message);
    });
    socket.on('chat-error', ({ message }) => showChatError(message));
    socket.on('room-action-error', ({ message }) => {
        roomStatus.textContent = message;
    });
    socket.on('createMessage', renderMessage);
};

joinForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (isJoining) return;

    displayName = joinName.value.trim();
    if (!displayName) {
        showJoinError('Enter your name to join the meeting.');
        return;
    }

    isJoining = true;
    joinButton.disabled = true;
    joinError.hidden = true;
    joinError.textContent = '';

    try {
        const response = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/state`);
        if (!response.ok) throw new Error(`Room status request failed (${response.status}).`);
        const state = await response.json();
        if (state.locked) {
            showLockedRoom();
            return;
        }

        myVideoStream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: true
        });
        addRoomListeners();
        setVideoStream('local', myVideoStream, {
            name: displayName,
            isHost: false,
            ...getMediaStatus()
        });
        updateMediaControls(getMediaStatus());
        joinRoom();
    } catch (error) {
        console.error('Unable to join the meeting:', error);
        isJoining = false;
        joinButton.disabled = false;
        showJoinError(
            error.name === 'NotAllowedError'
                ? 'Camera and microphone access is required to join. Allow access and try again.'
                : 'Could not start the meeting. Check your connection and try again.'
        );
    }
});

peer.on('open', id => {
    peerId = id;
    joinRoom();
});

peer.on('error', error => {
    console.error('Peer connection error:', error);
});

chatForm.addEventListener('submit', event => {
    event.preventDefault();
    const message = chatInput.value.trim();
    if (!message) return;

    chatError.hidden = true;
    socket.emit('message', message);
    chatInput.value = '';
});

roomLockButton.addEventListener('click', () => {
    if (isHost) socket.emit('toggle-room-lock', !roomLocked);
});

muteButton.addEventListener('click', () => {
    const tracks = myVideoStream?.getAudioTracks() ?? [];
    if (!tracks.length) return;
    const enabled = !tracks.every(track => track.enabled);
    tracks.forEach(track => {
        track.enabled = enabled;
    });
    const status = getMediaStatus();
    updateVideoTile('local', { name: displayName, isHost, ...status });
    updateMediaControls(status);
    socket.emit('media-status', status);
});

videoButton.addEventListener('click', () => {
    const tracks = myVideoStream?.getVideoTracks() ?? [];
    if (!tracks.length) return;
    const enabled = !tracks.every(track => track.enabled);
    tracks.forEach(track => {
        track.enabled = enabled;
    });
    const status = getMediaStatus();
    updateVideoTile('local', { name: displayName, isHost, ...status });
    updateMediaControls(status);
    socket.emit('media-status', status);
});

document.getElementById('leaveMeetingButton').addEventListener('click', () => {
    socket.disconnect();
    peer.destroy();
    myVideoStream?.getTracks().forEach(track => track.stop());
    window.location.assign('/');
});

document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && pinnedPeerId !== null) {
        setPinnedVideo(null, false);
    }
});
