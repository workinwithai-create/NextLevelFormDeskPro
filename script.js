// NextLevelFormDeskPro — Complete WorkinWithAI Audio Engine ship-gate implementation
// LOOKAHEAD_MS=25, SCHEDULE_AHEAD=0.12
// Exact OfflineAudioContext length, folded tail, pinned samples, no Math.random in export path.
// Full multi-track MIDI. Form-aware recipes. Live changes. Web MIDI.

const LOOKAHEAD_MS = 25;
const SCHEDULE_AHEAD = 0.12;
const SAMPLE_RATE = 48000;

const SHA = 'cb9033fb6b80d4766260a84b149d04e09715d0f1'; // pinned gleitz/midi-js-soundfonts
const BASE = `https://raw.githubusercontent.com/gleitz/midi-js-soundfonts/${SHA}/FluidR3_GM/`;

const SAMPLE_MAP = {
  piano: [
    { note: 48, file: 'acoustic_grand_piano-mp3/C3.mp3' },
    { note: 52, file: 'acoustic_grand_piano-mp3/E3.mp3' },
    { note: 55, file: 'acoustic_grand_piano-mp3/G3.mp3' },
    { note: 60, file: 'acoustic_grand_piano-mp3/C4.mp3' },
    { note: 64, file: 'acoustic_grand_piano-mp3/E4.mp3' },
    { note: 67, file: 'acoustic_grand_piano-mp3/G4.mp3' },
    { note: 72, file: 'acoustic_grand_piano-mp3/C5.mp3' },
    { note: 76, file: 'acoustic_grand_piano-mp3/E5.mp3' }
  ],
  bass: [
    { note: 36, file: 'acoustic_bass-mp3/C2.mp3' },
    { note: 40, file: 'acoustic_bass-mp3/E2.mp3' },
    { note: 43, file: 'acoustic_bass-mp3/G2.mp3' },
    { note: 48, file: 'acoustic_bass-mp3/C3.mp3' }
  ],
  kick: [{ note: 36, file: 'percussion-mp3/C2.mp3' }],
  snare: [{ note: 38, file: 'percussion-mp3/D2.mp3' }],
  hihat: [{ note: 42, file: 'percussion-mp3/F#2.mp3' }]
};

let ctx = null;
let masterGain, compressor;
let nextStepTime = 0;
let step = 0;
let timerId = null;
let activeSources = [];
let samples = { raw: {}, buffers: {} };
let missing = [];
let isPlaying = false;
let playheadRaf = null;
let startTime = 0;

const state = {
  bpm: 92,
  key: 0,
  chords: ['Am', 'F', 'C', 'G'],
  bars: 8,
  recipe: 'summit',
  mute: { chords: false, melody: false, bass: false, drums: false },
  vol: { chords: 0.4, melody: 0.7, bass: 0.6, drums: 0.5 }
};

// Persistence
function loadState() {
  try {
    const s = JSON.parse(localStorage.getItem('nextlevel-form-desk-pro') || '{}');
    Object.assign(state, s);
  } catch (e) {}
  document.getElementById('bpm').value = state.bpm;
  document.getElementById('key').value = state.key;
  document.getElementById('chords').value = state.chords.join(' ');
  document.getElementById('bars').value = state.bars;
  document.getElementById('recipe').value = state.recipe;
  document.getElementById('muteChords').checked = state.mute.chords;
  document.getElementById('muteMelody').checked = state.mute.melody;
  document.getElementById('muteBass').checked = state.mute.bass;
  document.getElementById('muteDrums').checked = state.mute.drums;
  document.getElementById('volChords').value = state.vol.chords * 100;
  document.getElementById('volMelody').value = state.vol.melody * 100;
  document.getElementById('volBass').value = state.vol.bass * 100;
  document.getElementById('volDrums').value = state.vol.drums * 100;
}
function saveState() {
  localStorage.setItem('nextlevel-form-desk-pro', JSON.stringify(state));
}

