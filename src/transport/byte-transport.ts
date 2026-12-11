import type { TransportMode } from "./platform.ts";

export interface ByteStreamTransport {
  readonly transportKind?: TransportMode;
  readonly deviceLabel: string;
  readonly isConnected: boolean;
  write(bytes: Uint8Array): Promise<void>;
  onData(listener: (chunk: Uint8Array) => void): () => void;
  onDisconnect(listener: (reason?: string) => void): () => void;
  close(): Promise<void>;
}
