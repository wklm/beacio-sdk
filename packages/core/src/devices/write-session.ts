import { BeacioError } from '../errors';
import { bytes } from './bytes';
import type { DevicePacket } from './bytes';
import { deviceProfiles } from './catalog';
import type { DeviceOperation, DeviceProfileId } from './catalog';
import { encodeCurtainPosition } from './curtain';
import { encodeSwitchBotCommand, SWITCHBOT_GATT } from './switchbot';

type Request = Extract<DeviceOperation, { requestHex: string }>;
type Action = Exclude<Request, { effect: 'read' }>['id'];

export interface WriteSession {
  /** Replace the approved actions after the user confirms this target and scope. */
  grant(operationIds: ReadonlyArray<Action>): void;
  /** Clear all approvals. A write already submitted to Bluetooth cannot be cancelled. */
  revoke(): void;
  /** Send one documented request, consuming per-write consent before dispatch. No retries. */
  send(
    operation: Request['id'],
    packet: DevicePacket,
    characteristic: BluetoothRemoteGATTCharacteristic,
  ): Promise<void>;
}

// Take private copies once. Editing a displayed catalog row must never change authorization.
const profiles = deviceProfiles
  .filter(({ service }) => service === SWITCHBOT_GATT.service)
  .map(({ id, operations }) => ({
    id,
    requests: operations
      .filter((operation): operation is Request => operation.requestHex !== undefined)
      .map((operation) => ({ ...operation })),
  }));

function refuse(message: string): never {
  throw new BeacioError('CONSENT_REQUIRED', message);
}

/** Re-encode the variable fields and check the whole frame, including model-specific opcodes. */
function matches(profile: DeviceProfileId, operation: Request, frame: Uint8Array): boolean {
  if (operation.effect === 'read') {
    // All supported queries are fixed. A movement labelled "status" must never get through.
    return (
      operation.requestHex === Array.from(frame, (v) => v.toString(16).padStart(2, '0')).join('')
    );
  }

  const action = operation.id;
  let expected: Uint8Array;
  if (profile === 'switchbot-curtain' && action === 'position') {
    expected = encodeCurtainPosition(profile, frame[6]);
  } else if (profile === 'switchbot-curtain-3' && action === 'position') {
    expected = encodeCurtainPosition(profile, frame[6], frame[5] === 1 ? 'low' : 'high');
  } else if (profile === 'switchbot-blind-tilt' && action === 'tilt') {
    const format = frame[4] === 1 ? 'individual' : frame[5] === 1 ? 'unified-slow' : 'unified';
    expected = encodeSwitchBotCommand({ model: profile, action, position: frame[6], format });
  } else if (profile === 'switchbot-color-bulb' && action === 'rgb') {
    expected = encodeSwitchBotCommand({
      model: profile,
      action,
      brightness: frame[5],
      red: frame[6],
      green: frame[7],
      blue: frame[8],
    });
  } else if (profile === 'switchbot-color-bulb' && action === 'power') {
    expected = encodeSwitchBotCommand({ model: profile, action, on: frame[4] === 1 });
  } else if (profile === 'switchbot-plug-mini' && action === 'power') {
    // US and JP share exactly this two-state command. No other region is in this profile.
    expected = encodeSwitchBotCommand({
      model: 'switchbot-plug-mini-us',
      action,
      on: frame[5] === 0x80,
    });
  } else {
    return false;
  }
  return frame.length === expected.length && frame.every((value, i) => value === expected[i]);
}

/**
 * Bind in-memory consent to an existing Web Bluetooth connection and a model the user has verified.
 * The app obtains consent and calls grant. This helper never opens a chooser or a confirmation UI.
 * Start a new session after a disconnect or target change. Custom protocols can use GATT directly.
 */
export function createWriteSession({
  device,
  profile,
}: {
  device: BluetoothDevice;
  profile: DeviceProfileId;
}): WriteSession {
  const id = device?.id;
  const gatt = device?.gatt;
  const supported = profiles.find((candidate) => candidate.id === profile);
  if (!supported) {
    refuse('Choose a documented command profile for the verified model.');
  }
  if (
    typeof id !== 'string' ||
    !id ||
    !gatt?.connected ||
    typeof device.addEventListener !== 'function' ||
    typeof device.removeEventListener !== 'function'
  ) {
    refuse('Select and connect the intended Bluetooth device first.');
  }
  const { requests } = supported;
  const grants = new Set<Action>();
  let ended = false;
  let target: BluetoothRemoteGATTCharacteristic | undefined;

  function revoke(): void {
    grants.clear();
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', revoke);
    }
  }

  function end(): void {
    ended = true;
    revoke();
    device.removeEventListener('gattserverdisconnected', end);
  }

  function checkConnection(): void {
    if (ended || device.id !== id || device.gatt !== gatt || !gatt?.connected) {
      end();
      refuse('This connection ended. Verify the target and start a new write session.');
    }
  }

  device.addEventListener('gattserverdisconnected', end);
  return {
    grant(operationIds) {
      checkConnection();
      revoke();
      if (!Array.isArray(operationIds)) {
        refuse('Supply a list of approved actions.');
      }
      const next = new Set<Action>(operationIds);
      for (const id of next) {
        if (!requests.some((operation) => operation.effect !== 'read' && operation.id === id)) {
          refuse('Select only actions documented for the verified model.');
        }
      }
      for (const id of next) {
        grants.add(id);
      }
      // A restored page can retain its JavaScript heap. Approval must not survive navigation.
      if (typeof window !== 'undefined') {
        window.addEventListener('pagehide', revoke);
      }
    },
    revoke,
    async send(operation, packet, characteristic) {
      checkConnection();
      if (
        (target && target !== characteristic) ||
        characteristic?.service?.device !== device ||
        characteristic.service.uuid !== SWITCHBOT_GATT.service ||
        characteristic.uuid !== SWITCHBOT_GATT.write ||
        !characteristic.properties?.write ||
        typeof characteristic.writeValueWithResponse !== 'function'
      ) {
        end();
        refuse('The write target changed. Verify the device, service and writable characteristic.');
      }
      target = characteristic;
      const request = requests.find(({ id }) => id === operation);
      if (!request) {
        refuse('Choose an operation documented for the verified model.');
      }
      if (request.effect !== 'read') {
        if (!grants.has(request.id)) {
          refuse('The user has not approved this action on this connection.');
        }
        if (request.confirmation === 'per-write') {
          grants.delete(request.id);
        }
      }

      // Validate and dispatch the same private snapshot, including for views with an offset.
      const view = bytes(packet);
      if (view.length > 20) {
        throw new RangeError('Expected a single SwitchBot command.');
      }
      const frame = view.slice();
      if (!matches(profile, request, frame)) {
        throw new BeacioError(
          'INVALID_PARAMETER',
          'Packet does not match the selected operation and model.',
        );
      }
      await characteristic.writeValueWithResponse(frame);
    },
  };
}