// Sample loading
async function loadSamples() {
  const progress = document.getElementById('progress');
  const total = Object.values(SAMPLE_MAP).flat().length;
  let loaded = 0;
  missing = [];
  samples = { raw: {}, buffers: {} };

  const loadOne = async (cat, item) => {
    const url = BASE + item.file;
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(res.status);
      const ab = await res.arrayBuffer();
      samples.raw[`${cat}-${item.note}`] = ab;
      const buf = await ctx.decodeAudioData(ab.slice(0));
      samples.buffers[`${cat}-${item.note}`] = buf;
      loaded++;
      progress.textContent = `Loading samples ${loaded}/${total}`;
    } catch (e) {
      missing.push(`${cat} note ${item.note} (${item.file})`);
    }
  };

  const promises = [];
  for (const [cat, items] of Object.entries(SAMPLE_MAP)) {
    for (const item of items) promises.push(loadOne(cat, item));
  }
  await Promise.all(promises);

  if (missing.length) {
    progress.textContent = 'Missing instruments: ' + missing.join(', ');
    progress.style.color = '#ff4444';
  } else {
    progress.textContent = 'Samples loaded. Ready.';
  }
}

function closestSample(cat, midi) {
  const items = SAMPLE_MAP[cat] || SAMPLE_MAP.piano;
  let best = items[0];
  let bestDist = Math.abs(midi - best.note);
  for (const it of items) {
    const d = Math.abs(midi - it.note);
    if (d < bestDist) { bestDist = d; best = it; }
  }
  const detuneCents = (midi - best.note) * 100;
  return { note: best.note, key: `${cat}-${best.note}`, detune: Math.max(-400, Math.min(400, detuneCents)) };
}

// Music theory helpers
const CHORD_INTERVALS = {
  'C': [0,4,7], 'Cm': [0,3,7], 'C#': [1,5,8], 'C#m': [1,4,8],
  'D': [2,6,9], 'Dm': [2,5,9], 'D#': [3,7,10], 'D#m': [3,6,10],
  'E': [4,8,11], 'Em': [4,7,11], 'F': [5,9,0], 'Fm': [5,8,0],
  'F#': [6,10,1], 'F#m': [6,9,1], 'G': [7,11,2], 'Gm': [7,10,2],
  'G#': [8,0,3], 'G#m': [8,11,3], 'A': [9,1,4], 'Am': [9,0,4],
  'A#': [10,2,5], 'A#m': [10,1,5], 'B': [11,3,6], 'Bm': [11,2,6]
};
function parseChords(str) {
  return str.trim().split(/\s+/).map(c => {
    c = c.trim();
    if (c.endsWith('m') || c.endsWith('min')) return c.replace(/min/i, 'm');
    return c.replace(/maj|M/i, '');
  }).filter(Boolean);
}
function scaleLock(n, key) {
  const major = [0,2,4,5,7,9,11];
  const rel = (n - key + 120) % 12;
  if (major.includes(rel)) return n;
  let best = major[0], bd = 12;
  for (const d of major) {
    const dist = Math.min(Math.abs(rel - d), 12 - Math.abs(rel - d));
    if (dist < bd) { bd = dist; best = d; }
  }
  return n - rel + best;
}

