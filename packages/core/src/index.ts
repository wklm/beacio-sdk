export { Beacio } from './beacio';
export { BeacioDevice } from './device';
export { chunkSize, clampChunkSize } from './write-chunker';
export type { ChunkSize } from './write-chunker';
export { writeInWindows } from './write-windows';
export type {
  WindowedWriteTarget,
  WriteInWindowsOptions,
  WriteInWindowsProgress,
  WriteInWindowsResult,
} from './write-windows';
export { clampPercent } from './units';
export type { Percentage } from './units';
export { BeacioError, DEFAULT_RETRY_OPTIONS, isAbortError } from './errors';
export type { RetryOptions, BeacioErrorCode } from './errors';
export { DEFAULT_BEACIO_OPTIONS } from './types';
export {
  resolveUUID,
  getServiceName,
  getCharacteristicName,
  getDisplayName,
  BluetoothUUID,
  canonicalUUID,
  getDescriptor,
} from './uuid';
export { detectPlatform, getBluetoothAPI } from './platform';
export { SETUP_URL } from './urls';
export { BEACIO_EVENTS } from './events';
export type { BeacioEventName } from './events';
export { readUint8, readUint16LE } from './dataview-helpers';
export type {
  ActiveSubscription,
  AutoReconnectOptions,
  BackgroundConnectionOptions,
  ConnectOptions,
  BackgroundRegistration,
  BackgroundRegistrationType,
  BeaconScanFilter,
  BeaconScanningOptions,
  CharacteristicNotificationOptions,
  ConditionDecoder,
  ConditionOperator,
  Platform,
  BeacioOptions,
  RequestDeviceOptions,
  BluetoothLEScanFilter,
  DeviceErrorContext,
  DisconnectReason,
  NativeOverflowEvent,
  NotificationCallback,
  SubscribeOptions,
  NotificationOptions,
  NotificationOverflowStrategy,
  QueueOverflowEvent,
  ReadOptions,
  NotificationCondition,
  NotificationPermissionState,
  NotificationTemplate,
  ReplyActionConfig,
  SubscriptionLostEvent,
  BeacioBackgroundSync,
  BeacioPeripheral,
  BeacioPeripheralAdvertisingOptions,
  BeacioPeripheralCharacteristicDefinition,
  BeacioPeripheralCharacteristicProperty,
  BeacioPeripheralCharacteristicRecord,
  BeacioPeripheralConnectionStateChange,
  BeacioPeripheralEventMap,
  BeacioPeripheralNotificationReady,
  BeacioPeripheralServiceDefinition,
  BeacioPeripheralServiceRecord,
  BeacioPeripheralSendOptions,
  BeacioPeripheralSendResult,
  BeacioPeripheralSubscriptionChange,
  BeacioPeripheralWriteRequest,
  WriteMode,
  WriteAutoOptions,
  WriteAutoResult,
  WriteOptions,
  WriteFragmentedOptions,
  WriteFragmentedResult,
  WriteLargeOptions,
  WriteLargeResult,
  WriteLimits,
} from './types';
export type {
  BackgroundProgram,
  BackgroundProgramCycle,
  BackgroundProgramReply,
  BackgroundProgramSplitTimer,
  BackgroundProgramStop,
  BackgroundProgramTimer,
  BackgroundProgramUniformTimer,
  BackgroundProgramWindowOnlyTimer,
  BeacioBackgroundPrograms,
} from './background-program';
export type {
  BackgroundRuleInit,
  BackgroundRuleSendInit,
  BackgroundRuleSetupInit,
  BackgroundRuleStatus,
  BackgroundRuleStopInit,
  BackgroundRuleWhenInit,
} from './background-rule';

// Typed device profiles. Also available on the tree-shake-friendly
// `@beacio/core/profiles` subpath (and per-profile subpaths) — re-exported here
// so `import { HeartRateProfile } from '@beacio/core'` works out of the box:
// reading a heart rate is the first thing most consumers try, and a barrel that
// omits it pushes them into hand-rolling the 0x2A37 flags byte themselves.
// Runtime-safe: the profile modules import their helpers from the concrete
// modules (./dataview-helpers, ./uuid), never back through this barrel, so this
// re-export introduces no import cycle.
export {
  BaseProfile,
  defineProfile,
  parseRawBytes,
  deriveOptionalServices,
  HeartRateProfile,
  parseHeartRate,
  HEART_RATE_SERVICES,
  BatteryProfile,
  DeviceInfoProfile,
  NordicUARTProfile,
  NUS_SERVICES,
  HM10SerialProfile,
} from './profiles';
export type {
  HeartRateData,
  DeviceInfo,
  OptionalServicesSource,
  ProfileWithServices,
} from './profiles';
