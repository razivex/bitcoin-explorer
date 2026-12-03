let audioContext = null;

function getAudioContext() {
  if (!audioContext) {
    audioContext = new (window.AudioContext || window.webkitAudioContext)();
  }
  return audioContext;
}

function ensureAudioReady() {
  const ctx = getAudioContext();
  if (ctx.state === "suspended") {
    return ctx.resume().then(() => ctx);
  }
  return Promise.resolve(ctx);
}

function primeNotificationAudio() {
  void ensureAudioReady();
}

function playBellSound() {
  ensureAudioReady().then((ctx) => {
    const now = ctx.currentTime;
    const duration = 1.4;

    const partials = [
      { freq: 660, gain: 0.35 },
      { freq: 990, gain: 0.22 },
      { freq: 1320, gain: 0.16 },
      { freq: 1760, gain: 0.1 },
      { freq: 2340, gain: 0.06 },
    ];

    partials.forEach(({ freq, gain: peak }) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.998, now + duration);

      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.05);
    });
  });
}

window.primeNotificationAudio = primeNotificationAudio;
window.playBellSound = playBellSound;