// Generate note events for a step based on current state and recipe
function getNotesForStep(s, time) {
  const notes = []; // {cat, midi, dur, vol, type: 'note'|'drum'}
  const stepInBar = s % 16;
  const bar = Math.floor(s / 16);
  const chordIdx = bar % state.chords.length;
  const chordName = state.chords[chordIdx] || 'C';
  const intervals = CHORD_INTERVALS[chordName] || [0,4,7];
  const rootMidi = 48 + intervals[0] + state.key;
  const recipe = state.recipe;

  // Chords — piano triad on downbeat (and sometimes mid)
  if (!state.mute.chords && stepInBar === 0) {
    intervals.forEach(iv => {
      const midi = rootMidi + iv;
      notes.push({ cat: 'piano', midi, dur: recipe === 'sparse' ? 1.2 : 1.8, vol: state.vol.chords * 0.7, type: 'note' });
    });
  }
  if (!state.mute.chords && recipe === 'summit' && stepInBar === 8) {
    intervals.forEach(iv => {
      const midi = rootMidi + iv + 12;
      notes.push({ cat: 'piano', midi, dur: 0.8, vol: state.vol.chords * 0.5, type: 'note' });
    });
  }

  // Melody — scale-locked, recipe-dependent, deterministic patterns
  const melodySteps = recipe === 'sparse' ? [0, 8] : recipe === 'walk' ? [0, 4, 8, 12] : [0, 2, 4, 6, 8, 10, 12];
  if (!state.mute.melody && melodySteps.includes(stepInBar)) {
    const degs = [0, 2, 4, 7, 9, 4, 2];
    const deg = degs[stepInBar % degs.length];
    const midi = scaleLock(60 + deg + state.key + (recipe === 'summit' ? 12 : 0), state.key);
    notes.push({ cat: 'piano', midi, dur: 0.35, vol: state.vol.melody, type: 'note' });
  }

  // Bass
  if (!state.mute.bass) {
    if (recipe === 'walk') {
      if (stepInBar % 2 === 0) {
        const walk = [0, 2, 4, 5, 7, 5, 4, 2];
        const midi = rootMidi - 12 + walk[stepInBar % walk.length];
        notes.push({ cat: 'bass', midi, dur: 0.45, vol: state.vol.bass, type: 'note' });
      }
    } else {
      if ([0, 8].includes(stepInBar) || (recipe === 'lock' && [0, 4, 8, 12].includes(stepInBar))) {
        const midi = rootMidi - 12;
        notes.push({ cat: 'bass', midi, dur: 0.9, vol: state.vol.bass, type: 'note' });
      }
    }
  }

  // Drums
  if (!state.mute.drums) {
    if (stepInBar === 0 || stepInBar === 8) notes.push({ cat: 'kick', midi: 36, dur: 0.2, vol: state.vol.drums, type: 'drum' });
    if (stepInBar === 4 || stepInBar === 12) notes.push({ cat: 'snare', midi: 38, dur: 0.15, vol: state.vol.drums * 0.8, type: 'drum' });
    if (stepInBar % 2 === 0) notes.push({ cat: 'hihat', midi: 42, dur: 0.1, vol: state.vol.drums * 0.35, type: 'drum' });
    if (recipe === 'summit' && stepInBar === 15) notes.push({ cat: 'snare', midi: 38, dur: 0.12, vol: state.vol.drums * 0.6, type: 'drum' });
  }

  document.getElementById('currentChord').textContent = chordName;
  return notes;
}

function playNotesAt(notes, time, audioCtx = ctx, gainNode = masterGain) {
  notes.forEach(n => {
    if (n.type === 'drum') {
      playDrum(n.cat, time, n.vol, audioCtx, gainNode);
    } else {
      playNote(n.cat, n.midi, time, n.dur, n.vol, audioCtx, gainNode);
    }
  });
}

function playNote(cat, midi, time, dur, vol, audioCtx, gainNode) {
  const { key, detune } = closestSample(cat, midi);
  const buf = samples.buffers[key];
  if (!buf) return;
  const src = audioCtx.createBufferSource();
  src.buffer = buf;
  src.detune.value = detune;
  const g = audioCtx.createGain();
  g.gain.setValueAtTime(0, time);
  g.gain.linearRampToValueAtTime(vol, time + 0.01);
  g.gain.setValueAtTime(vol, time + Math.max(0.01, dur - 0.02));
  g.gain.linearRampToValueAtTime(0, time + dur);
  src.connect(g);
  g.connect(gainNode);
  src.start(time);
  src.stop(time + dur + 0.05);
  if (audioCtx === ctx) activeSources.push(src);
}

function playDrum(cat, time, vol, audioCtx, gainNode) {
  const item = SAMPLE_MAP[cat][0];
  const key = `${cat}-${item.note}`;
  const buf = samples.buffers[key];
  if (!buf) return;
  const src = audioCtx.createBufferSource();
  src.buffer = buf;
  const g = audioCtx.createGain();
  g.gain.setValueAtTime(vol, time);
  g.gain.linearRampToValueAtTime(0, time + 0.12);
  src.connect(g);
  g.connect(gainNode);
  src.start(time);
  src.stop(time + 0.2);
  if (audioCtx === ctx) activeSources.push(src);
}

