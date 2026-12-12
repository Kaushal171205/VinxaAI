/**
 * Browser init script injected before Google Meet loads.
 * 1. Silences outbound getUserMedia so the bot never transmits mic or camera.
 * 2. Taps all incoming WebRTC / media element audio tracks into a 16kHz mono
 *    AudioContext and forwards base64 Int16 PCM chunks to window.__vinxaEmitPcm.
 */
export const MEET_AUDIO_INIT_SCRIPT = `
(() => {
  if (window.__vinxaAudioHookInstalled) return;
  window.__vinxaAudioHookInstalled = true;

  // 1. Ensure bot never transmits live mic or camera
  if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
    const silentCtx = new (window.AudioContext || window.webkitAudioContext)();
    const dest = silentCtx.createMediaStreamDestination();
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = new MediaStream();
      if (constraints && constraints.audio) {
        const track = dest.stream.getAudioTracks()[0];
        if (track) {
          track.enabled = false;
          stream.addTrack(track);
        }
      }
      return stream;
    };
  }

  // 2. Capture remote meeting audio at 16kHz mono Int16 PCM
  let captureCtx = null;
  let processor = null;
  const attachedTrackIds = new Set();

  function ensureCaptureContext() {
    if (captureCtx) return captureCtx;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    captureCtx = new AudioCtx({ sampleRate: 16000 });
    processor = captureCtx.createScriptProcessor(1024, 1, 1);

    // Connect processor to a muted gain node so ScriptProcessor fires without echoing
    const muteGain = captureCtx.createGain();
    muteGain.gain.value = 0;
    processor.connect(muteGain);
    muteGain.connect(captureCtx.destination);

    processor.onaudioprocess = (ev) => {
      if (typeof window.__vinxaEmitPcm !== 'function' || attachedTrackIds.size === 0) return;
      const input = ev.inputBuffer.getChannelData(0);
      const pcm = new Int16Array(input.length);
      for (let i = 0; i < input.length; i++) {
        const s = Math.max(-1, Math.min(1, input[i]));
        pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }
      const bytes = new Uint8Array(pcm.buffer);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      window.__vinxaEmitPcm(btoa(bin));
    };
    return captureCtx;
  }

  function attachTrack(track) {
    if (!track || track.kind !== 'audio' || attachedTrackIds.has(track.id)) return;
    attachedTrackIds.add(track.id);
    try {
      const ctx = ensureCaptureContext();
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      const stream = new MediaStream([track]);
      // Chromium outputs all-zero PCM from MediaStreamAudioSourceNode for remote WebRTC
      // tracks unless the stream is also attached to an active playing <audio> element.
      const sinkEl = document.createElement('audio');
      sinkEl.dataset.vinxaSink = '1';
      sinkEl.autoplay = true;
      sinkEl.muted = false;
      sinkEl.volume = 0.001;
      sinkEl.style.display = 'none';
      sinkEl.srcObject = stream;
      (document.body || document.documentElement)?.appendChild(sinkEl);
      sinkEl.play().catch(() => {});

      const src = ctx.createMediaStreamSource(stream);
      src.connect(processor);
      track.addEventListener('ended', () => {
        try { src.disconnect(); } catch {}
        try { sinkEl.srcObject = null; sinkEl.remove(); } catch {}
        attachedTrackIds.delete(track.id);
      });
    } catch {
      // Ignore transient track attach errors
    }
  }

  const OrigRTC = window.RTCPeerConnection;
  if (OrigRTC) {
    window.RTCPeerConnection = function (...args) {
      const pc = new OrigRTC(...args);
      pc.addEventListener('track', (ev) => {
        if (ev.track && ev.track.kind === 'audio') {
          attachTrack(ev.track);
        }
      });
      return pc;
    };
    window.RTCPeerConnection.prototype = OrigRTC.prototype;
  }

  // Also scan DOM <audio>/<video> elements periodically in case tracks were attached outside top-level RTCPeerConnection
  setInterval(() => {
    try {
      document.querySelectorAll('audio, video').forEach((el) => {
        if (el.dataset && el.dataset.vinxaSink === '1') return;
        const src = el.srcObject;
        if (src && typeof src.getAudioTracks === 'function') {
          src.getAudioTracks().forEach((t) => attachTrack(t));
        }
      });
      if (captureCtx && captureCtx.state === 'suspended') {
        captureCtx.resume().catch(() => {});
      }
    } catch {}
  }, 1500);
})();
`;
