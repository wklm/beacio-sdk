import {
  canonicalUUID,
  GATT_ASSIGNED_CHARACTERISTICS,
  GATT_ASSIGNED_SERVICES,
  UUID_RE,
} from '../gatt-registry.generated';
import { deviceProfiles } from './catalog';
import type { DeviceProfile, DeviceProfileId } from './catalog';
import { SWITCHBOT_GATT } from './switchbot';

type Model = DeviceProfile['models'][number]['id'];
type UUID = string | number;

export interface DeviceEvidence {
  /** An intentional model selection by the user, never the advertised name. */
  readonly model?: Model;
  readonly transport?:
    | 'ble-gatt'
    | 'advertisement-only'
    | 'commissioning-only'
    | 'zigbee'
    | 'wi-fi'
    | 'bluetooth-classic'
    | 'matter-ip';
  readonly authentication?: 'required' | 'none' | 'unknown';
  readonly advertisedServices?: ReadonlyArray<UUID>;
  /** A service's UUID and a single type byte. Do not supply addresses or payloads. */
  readonly serviceData?: ReadonlyArray<{ service: UUID; firstByte: number }>;
  /** Keep each observed service instance and its granted characteristics together. */
  readonly gatt?: ReadonlyArray<{ service: UUID; characteristics: ReadonlyArray<UUID> }>;
}

export interface DeviceMatch {
  readonly id: DeviceProfileId;
  readonly version: number;
  readonly model: Model | null;
  /** Confidence in the documented interface only. A match does not authorize an action. */
  readonly confidence: 'low' | 'medium' | 'high';
  readonly evidence: ReadonlyArray<
    'advertised-service' | 'service-type' | 'selected-model' | 'gatt-service' | 'characteristics'
  >;
  readonly missing: ReadonlyArray<'gatt-service' | 'characteristics' | 'model'>;
}

export interface DeviceIdentification {
  readonly kind: 'matched' | 'candidate' | 'ambiguous' | 'unknown' | 'auth-required' | 'not-gatt';
  readonly matches: ReadonlyArray<DeviceMatch>;
  readonly nextStep: string;
}

const unknown = (): DeviceIdentification => ({
  kind: 'unknown',
  matches: [],
  nextStep:
    'Keep custom GATT available. Ask for the model or protocol, then inspect granted services locally.',
});

// The SDK's general resolver accepts aliases from other tables. Here a service
// name must be an exact service, and a characteristic name a characteristic.
function uuid(input: UUID, table = GATT_ASSIGNED_SERVICES): string | undefined {
  if (typeof input === 'number') {
    return Number.isInteger(input) && input >= 0 && input <= 0xff_ff_ff_ff
      ? canonicalUUID(input)
      : undefined;
  }
  if (typeof input !== 'string' || input.length > 128) {
    return undefined;
  }
  const id = input.toLowerCase().replace(/^0x(?=(?:[a-f0-9]{4}|[a-f0-9]{8})$)/, '');
  if (UUID_RE.test(id)) {
    return id;
  }
  if (/^(?:[a-f0-9]{4}|[a-f0-9]{8})$/.test(id)) {
    return canonicalUUID(Number.parseInt(id, 16));
  }
  return Object.hasOwn(table, id) ? canonicalUUID(table[id]) : undefined;
}

function hasCharacteristics(profile: DeviceProfile, observed: ReadonlyArray<UUID>): boolean {
  const values = new Set(observed.map((id) => uuid(id, GATT_ASSIGNED_CHARACTERISTICS)));
  const test = (item: DeviceProfile['characteristics'][number]) => values.has(item.uuid);
  return profile.characteristicMatch === 'all'
    ? profile.characteristics.every(test)
    : profile.characteristics.some(test);
}

const modelCodes = deviceProfiles.flatMap((profile) => profile.models);
const modern = canonicalUUID(0xfd_3d);
const legacy = canonicalUUID(0x00_0d);

function switchBotEvidence(data: NonNullable<DeviceEvidence['serviceData']>) {
  const models = new Set<Model>();
  let unsupported = false;
  for (const item of data) {
    const service = uuid(item.service);
    if (service !== modern && service !== legacy) {
      continue;
    }
    const value = item.firstByte;
    const match =
      Number.isInteger(value) && value >= 0 && value <= 255
        ? modelCodes.find((model) => model.typeCodes.includes(value & 0x7f))
        : undefined;
    // The change from 000D to FD3D is documented for the original Curtain.
    if (!match || (service === legacy && match.id !== 'switchbot-curtain')) {
      unsupported = true;
    } else {
      models.add(match.id);
    }
  }
  return { models, unsupported };
}