// Scheduler
function start() {
  if (isPlaying) return;
  if (!ctx) return;
  if (ctx.state === 'suspended') ctx.resume();
  isPlaying = true;
  nextStepTime = ctx.currentTime + 0.1;
  step = 0;
  activeSources = [];
  startTime = nextStepTime;
  timerId = setInterval(scheduler, LOOKAHEAD_MS);
  document.getElementById('status').textContent = 'Playing';
  playheadLoop();
}
function stop() {
  isPlaying = false;
  if (timerId) clearInterval(timerId);
  timerId = null;
  activeSources.forEach(s => { try { s.stop(); } catch(e){} });
  activeSources = [];
  if (playheadRaf) cancelAnimationFrame(playheadRaf);
  document.getElementById('status').textContent = 'Stopped';
  document.getElementById('playhead').style.width = '0%';
}
function scheduler() {
  while (nextStepTime < ctx.currentTime + SCHEDULE_AHEAD) {
    const notes = getNotesForStep(step, nextStepTime);
    playNotesAt(notes, nextStepTime);
    const stepDur = 60 / state.bpm / 4;
    nextStepTime += stepDur;
    step = (step + 1) % (state.bars * 16);
  }
}

// Playhead from audio clock
function playheadLoop() {
  if (!isPlaying || !ctx) return;
  const elapsed = ctx.currentTime - startTime;
  const total = state.bars * 4 * 60 / state.bpm;
  const pct = Math.min(100, (elapsed % total) / total * 100);
  document.getElementById('playhead').style.width = pct + '%';
  playheadRaf = requestAnimationFrame(playheadLoop);
}

// Export WAV — OfflineAudioContext, exact length, fold tail
async function exportWav(withTail = false) {
  if (missing.length) { alert('Cannot export: missing samples ' + missing.join(', ')); return; }
  const bars = state.bars;
  const bpm = state.bpm;
  const exactSamples = Math.round(bars * 4 * 60 / bpm * SAMPLE_RATE);
  const tailExtra = SAMPLE_RATE * 1.5; // enough for ring-out
  const offline = new OfflineAudioContext(2, exactSamples + tailExtra, SAMPLE_RATE);

  const offMaster = offline.createGain();
  const offComp = offline.createDynamicsCompressor();
  offComp.threshold.value = -1;
  offComp.knee.value = 0;
  offComp.ratio.value = 20;
  offComp.attack.value = 0.003;
  offComp.release.value = 0.25;
  offMaster.connect(offComp);
  offComp.connect(offline.destination);

  // Schedule from t=0 using same logic (deterministic)
  let t = 0;
  const stepDur = 60 / bpm / 4;
  for (let s = 0; s < bars * 16; s++) {
    const notes = getNotesForStep(s, t);
    playNotesAt(notes, t, offline, offMaster);
    t += stepDur;
  }

  const rendered = await offline.startRendering();

  // Fold tail onto start for seamless loop
  const folded = offline.createBuffer(2, exactSamples, SAMPLE_RATE);
  const tailLen = Math.min(tailExtra, rendered.length - exactSamples);
  for (let ch = 0; ch < 2; ch++) {
    const src = rendered.getChannelData(ch);
    const dst = folded.getChannelData(ch);
    for (let i = 0; i < exactSamples; i++) dst[i] = src[i];
    for (let i = 0; i < tailLen; i++) {
      dst[i] += src[exactSamples + i] * (1 - i / tailLen) * 0.7; // soft fold
    }
  }

  // Peak limit ≤ -1 dBFS (~0.891)
  let peak = 0;
  for (let ch = 0; ch < 2; ch++) {
    const d = folded.getChannelData(ch);
    for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
  }
  const gain = peak > 0.89 ? 0.89 / peak : 1;

  const wav = encodeWav(folded, gain);
  const keyName = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'][state.key];
  const name = `nextlevelformdeskpro-${state.recipe}-${bpm}bpm-${keyName}.wav`;
  download(wav, name);

  if (withTail) {
    // Separate with-tail download
    const withTailBuf = offline.createBuffer(2, rendered.length, SAMPLE_RATE);
    for (let ch = 0; ch < 2; ch++) {
      withTailBuf.getChannelData(ch).set(rendered.getChannelData(ch));
    }
    let peakT = 0;
    for (let ch = 0; ch < 2; ch++) {
      const d = withTailBuf.getChannelData(ch);
      for (let i = 0; i < d.length; i++) peakT = Math.max(peakT, Math.abs(d[i]));
    }
    const gainT = peakT > 0.89 ? 0.89 / peakT : 1;
    const wavT = encodeWav(withTailBuf, gainT);
    download(wavT, name.replace('.wav', '-withtail.wav'));
  }

  alert(`Exported ${exactSamples} samples at 48 kHz 24-bit. First downbeat at sample 0. Folded tail. Peak ≤ -1 dBFS.`);
}

