// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, onTestFinished, vi } from 'vitest';
import { HeartRateProfile } from '../../src/index';
import { createConnectedDevice } from '../__testsupport__/device-fixture';
import { readEnvironment, watchHeartRate } from '../examples/profiles';
import { compileProbes, controlProbe } from './snippet-compiler';

const pkg = join(import.meta.dirname, '../..');
const file = fileURLToPath(new URL('../examples/profiles.ts', import.meta.url));
const example = { name: file, text: readFileSync(file, 'utf8'), prefixLines: 0 };

it('compiles the consumer examples through the public package exports', () => {
  const control = controlProbe(join(pkg, 'tests/examples/__invalid_profile.ts'));
  const capabilities = {
    name: join(pkg, 'tests/examples/__profile_capabilities.ts'),
    prefixLines: 0,
    text: `import { EnvironmentProfile } from './profiles';
      declare const env: InstanceType<typeof EnvironmentProfile>;
      // @ts-expect-error temperature supports reads alone
      env.subscribeChar('temperature', () => {});
      // @ts-expect-error pressure is absent from the characteristic definitions
      env.readChar('pressure');`,
  };
  const diagnostics = compileProbes(pkg, [example, capabilities, control]);
  expect(diagnostics.filter((d) => d.fileName !== control.name)).toEqual([]);
  expect(diagnostics.some((d) => d.fileName === control.name)).toBe(true);
}, 30_000);

it('delivers decoded heart-rate notifications until the consumer stops', async () => {
  const { device, characteristic, addEventListener, stopNotifications } = createConnectedDevice();
  const requestDevice = vi.fn().mockResolvedValue(device.raw);
  vi.stubGlobal('navigator', { bluetooth: { requestDevice } });
  onTestFinished(() => { vi.unstubAllGlobals(); });
  const onReading = vi.fn();

  const stop = await watchHeartRate(onReading);
  await vi.waitFor(() => expect(addEventListener).toHaveBeenCalledOnce());
  expect(requestDevice).toHaveBeenCalledWith(expect.objectContaining({
    filters: [{ services: ['0000180d-0000-1000-8000-00805f9b34fb'] }],
  }));
  characteristic.value = new DataView(Uint8Array.from([0x00, 73]).buffer);
  const listener = addEventListener.mock.calls[0][1] as EventListener;
  listener({ target: characteristic } as unknown as Event);
  expect(onReading).toHaveBeenCalledWith(expect.objectContaining({ bpm: 73 }));
  stop();
  await vi.waitFor(() => expect(stopNotifications).toHaveBeenCalledOnce());
});

it('reads signed temperature and unsubscribes humidity notifications on stop', async () => {
  const { device } = createConnectedDevice();
  const stop = vi.fn();
  vi.spyOn(device, 'connect').mockResolvedValue(undefined);
  vi.spyOn(device, 'read').mockResolvedValue(new DataView(Uint8Array.from([0x38, 0xff]).buffer));
  const subscribe = vi.spyOn(device, 'subscribe').mockReturnValue(stop);
  const humidity = vi.fn();

  const reading = await readEnvironment(device, humidity);
  expect(reading.temperature).toBe(-2);
  const notify = subscribe.mock.calls[0][2];
  notify(new DataView(Uint8Array.from([0x10, 0x27]).buffer));
  expect(humidity).toHaveBeenCalledWith(100);
  reading.stop();
  expect(stop).toHaveBeenCalledOnce();
});

it('reads the heart-rate sensor location and resets its energy counter', async () => {
  const { device } = createConnectedDevice();
  const read = vi.spyOn(device, 'read').mockResolvedValue(new DataView(Uint8Array.from([2]).buffer));
  const write = vi.spyOn(device, 'write').mockResolvedValue(undefined);
  const profile = new HeartRateProfile(device);
  expect(await profile.readSensorLocation()).toBe(2);
  expect(read).toHaveBeenCalledWith('heart_rate', 'body_sensor_location');
  await profile.resetEnergyExpended();
  expect(write).toHaveBeenCalledWith('heart_rate', 'heart_rate_control_point', new Uint8Array([1]));
});
