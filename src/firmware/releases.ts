import { validatePatchCatalog } from "./catalog.ts";

export const firmwarePatchCatalog = validatePatchCatalog({
  schemaVersion: 1,
  patchOrigin: "https://zeebench-firmware.oritio.com",
  releases: [
    {
      id: "dso3d12-v5.0-exp-1",
      label: "DSO3D12 v5.0-exp-1",
      notes: [
        "- Control the oscilloscope and signal generator over USB.",
        "- Upload custom waveforms to the signal generator.",
        "- View live waveform envelopes and Mini-DMM readings in ZeeBench.",
        "- Transfer up to four packets at a time with compatible software.",
      ].join("\n"),
      model: "DSO3D12",
      hardwareRevisions: ["III"],
      sourceUrl: "https://github.com/arturek/ZeeTweak/tree/ecb4799d10f36eddb02ca2be922b06f310ba716f",
      buildInstructionsUrl: "https://zeebench-firmware.oritio.com/releases/dso3d12-v5.0-exp-1/BUILD.html",
      noticesUrl: "https://zeebench-firmware.oritio.com/releases/dso3d12-v5.0-exp-1/NOTICES.html",
      appBytes: 476732,
      appSha256: "ba66d476667a1ecd5be833bd5aa173b49994eac3c78db5423846572a86255ab1",
      bases: [
        {
          label: "ZeeTweak v5.0",
          downloadPageUrl: "https://github.com/taligentx/ZeeTweak/releases/download/v5.0/ZeeTweak_v5.0.zip",
          baseAppBytes: 471176,
          baseAppSha256: "2e40ddadb6273c0e57b9e0cd1f116be85319cc682f114c0ab83cca72e46e2765",
          patchPath: "/firmware-patches/dso3d12-v5.0-exp-1/53e2317d3809de9b4e8c9ba515ece6205bb44558d3c4fcbb96ddfcc823466d44.zwpatch",
          patchBytes: 12738,
          patchSha256: "53e2317d3809de9b4e8c9ba515ece6205bb44558d3c4fcbb96ddfcc823466d44",
        },
      ],
    },
  ],
});