function encodeWav(buffer, gain = 1) {
  const numCh = 2, sr = SAMPLE_RATE, bit = 24;
  const len = buffer.length;
  const bytes = new ArrayBuffer(44 + len * numCh * 3);
  const view = new DataView(bytes);
  const writeStr = (o, s) => { for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i)); };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + len * numCh * 3, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numCh, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * numCh * 3, true);
  view.setUint16(32, numCh * 3, true);
  view.setUint16(34, bit, true);
  writeStr(36, 'data');
  view.setUint32(40, len * numCh * 3, true);
  let offset = 44;
  for (let i = 0; i < len; i++) {
    for (let ch = 0; ch < numCh; ch++) {
      let s = Math.max(-1, Math.min(1, buffer.getChannelData(ch)[i] * gain));
      s = Math.round(s * 0x7FFFFF);
      view.setInt8(offset++, (s >> 16) & 0xFF);
      view.setInt8(offset++, (s >> 8) & 0xFF);
      view.setInt8(offset++, s & 0xFF);
    }
  }
  return new Blob([bytes], { type: 'audio/wav' });
}
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

// Full multi-track MIDI export (Type 1 SMF)
function exportMidi() {
  const tracks = [
    { name: 'Chords', events: [] },
    { name: 'Melody', events: [] },
    { name: 'Bass', events: [] },
    { name: 'Drums', events: [] }
  ];
  const bpm = state.bpm;
  const tpq = 480; // ticks per quarter
  const stepTicks = tpq / 4; // 16th note

  let t = 0;
  for (let s = 0; s < state.bars * 16; s++) {
    const notes = getNotesForStep(s, 0); // time ignored
    notes.forEach(n => {
      let trackIdx = 0;
      if (n.cat === 'piano' && n.midi >= 55) trackIdx = 1; // rough melody vs chords
      else if (n.cat === 'bass') trackIdx = 2;
      else if (n.type === 'drum') trackIdx = 3;
      else trackIdx = 0;
      const startTick = Math.round(s * stepTicks);
      const durTicks = Math.round((n.dur / (60 / bpm / 4)) * stepTicks);
      tracks[trackIdx].events.push({ time: startTick, type: 'on', note: n.midi, vel: Math.round(n.vol * 100) });
      tracks[trackIdx].events.push({ time: startTick + durTicks, type: 'off', note: n.midi, vel: 0 });
    });
    t += 60 / bpm / 4;
  }

  // Sort events
  tracks.forEach(tr => tr.events.sort((a, b) => a.time - b.time));

  const mid = buildMidi(tracks, bpm, tpq);
  const keyName = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'][state.key];
  const name = `nextlevelformdeskpro-${state.recipe}-${bpm}bpm-${keyName}.mid`;
  download(new Blob([mid], { type: 'audio/midi' }), name);
  alert('MIDI exported: multi-track (Chords, Melody, Bass, Drums) with tempo and 4/4.');
}

