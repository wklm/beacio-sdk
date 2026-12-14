import { HEART_RATE_SERVICES } from '../profiles/heart-rate';
import { NUS_SERVICES } from '../profiles/nordic-uart';
import { resolveUUID } from '../uuid';
import type { CurtainModel } from './curtain';
import type { DeviceReading } from './measurements';
import { SWITCHBOT_GATT } from './switchbot';
import type { SwitchBotCommand } from './switchbot';
import { characteristicSources, nordic, pySwitchbot, standardSources, vendor } from './sources';
import type { DeviceSource } from './sources';

export type DeviceProfileId =
  | CurtainModel
  | 'switchbot-blind-tilt'
  | 'switchbot-color-bulb'
  | 'switchbot-plug-mini'
  | 'nordic-uart'
  | 'heart-rate'
  | 'battery'
  | 'cycling-speed-and-cadence'
  | 'environmental-sensing';

type SwitchBotModel = CurtainModel | SwitchBotCommand['model'];

interface Model {
  readonly id: SwitchBotModel;
  /** Low seven bits of byte zero of SwitchBot service data, excluding the service UUID. */
  readonly typeCodes: ReadonlyArray<number>;
}

interface Characteristic {
  readonly uuid: string;
  /** Intended operation, subject to the properties and permission of the actual characteristic. */
  readonly operation: 'read' | 'notify' | 'write' | 'writeWithoutResponse';
}

type Query = 'info' | 'status';
type Actuator = Exclude<SwitchBotCommand['action'], Query> | 'position';

interface Example {
  readonly responseHex: string;
  readonly meaning: string;
}

/**
 * The effect describes a protocol operation. A read-only query may itself
 * travel over a writable GATT characteristic. All examples use hex bytes.
 */
export type DeviceOperation = Example &
  (
    | {
        readonly id: Query;
        readonly effect: 'read';
        readonly confirmation: 'read-only';
        readonly requestHex: string;
      }
    | {
        readonly id: Exclude<DeviceReading['kind'], 'nordic-uart'>;
        readonly effect: 'read';
        readonly confirmation: 'read-only';
        readonly requestHex?: never;
      }
    | {
        /** Only the received bytes are known. UART commands belong to the application. */
        readonly id: 'nordic-uart';
        readonly effect: 'read';
        readonly confirmation: 'application-defined';
        readonly requestHex?: never;
      }
    | {
        readonly id: Actuator;
        readonly effect: 'actuate';
        readonly confirmation: 'connection-session' | 'per-write';
        readonly requestHex: string;
      }
    | {
        /** Includes loads whose safety implications are unknown. */
        readonly id: Actuator;
        readonly effect: 'actuate-critical';
        readonly confirmation: 'per-write';
        readonly requestHex: string;
      }
  );

/** A documented interface. Matching it never establishes authorization to write. */
export interface DeviceProfile {
  readonly id: DeviceProfileId;
  readonly version: number;
  readonly name: string;
  readonly service: string;
  readonly characteristics: ReadonlyArray<Characteristic>;
  readonly characteristicMatch: 'all' | 'any';
  /** Empty for protocol-level profiles that do not identify a physical model. */
  readonly models: ReadonlyArray<Model>;
  readonly authentication: 'unencrypted-examples' | 'implementation-dependent';
  readonly firmware: string;
  readonly observedFirmware: string | null;
  readonly hardwareTested: boolean;
  readonly operations: ReadonlyArray<DeviceOperation>;
  readonly sources: ReadonlyArray<DeviceSource>;
}

const base = {
  version: 1,
  characteristicMatch: 'all',
  hardwareTested: false,
  observedFirmware: null,
} as const;

const switchBot = {
  ...base,
  authentication: 'unencrypted-examples',
  service: SWITCHBOT_GATT.service,
  characteristics: [
    { uuid: SWITCHBOT_GATT.write, operation: 'write' },
    { uuid: SWITCHBOT_GATT.notify, operation: 'notify' },
  ],
} as const;

function vendorSources(file: string, extra?: string): Array<DeviceSource> {
  return [
    vendor(`devicetypes/${file}.md`),
    vendor('README.md'),
    pySwitchbot('switchbot/devices/device.py'),
    ...(extra ? [pySwitchbot(`switchbot/devices/${extra}.py`)] : []),
  ];
}

const standard = {
  ...base,
  models: [],
  authentication: 'implementation-dependent',
  firmware:
    'This profile identifies a service. Check the actual properties and security requirements.',
} as const;

