import { Beacio, HeartRateProfile } from '@beacio/core';
import type { BeacioDevice, HeartRateData } from '@beacio/core';
import { defineProfile } from '@beacio/core/profiles';

// Call from a click or tap handler.
export async function watchHeartRate(onReading: (reading: HeartRateData) => void) {
  const device = await new Beacio().requestDevice({ filters: [{ services: ['heart_rate'] }] });
  const profile = new HeartRateProfile(device);
  await profile.connect();
  profile.onHeartRate(onReading);
  return () => profile.stop();
}

export const EnvironmentProfile = defineProfile({
  name: 'Environment',
  service: '181a',
  characteristics: {
    temperature: {
      uuid: '2a6e',
      capabilities: ['read'],
      parse: (value) => value.getInt16(0, true) / 100,
    },
    humidity: {
      uuid: '2a6f',
      capabilities: ['read', 'notify'],
      parse: (value) => value.getUint16(0, true) / 100,
    },
  },
});

export async function readEnvironment(device: BeacioDevice, onHumidity: (percent: number) => void) {
  const profile = new EnvironmentProfile(device);
  await profile.connect();
  const temperature = await profile.readChar('temperature');
  profile.subscribeChar('humidity', onHumidity);
  return { temperature, stop: () => profile.stop() };
}
