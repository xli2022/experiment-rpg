import test from 'node:test';
import assert from 'node:assert/strict';
import { GameAudio } from '../src/engine/audio.js';

function harness(t) {
  const contexts = [], previous = globalThis.window;
  const parameter = (value = 0) => ({ value, setTargetAtTime(value) { this.value = value; }, setValueAtTime(value) { this.value = value; }, exponentialRampToValueAtTime(value) { this.value = value; } });
  const node = () => ({ connect() {}, start() {}, stop() {}, gain: parameter(), frequency: parameter() });
  class AudioContext {
    constructor() { this.state = 'suspended'; this.currentTime = 0; this.sampleRate = 10; this.oscillators = []; this.resumes = 0; contexts.push(this); }
    createGain() { return node(); }
    createOscillator() { const oscillator = node(); this.oscillators.push(oscillator); return oscillator; }
    createBiquadFilter() { return node(); }
    createBuffer() { return { getChannelData: () => new Float32Array(20) }; }
    sources = [];
    createBufferSource() {
      const source = node();
      source.connect = filter => { source.filter = filter; };
      this.sources.push(source);
      return source;
    }
    createStereoPanner() { return this.panner = { ...node(), pan: parameter() }; }
    resume() { this.resumes++; this.state = 'running'; return Promise.resolve(); }
  }
  globalThis.window = { AudioContext };
  t.after(() => { if (previous === undefined) delete globalThis.window; else globalThis.window = previous; });
  return { audio: new GameAudio(), contexts };
}

test('sound defaults on but preference changes do not start audio before the start gesture', t => {
  const { audio, contexts } = harness(t);
  assert.equal(audio.enabled, true);
  audio.shot(); audio.update(12, true);
  assert.equal(contexts.length, 0);
  assert.equal(audio.toggle(), false);
  audio.init();
  assert.equal(contexts.length, 0, 'muting before starting must suppress audio initialization');
  assert.equal(audio.toggle(), true);
  assert.equal(contexts.length, 0, 'enabling the preference alone must not start playback');
  audio.init();
  assert.equal(contexts.length, 1);
  assert.equal(audio.context.state, 'running');
  assert.equal(audio.master.gain.value, .23);
});

test('muting suppresses effects and engine sound while unmuting reuses the initialized context', t => {
  const { audio, contexts } = harness(t);
  audio.init(); audio.update(15, true); audio.hit();
  assert.ok(audio.engineGain.gain.value > 0);
  assert.equal(audio.context.oscillators.length, 2);
  audio.toggle(); audio.update(15, true); audio.shot(); audio.init();
  assert.equal(audio.master.gain.value, 0);
  assert.equal(audio.engineGain.gain.value, 0);
  assert.equal(audio.context.oscillators.length, 2, 'muted effects should not schedule oscillators');
  audio.context.state = 'suspended';
  audio.toggle(); audio.init(); audio.update(15, true); audio.hit();
  assert.equal(contexts.length, 1);
  assert.equal(audio.context.resumes, 2);
  assert.equal(audio.master.gain.value, .23);
  assert.ok(audio.engineGain.gain.value > 0);
  assert.equal(audio.context.oscillators.length, 3);
});

test('a browser without Web Audio can start and keep its sound preference without errors', t => {
  const { audio } = harness(t);
  delete globalThis.window.AudioContext;
  assert.doesNotThrow(() => { audio.init(); audio.shot(); audio.update(20, true); audio.toggle(); audio.init(); });
  assert.equal(audio.context, null);
  assert.equal(audio.enabled, false);
});

test('traffic follows camera orientation and street sounds recede indoors and pause in menus', t => {
  const { audio } = harness(t);
  audio.init();
  const player = { x: 0, y: 0, z: 0, speed: 0 };
  const scene = { player, cars: [{ x: 4, y: 0, z: 0, speed: 8, yaw: 0 }], wet: true, yaw: 0, time: 0, dt: .05, height: 0 };
  const { panner, sources } = audio.context;
  audio.update(0, false, scene);
  assert.ok(panner.pan.value > .8);
  const rain = sources[2].filter;
  const outside = rain.frequency.value;
  player.interior = { inside: true };
  audio.update(0, false, { ...scene, yaw: Math.PI });
  assert.ok(panner.pan.value < -.8);
  assert.ok(rain.frequency.value < outside);
  audio.update(0, false);
  assert.equal(panner.pan.value, 0);
});

test('walking impacts follow distance, stop in air, and land only once', t => {
  const { audio } = harness(t);
  audio.init();
  const player = { x: 0, y: 0, z: 0, speed: 3, jumpPhase: '' };
  const frame = { player, cars: [], yaw: 0, time: 0, dt: .05, height: 0 };
  const sources = audio.context.sources;
  const voices = sources.length;
  const walk = driving => { for (let i = 0; i < 8; i++) audio.update(0, driving, frame); };
  walk(true);
  assert.equal(sources.length, voices);
  walk(false);
  assert.equal(sources.length, voices + 2);
  const dry = sources.at(-1).filter.frequency.value;
  player.jumpPhase = 'fall';
  walk(false);
  assert.equal(sources.length, voices + 2);
  player.jumpPhase = 'land'; frame.wet = true;
  walk(false);
  assert.equal(sources.length, voices + 4);
  assert.ok(sources.at(-1).filter.frequency.value > dry);
  audio.toggle(); player.jumpPhase = '';
  walk(false);
  assert.equal(sources.length, voices + 4);
});