function buildMidi(tracks, bpm, tpq) {
  const tempo = Math.round(60000000 / bpm);
  // Conductor track
  const condEvents = [
    { delta: 0, data: [0xFF, 0x51, 0x03, (tempo >> 16) & 0xFF, (tempo >> 8) & 0xFF, tempo & 0xFF] }, // tempo
    { delta: 0, data: [0xFF, 0x58, 0x04, 4, 2, 24, 8] }, // 4/4
    { delta: 0, data: [0xFF, 0x2F, 0x00] } // end
  ];
  const allTracks = [{ name: 'Conductor', events: condEvents.map(e => ({ time: 0, ...e })) }, ...tracks];

  const trackChunks = allTracks.map((tr, idx) => {
    let prev = 0;
    const bytes = [];
    // Track name
    if (tr.name && idx > 0) {
      const nameBytes = Array.from(tr.name).map(c => c.charCodeAt(0));
      bytes.push(...vlq(0), 0xFF, 0x03, nameBytes.length, ...nameBytes);
    }
    tr.events.forEach(ev => {
      const delta = Math.max(0, (ev.time || 0) - prev);
      prev = ev.time || 0;
      bytes.push(...vlq(delta));
      if (ev.type === 'on') bytes.push(0x90, ev.note, ev.vel);
      else if (ev.type === 'off') bytes.push(0x80, ev.note, 0);
      else if (ev.data) bytes.push(...ev.data);
    });
    // End of track
    bytes.push(...vlq(0), 0xFF, 0x2F, 0x00);
    const len = bytes.length;
    const chunk = [0x4D, 0x54, 0x72, 0x6B, (len >> 24) & 0xFF, (len >> 16) & 0xFF, (len >> 8) & 0xFF, len & 0xFF, ...bytes];
    return chunk;
  });

  const header = [0x4D, 0x54, 0x68, 0x64, 0x00, 0x00, 0x00, 0x06, 0x00, 0x01, (trackChunks.length >> 8) & 0xFF, trackChunks.length & 0xFF, (tpq >> 8) & 0xFF, tpq & 0xFF];
  const full = new Uint8Array([...header, ...trackChunks.flat()]);
  return full;
}
function vlq(n) {
  const bytes = [];
  bytes.push(n & 0x7F);
  n >>= 7;
  while (n > 0) {
    bytes.unshift((n & 0x7F) | 0x80);
    n >>= 7;
  }
  return bytes;
}

// UI wiring
document.getElementById('play').onclick = async () => {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: SAMPLE_RATE });
    compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -1;
    compressor.knee.value = 0;
    compressor.ratio.value = 20;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.25;
    masterGain = ctx.createGain();
    masterGain.connect(compressor);
    compressor.connect(ctx.destination);
    await loadSamples();
  }
  start();
};
document.getElementById('stop').onclick = stop;
document.getElementById('exportWav').onclick = () => exportWav(false);
document.getElementById('exportWavTail').onclick = () => exportWav(true);
document.getElementById('exportMid').onclick = exportMidi;

['bpm','key','chords','bars','recipe'].forEach(id => {
  document.getElementById(id).onchange = () => {
    state.bpm = +document.getElementById('bpm').value;
    state.key = +document.getElementById('key').value;
    state.chords = parseChords(document.getElementById('chords').value);
    state.bars = +document.getElementById('bars').value;
    state.recipe = document.getElementById('recipe').value;
    saveState();
  };
});
['muteChords','muteMelody','muteBass','muteDrums'].forEach(id => {
  document.getElementById(id).onchange = () => {
    state.mute.chords = document.getElementById('muteChords').checked;
    state.mute.melody = document.getElementById('muteMelody').checked;
    state.mute.bass = document.getElementById('muteBass').checked;
    state.mute.drums = document.getElementById('muteDrums').checked;
    saveState();
  };
});
['volChords','volMelody','volBass','volDrums'].forEach(id => {
  document.getElementById(id).oninput = () => {
    state.vol.chords = document.getElementById('volChords').value / 100;
    state.vol.melody = document.getElementById('volMelody').value / 100;
    state.vol.bass = document.getElementById('volBass').value / 100;
    state.vol.drums = document.getElementById('volDrums').value / 100;
    saveState();
  };
});

// Visibility
document.addEventListener('visibilitychange', () => {
  if (document.hidden && isPlaying) stop();
});

// Web MIDI
if (navigator.requestMIDIAccess) {
  navigator.requestMIDIAccess().then(access => {
    document.getElementById('midiStatus').textContent = 'MIDI: connected';
    access.inputs.forEach(input => {
      input.onmidimessage = msg => {
        const [st, note, vel] = msg.data;
        if ((st & 0xf0) === 0x90 && vel > 0 && ctx && isPlaying) {
          const locked = scaleLock(note, state.key);
          playNote('piano', locked, ctx.currentTime, 0.5, state.vol.melody);
        }
      };
    });
  }).catch(() => {
    document.getElementById('midiStatus').textContent = 'MIDI: unavailable (on-screen fallback)';
  });
}

loadState();
console.log('NextLevelFormDeskPro ready. Samples pinned to SHA', SHA);

// Acceptance check helper (for verification)
// 92 BPM, 8 bars, 48kHz: Math.round(8 * 4 * 60 / 92 * 48000) === 1001739
console.log('Exact samples for 92bpm 8bars:', Math.round(8 * 4 * 60 / 92 * 48000));
