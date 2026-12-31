/**
 * Node/Bun host runtime utilities, workspace root discovery, and host signal helpers.
 *
 * @packageDocumentation
 */
export {
  createEnvConfigProvider,
  loadRuntimeConfig,
  normalizeOptionalEnvString,
  readOptionalEnvStrings,
  readOptionalEnvStringsEffect,
  type LoadRuntimeConfigOptions,
} from "./config";
export {
  getHostHomeDir,
  getHostNetworkInterfaces,
  getHostPlatform,
  getHostTempDir,
  type NetworkInterfaceInfo,
} from "./host-env";
export {
  TRACER_SPAN_NAMESPACES,
  formatSpanName,
  type TracerSpanNamespace,
} from "../tracer";
export {
  createObservabilityLayer,
  createObservabilityLayerFromEnv,
  resolveObservabilityConfig,
  type LogFormat,
  type ObservabilityConfig,
} from "./observability";
export {
  attachHostSignals,
  createBufferOutput,
  createConsoleOutput,
  createMemorySignalSource,
  type AttachHostSignalsOptions,
  type BufferOutput,
  type ExitPort,
  type HostSignal,
  type MemorySignalSource,
  type OutputPort,
  type SignalSourcePort,
} from "./signals";
export { findWorkspaceRootEffect, isStandaloneRuntime } from "./workspace";
