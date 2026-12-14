// A shared noise recording, played through independent filters at different
// offsets. Even a busy intersection only needs one stereo traffic bus.
export function createAmbience(context, master) {
  const buffer = context.createBuffer(1, context.sampleRate * 5, context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

  function voice(type, frequency, stereo = false) {
    const source = context.createBufferSource(), filter = context.createBiquadFilter(), gain = context.createGain();
    const panner = stereo && context.createStereoPanner?.();
    source.buffer = buffer; filter.type = type; filter.frequency.value = frequency; gain.gain.value = 0;
    source.connect(filter); filter.connect(gain); gain.connect(panner || master);
    if (panner) panner.connect(master);
    return { source, gain: gain.gain, frequency: filter.frequency, pan: panner?.pan };
  }
  function loop(type, offset, response, stereo) {
    const layer = voice(type, 250, stereo);
    layer.source.loop = true;
    layer.source.start(0, offset);
    return (volume, frequency, pan = 0) => {
      const now = context.currentTime;
      layer.gain.setTargetAtTime(volume, now, response);
      if (frequency) layer.frequency.setTargetAtTime(frequency, now, response);
      layer.pan?.setTargetAtTime(pan, now, response);
    };
  }
  const hum = loop('lowpass', 0, .28), wind = loop('bandpass', 1.1, .24);
  const rain = loop('lowpass', 2.6, .16), tires = loop('bandpass', 3.8, .09, true);

  function impact(type, pitch, volume, delay, decay) {
    const { source, gain } = voice(type, pitch);
    const start = context.currentTime + delay;
    gain.setValueAtTime(volume, start);
    gain.exponentialRampToValueAtTime(.0001, start + decay);
    source.start(start, Math.random() * 4, decay);
  }
  let stride = 0, landed = false;
  return function update(frame, driving) {
    if (!frame) {
      hum(0); wind(0); rain(0); tires(0);
      stride = 0; landed = false;
      return;
    }
    const { player, cars, yaw, height, wet, grass, dt, time } = frame;
    const inside = player.interior?.inside;
    const open = inside ? .12 : driving ? .43 : 1;
    const altitude = Math.min(1, Math.max(0, height / 45));
    const gust = .75 + Math.sin(time * .49) * .15 + Math.sin(time * 1.3) * .1;
    hum((inside ? .057 : .117) * (1 - .6 * altitude), inside ? 170 : 325);
    wind(open * gust * (.019 + .093 * altitude + (player.parachute ? .13 : 0)), 370 + 380 * gust);
    rain(wet ? .061 * open : 0, inside ? 820 : driving ? 1900 : 6200);

    // Mix moving cars by proximity and road speed. The approaching side
    // of a pass is brighter than the receding side.
    let level = 0, side = 0, approach = 0;
    const rightX = Math.cos(yaw), rightZ = -Math.sin(yaw);
    for (const car of cars) {
      const x = car.x - player.x, y = car.y - player.y, z = car.z - player.z;
      const d2 = x * x + y * y + z * z;
      if (d2 > 40 * 40 || car.speed < .4) continue;
      const distance = Math.sqrt(1 + d2);
      const weight = Math.min(1, car.speed / 12) * (1 - d2 / 1600) / (1 + d2 / 55);
      level += weight;
      side += weight * (x * rightX + z * rightZ) / distance;
      approach += weight * (x * Math.sin(car.yaw) + z * Math.cos(car.yaw)) / distance;
    }
    const pitch = (wet ? 1600 : 920) * (inside ? .44 : 1);
    tires(.19 * open * Math.min(1.3, level), pitch * (1 + .27 * approach / (level || 1)), side / (level || 1));

    const landing = player.jumpPhase === 'land';
    const planted = !driving && !player.climb && !player.vault && !player.parachute;
    const pace = Math.min(11, player.speed);
    if (!planted || player.jumpPhase || pace < .3) stride = 0;
    else stride += dt * pace / (.55 + .18 * pace);
    if (planted && (stride >= 1 || (landing && !landed))) {
      stride %= 1;
      const splash = wet && !inside && !grass;
      const gain = landing ? 1.45 : .72 + pace * .042;
      const pitch = .91 + Math.random() * .18;
      impact('lowpass', (grass ? 185 : 285) * pitch, gain * .56, 0, .16);
      impact('bandpass', (grass ? 980 : splash ? 3400 : 1850) * pitch, gain * (splash ? .21 : .12), .017, splash ? .22 : .092);
    }
    landed = landing;
  };
}
