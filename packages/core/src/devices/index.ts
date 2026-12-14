/** Optional local evidence, packet codecs and write consent for an existing connection. */
export {
  deviceProfiles,
  type DeviceOperation,
  type DeviceProfile,
  type DeviceProfileId,
} from './catalog';
export { createWriteSession, type WriteSession } from './write-session';
export type { DeviceSource } from './sources';
export type { DevicePacket } from './bytes';
export {
  identifyDevice,
  type DeviceEvidence,
  type DeviceIdentification,
  type DeviceMatch,
} from './identify';
export {
  decodeCurtainReply,
  encodeCurtainPosition,
  encodeCurtainQuery,
  type CurtainModel,
  type CurtainReply,
} from './curtain';
export {
  SWITCHBOT_GATT,
  decodeSwitchBotReply,
  encodeSwitchBotCommand,
  type SwitchBotCommand,
  type SwitchBotReply,
} from './switchbot';
export { decodeDeviceReading, type DeviceReading } from './measurements';