function characteristic(name: string, operation: Characteristic['operation']): Characteristic {
  return { uuid: resolveUUID(name, 'characteristic'), operation };
}

const curtainStatus: DeviceOperation = {
  id: 'status',
  effect: 'read',
  confirmation: 'read-only',
  requestHex: '570f468101',
  responseHex: '01000001314e0000',
  meaning: 'One curtain, stationary at 49% closed, battery 78%.',
};

/**
 * Plain, JSON-serializable facts for local use. An application can always use
 * another protocol. No Bluetooth, network or filesystem access is performed.
 */
export const deviceProfiles: ReadonlyArray<DeviceProfile> = [
  {
    ...switchBot,
    id: 'switchbot-curtain',
    name: 'SwitchBot Curtain',
    models: [{ id: 'switchbot-curtain', typeCodes: [0x63, 0x43] }],
    firmware:
      'Version 4.6 changed service data from 000D to FD3D and removed the advertised 128-bit list. Confirm calibration and chain scope. No verified firmware range.',
    sources: vendorSources('curtain', 'curtain'),
    operations: [
      {
        id: 'info',
        effect: 'read',
        confirmation: 'read-only',
        requestHex: '5702',
        responseHex: '014e210170046400',
        meaning: 'One calibrated curtain at 100% closed. Firmware byte 21 hex.',
      },
      {
        id: 'position',
        effect: 'actuate',
        confirmation: 'connection-session',
        requestHex: '570f450105ff32',
        responseHex: '016400',
        meaning:
          'Request 50% closed for the entire chain. The acknowledgement still shows 100%. Read status again.',
      },
      curtainStatus,
    ],
  },
  {
    ...switchBot,
    id: 'switchbot-curtain-3',
    name: 'SwitchBot Curtain 3',
    models: [{ id: 'switchbot-curtain-3', typeCodes: [0x7b, 0x5b] }],
    firmware:
      'This model documents speed 00 high or 01 low. Confirm calibration, direction and chain scope. No verified firmware range.',
    sources: vendorSources('curtain3', 'curtain'),
    operations: [
      {
        id: 'info',
        effect: 'read',
        confirmation: 'read-only',
        requestHex: '5702',
        responseHex: '015d0901f00c0000',
        meaning:
          'One calibrated curtain at 0% closed with reversed direction. Firmware byte 09 hex.',
      },
      {
        id: 'position',
        effect: 'actuate',
        confirmation: 'connection-session',
        requestHex: '570f4501050032',
        responseHex: '010000',
        meaning:
          'Request 50% closed at high speed for the entire chain. Verify the final state separately.',
      },
      curtainStatus,
    ],
  },
  {
    ...switchBot,
    id: 'switchbot-blind-tilt',
    name: 'SwitchBot Blind Tilt',
    models: [{ id: 'switchbot-blind-tilt', typeCodes: [0x78, 0x58] }],
    firmware:
      'Individual and unified formats vary by firmware. Require a known format and calibration. Never try the other command on failure.',
    sources: vendorSources('blindtilt', 'blind_tilt'),
    operations: [
      {
        id: 'info',
        effect: 'read',
        confirmation: 'read-only',
        requestHex: '5702',
        responseHex: '01502a0100043200',
        meaning: 'Sample calibrated, stationary blind at tilt 50 (open).',
      },
      {
        id: 'tilt',
        effect: 'actuate',
        confirmation: 'connection-session',
        requestHex: '570f4501010132',
        responseHex: '01',
        meaning:
          'Individual open command. Tilt 0 closes down, 100 closes up. Verify with a new info request.',
      },
    ],
  },
  {
    ...switchBot,
    id: 'switchbot-color-bulb',
    name: 'SwitchBot Color Bulb',
    models: [{ id: 'switchbot-color-bulb', typeCodes: [0x75, 0x55] }],
    firmware:
      'Applies to Color Bulb with the documented BLE interface. Other lights can share its service.',
    sources: vendorSources('colorbulb'),
    operations: [
      {
        id: 'status',
        effect: 'read',
        confirmation: 'read-only',
        requestHex: '570f4801',
        responseHex: '0180200000ff0000ffff02',
        meaning: 'On, 32% brightness, blue.',
      },
      {
        id: 'power',
        effect: 'actuate',
        confirmation: 'connection-session',
        requestHex: '570f470102',
        responseHex: '010032ff00000000ffff02',
        meaning: 'Request power off. Confirm with a fresh status query.',
      },
      {
        id: 'rgb',
        effect: 'actuate',
        confirmation: 'connection-session',
        requestHex: '570f470112320000ff',
        responseHex: '0180320000ff0000ffff02',
        meaning: 'Request blue at 50% brightness.',
      },
    ],
  },
  {
    ...switchBot,
    id: 'switchbot-plug-mini',
    name: 'SwitchBot Plug Mini (US or JP)',
    models: [
      { id: 'switchbot-plug-mini-us', typeCodes: [0x67, 0x47] },
      { id: 'switchbot-plug-mini-jp', typeCodes: [0x6a, 0x4a] },
    ],
    firmware:
      'US and JP models share this protocol. Do not infer support for EU, IT or other variants. Confirm the attached load.',
    sources: vendorSources('plugmini'),
    operations: [
      {
        id: 'status',
        effect: 'read',
        confirmation: 'read-only',
        requestHex: '570f5101',
        responseHex: '0180',
        meaning: 'Power is on.',
      },
      {
        id: 'power',
        effect: 'actuate-critical',
        confirmation: 'per-write',
        requestHex: '570f50010100',
        responseHex: '0100',
        meaning:
          'Request power off. Identify the load and confirm each power change. Verify with a fresh query.',
      },
    ],
  },
  {
    ...standard,
    id: 'nordic-uart',
    name: 'Nordic UART Service',
    firmware:
      'Authentication can be enabled in firmware. UART transports arbitrary bytes. Require the device application protocol for commands.',
    service: NUS_SERVICES[0],
    characteristics: [
      { uuid: '6e400003-b5a3-f393-e0a9-e50e24dcca9e', operation: 'notify' },
      { uuid: '6e400002-b5a3-f393-e0a9-e50e24dcca9e', operation: 'writeWithoutResponse' },
    ],
    sources: [
      nordic('include/bluetooth/services/nus.h'),
      nordic('subsys/bluetooth/services/nus.c'),
    ],
    operations: [
      {
        id: 'nordic-uart',
        effect: 'read',
        confirmation: 'application-defined',
        responseHex: '000aff',
        meaning: 'Three opaque TX bytes. No application command or message framing is implied.',
      },
    ],
  },
  {
    ...standard,
    id: 'heart-rate',
    name: 'Heart Rate Service',
    service: HEART_RATE_SERVICES[0],
    characteristics: [characteristic('heart_rate_measurement', 'notify')],
    sources: [standardSources.heartRate, ...characteristicSources],
    operations: [
      {
        id: 'heart-rate',
        effect: 'read',
        confirmation: 'read-only',
        responseHex: '0048',
        meaning:
          'Live reading of 72 bpm. Recorded history and sleep metrics require separate evidence.',
      },
    ],
  },
  {
    ...standard,
    id: 'battery',
    name: 'Battery Service',
    service: resolveUUID('battery_service', 'service'),
    characteristics: [characteristic('battery_level', 'read')],
    sources: [standardSources.battery, ...characteristicSources],
    operations: [
      {
        id: 'battery',
        effect: 'read',
        confirmation: 'read-only',
        responseHex: '57',
        meaning: 'Battery level 87%.',
      },
    ],
  },
  {
    ...standard,
    id: 'cycling-speed-and-cadence',
    name: 'Cycling Speed and Cadence Service',
    service: resolveUUID('cycling_speed_and_cadence', 'service'),
    characteristics: [characteristic('csc_measurement', 'notify')],
    sources: [standardSources.cycling, ...characteristicSources],
    operations: [
      {
        id: 'cycling-speed-and-cadence',
        effect: 'read',
        confirmation: 'read-only',
        responseHex: '0301000000000402000008',
        meaning:
          'Wheel count 1 at 1024 ticks, crank count 2 at 2048 ticks. Compare samples to compute rates.',
      },
    ],
  },
  {
    ...standard,
    id: 'environmental-sensing',
    name: 'Environmental Sensing Service',
    service: resolveUUID('environmental_sensing', 'service'),
    characteristicMatch: 'any',
    characteristics: [characteristic('temperature', 'read'), characteristic('humidity', 'read')],
    sources: [standardSources.environment, ...characteristicSources],
    operations: [
      {
        id: 'temperature',
        effect: 'read',
        confirmation: 'read-only',
        responseHex: '2efb',
        meaning: 'Temperature −12.34 °C.',
      },
      {
        id: 'humidity',
        effect: 'read',
        confirmation: 'read-only',
        responseHex: '8813',
        meaning: 'Relative humidity 50%.',
      },
    ],
  },
];
