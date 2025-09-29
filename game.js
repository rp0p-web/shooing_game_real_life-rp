(async () => {
  // UI
  const localVideo = document.getElementById('localVideo');
  const remoteVideo = document.getElementById('remoteVideo');
  const hud = document.getElementById('hud');
  const ctx = hud.getContext('2d');
  const hostBtn = document.getElementById('host');
  const joinBtn = document.getElementById('join');
  const shootBtn = document.getElementById('shoot');
  const statusEl = document.getElementById('statustext');
  const myHealthVal = document.getElementById('myHealthVal');
  const peerHealthVal = document.getElementById('peerHealthVal');

  // state
  let myHealth = 100, peerHealth = 100;
  let ws;
  let pc;
  let dc; // data channel (for host)
  let remoteDC; // for join
  let peerBox = null;

  function setStatus(s){ statusEl.textContent = s; }
  function setMyHealth(v){ myHealth = Math.max(0, Math.min(100, v)); myHealthVal.textContent = myHealth; }
  function setPeerHealth(v){ peerHealth = Math.max(0, Math.min(100, v)); peerHealthVal.textContent = peerHealth; }

  // tiny helper for signaling
  function connectWS(){
    if(ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return ws;
    const wsProto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = wsProto + '//' + location.host;
    ws = new WebSocket(url);
    ws.onopen = () => setStatus('signaling connected');
    ws.onmessage = async (ev) => {
      const msg = JSON.parse(ev.data);
      if(msg.sdp){
        if(msg.sdp.type === 'offer'){
          await pc.setRemoteDescription(msg.sdp);
          const ans = await pc.createAnswer();
          await pc.setLocalDescription(ans);
          ws.send(JSON.stringify({sdp: pc.localDescription}));
        } else if(msg.sdp.type === 'answer'){
          await pc.setRemoteDescription(msg.sdp);
        }
      } else if(msg.candidate){
        try{ await pc.addIceCandidate(msg.candidate); } catch(e){ console.warn('cand error', e); }
      } else {
        // other messages from server can be handled here
      }
    };
    return ws;
  }

  // create RTCPeerConnection skeleton
  function createPC(){
    const config = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };
    pc = new RTCPeerConnection(config);
    pc.onicecandidate = e => { if(e.candidate && ws && ws.readyState===WebSocket.OPEN) ws.send(JSON.stringify({candidate: e.candidate})); };
    pc.ontrack = e => {
      // show remote video
      remoteVideo.srcObject = e.streams[0];
    };
    pc.ondatachannel = ev => {
      remoteDC = ev.channel;
      setupDataChannel(remoteDC, false);
    };
    return pc;
  }

  function setupDataChannel(channel, isLocal){
    channel.onopen = () => setStatus('game channel open');
    channel.onmessage = ev => {
      try{
        const m = JSON.parse(ev.data);
        if(m.type === 'box'){ peerBox = m.box; } // normalized box
        if(m.type === 'damage'){
          setMyHealth(myHealth - (m.amount||10));
        }
      }catch(e){ console.warn(e); }
    };
  }

  // get camera (low res for low-end devices)
  const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 12 } }, audio: false });
  localVideo.srcObject = stream;
  await localVideo.play();

  // canvas sizing
  function resize(){ hud.width = localVideo.videoWidth; hud.height = localVideo.videoHeight; }
  localVideo.addEventListener('loadedmetadata', resize);
  window.addEventListener('resize', resize);

  // draw HUD loop
  function draw(){
    if(!hud.width) requestAnimationFrame(draw);
    ctx.clearRect(0,0,hud.width,hud.height);
    // simple gun rectangle
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(hud.width*0.35, hud.height*0.74, hud.width*0.3, hud.height*0.2);
    // crosshair
    ctx.strokeStyle = 'white'; ctx.lineWidth = 2;
    const cx = hud.width/2, cy = hud.height/2;
    ctx.beginPath(); ctx.moveTo(cx-12,cy); ctx.lineTo(cx+12,cy); ctx.moveTo(cx,cy-12); ctx.lineTo(cx,cy+12); ctx.stroke();
    // peer box (red)
    if(peerBox){
      ctx.strokeStyle = 'rgba(255,0,0,0.9)'; ctx.lineWidth = 3;
      ctx.strokeRect(peerBox.x*hud.width, peerBox.y*hud.height, peerBox.w*hud.width, peerBox.h*hud.height);
    }
    requestAnimationFrame(draw);
  }
  draw();

  // simulated detection: send a normalized box (~center of screen) periodically
  setInterval(() => {
    const box = { x:0.33, y:0.18, w:0.34, h:0.6 }; // replace with real detector later
    if(dc && dc.readyState==='open') dc.send(JSON.stringify({type:'box', box}));
    if(remoteDC && remoteDC.readyState==='open') remoteDC.send(JSON.stringify({type:'box', box}));
  }, 300);

  // host flow (create offer)
  hostBtn.onclick = async () => {
    connectWS();
    createPC();
    // add local tracks
    stream.getTracks().forEach(t => pc.addTrack(t, stream));
    dc = pc.createDataChannel('game');
    setupDataChannel(dc, true);

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    // send offer via server
    if(ws && ws.readyState===WebSocket.OPEN) ws.send(JSON.stringify({sdp: pc.localDescription}));
    setStatus('offer sent (hosting)');
  };

  // join flow (wait for offer -> answered in ws.onmessage)
  joinBtn.onclick = () => {
    connectWS();
    createPC();
    stream.getTracks().forEach(t => pc.addTrack(t, stream));
    setStatus('ready to receive offer (join)');
  };

  // shoot logic: check center crosshair vs peerBox
  shootBtn.onclick = () => {
    if(!peerBox) { /* blind shot: miss or light damage */ setStatus('miss (no box)'); return; }
    const cx = hud.width/2, cy = hud.height/2;
    const bx = peerBox.x*hud.width, by = peerBox.y*hud.height, bw = peerBox.w*hud.width, bh = peerBox.h*hud.height;
    if(cx >= bx && cx <= bx + bw && cy >= by && cy <= by + bh){
      // hit => send damage to peer
      const damage = 20;
      if(dc && dc.readyState==='open') dc.send(JSON.stringify({type:'damage', amount:damage}));
      if(remoteDC && remoteDC.readyState==='open') remoteDC.send(JSON.stringify({type:'damage', amount:damage}));
      // update local preview of peerHealth
      setPeerHealth(peerHealth - damage);
      setStatus('HIT!');
    } else {
      setStatus('miss');
    }
  };

  // optional: expose for debugging
  window._pc = () => pc;
})();