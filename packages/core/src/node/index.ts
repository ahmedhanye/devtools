/**
 * Node/Bun host runtime utilities, workspace root discovery, and scoped LIFO teardown helpers.
 *
 * @packageDocumentation
 */
export {
  createEnvConfigProvider,
  loadRuntimeConfig,
  normalizeOptionalEnvString,
  readOptionalEnvStrings,
  type LoadRuntimeConfigOptions,
} from "./config";
export {
  TRACER_SPAN_NAMESPACES,
  createObservabilityLayer,
  createObservabilityLayerFromEnv,
  formatSpanName,
  resolveObservabilityConfig,
  type LogFormat,
  type ObservabilityConfig,
  type TracerSpanNamespace,
} from "./observability";
export { createTeardown, type CleanupStep, type Teardown } from "./shutdown";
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
