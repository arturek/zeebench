import { captureFromZwDump, captureFromZwEnv } from "../model/capture.ts";
import { parseZwDump } from "../parsers/zwdump.ts";
import { parseZwEnv } from "../parsers/zwenv.ts";
import type { ByteStreamTransport } from "./byte-transport.ts";
import type { ScopeSession } from "./scope-session.ts";
import type { ZeeTweakLink } from "./zeetweak-link.ts";

export function createZeeweiiSession(transport: ByteStreamTransport, link: ZeeTweakLink): ScopeSession {
  return {
    identity: { family: "zeeweii", model: transport.deviceLabel, firmware: "" },
    capabilities: { waveform: true, preview: false },
    async capture(kind) {
      if (kind === "preview") {
        const { data, elapsedMs } = await link.captureEnvelope();
        const env = parseZwEnv(data);
        return env.busy ? null : { item: captureFromZwEnv(env, data), elapsedMs };
      }
      const { data, elapsedMs, frames, crcRetries } = await link.captureFpgaWaveform();
      const dump = parseZwDump(data);
      return dump.busy ? null : { item: captureFromZwDump(dump, data), elapsedMs, transfer: { frames, crcRetries } };
    },
    close: () => transport.close(),
  };
}