/**
 * Match one device locally. Names, MAC addresses, signal strength and raw
 * payloads are neither required nor returned. Multiple standard services on
 * one device are independent matches. A shared vendor UUID needs model evidence.
 */
export function identifyDevice(input: DeviceEvidence): DeviceIdentification {
  if (!input || typeof input !== 'object') {
    return unknown();
  }
  if (input.transport !== undefined && input.transport !== 'ble-gatt') {
    if (
      ![
        'advertisement-only',
        'commissioning-only',
        'zigbee',
        'wi-fi',
        'bluetooth-classic',
        'matter-ip',
      ].includes(input.transport)
    ) {
      return unknown();
    }
    return {
      kind: 'not-gatt',
      matches: [],
      nextStep:
        input.transport === 'advertisement-only'
          ? 'Check for permitted advertisement data. This interface cannot receive GATT commands.'
          : 'Use the documented operational transport. Pairing over BLE alone does not establish a GATT interface.',
    };
  }
  if (input.authentication === 'required') {
    return {
      kind: 'auth-required',
      matches: [],
      nextStep: 'Use the vendor-supported authorization flow. Stop writes until authorized.',
    };
  }

  const { model, advertisedServices = [], serviceData = [], gatt = [] } = input;
  if (
    ![advertisedServices, serviceData, gatt].every(Array.isArray) ||
    Array.from(serviceData).some((item) => !item) ||
    gatt.some((item) => !item || !Array.isArray(item.characteristics)) ||
    (input.authentication !== undefined &&
      input.authentication !== 'none' &&
      input.authentication !== 'unknown') ||
    (model !== undefined && !modelCodes.some((item) => item.id === model))
  ) {
    return unknown();
  }
  const { models, unsupported } = switchBotEvidence(serviceData);
  const [advertisedModel] = models;
  if (
    models.size > 1 ||
    (model !== undefined && advertisedModel && model !== advertisedModel) ||
    (unsupported && (model || advertisedModel))
  ) {
    return {
      kind: 'ambiguous',
      matches: [],
      nextStep:
        'Model evidence conflicts. Verify the selected device and protocol before sending any command.',
    };
  }
  const selected = model ?? advertisedModel;
  const advertised = new Set(advertisedServices.map((id) => uuid(id)));
  const matches: Array<DeviceMatch> = [];
  let ambiguous = false;
  for (const profile of deviceProfiles) {
    const vendor = profile.service === SWITCHBOT_GATT.service;
    if (
      vendor &&
      (unsupported || (selected && !profile.models.some((item) => item.id === selected)))
    ) {
      continue;
    }
    const evidence: Array<DeviceMatch['evidence'][number]> = [];
    const missing: Array<DeviceMatch['missing'][number]> = [];
    if (advertised.has(profile.service)) {
      evidence.push('advertised-service');
    }
    if (vendor && advertisedModel) {
      evidence.push('service-type');
    }
    if (vendor && model) {
      evidence.push('selected-model');
    }
    const services = gatt.filter((item) => uuid(item.service) === profile.service);
    if (services.length) {
      evidence.push('gatt-service');
    } else if (evidence.length === 0) {
      continue;
    } else {
      missing.push('gatt-service');
    }
    if (services.some((instance) => hasCharacteristics(profile, instance.characteristics))) {
      evidence.push('characteristics');
    } else {
      missing.push('characteristics');
    }
    if (vendor && !selected) {
      ambiguous = true;
      missing.push('model');
    }
    matches.push({
      id: profile.id,
      version: profile.version,
      model: vendor ? (selected ?? null) : null,
      confidence: missing.length ? 'low' : vendor && !advertisedModel ? 'medium' : 'high',
      evidence,
      missing,
    });
  }
  if (!matches.length) {
    return unknown();
  }
  if (ambiguous) {
    return {
      kind: 'ambiguous',
      matches,
      nextStep:
        'Several products share this service. Confirm the exact model before sending commands.',
    };
  }
  if (matches.some((match) => !match.missing.length)) {
    return {
      kind: 'matched',
      matches,
      nextStep:
        'Use only complete matches. Check properties, firmware, authorization and consent separately.',
    };
  }
  return {
    kind: 'candidate',
    matches,
    nextStep: 'Check the missing evidence. A new service grant requires a fresh chooser action.',
  };
}
