export function instantiate(module: WebAssembly.Module, memory: WebAssembly.Memory): Record<string, any>;
export function withSharedMemory(bytes: Uint8Array): Uint8Array;
export function withoutData(bytes: Uint8Array): Uint8Array;
