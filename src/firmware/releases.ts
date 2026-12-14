import { validatePatchCatalog } from "./catalog.ts";

export const firmwarePatchCatalog = validatePatchCatalog({
  schemaVersion: 1,
  patchOrigin: "https://zeebench-firmware.oritio.com",
  releases: [
    {
      id: "dso3d12-v5.1-exp-1",
      label: "DSO3D12 v5.1-exp-1",
      notes: [
        "- Includes ZeeTweak v5.1: save FPGA captures to internal flash, cursors & measurements in saved screenshots.",
        "- Control the oscilloscope and signal generator over USB.",
        "- Upload custom waveforms to the signal generator.",
        "- View live waveform envelopes and Mini-DMM readings in ZeeBench.",
        "- Transfer up to four packets at a time with compatible software.",
        "- Read all three flash-saved FPGA captures (including slot 0) over USB.",
      ].join("\n"),
      model: "DSO3D12",
      hardwareRevisions: ["III"],
      sourceUrl: "https://github.com/arturek/ZeeTweak/tree/e900bddc6fbb961383e5b30f3549bd76b6ee7313",
      buildInstructionsUrl: "https://zeebench-firmware.oritio.com/releases/dso3d12-v5.1-exp-1/BUILD.html",
      noticesUrl: "https://zeebench-firmware.oritio.com/releases/dso3d12-v5.1-exp-1/NOTICES.html",
      appBytes: 473188,
      appSha256: "d5540769c4aa3da77711a51fffdeb9e1603be52d7725f68f3ab49069413addc6",
      bases: [
        {
          label: "ZeeTweak v5.1",
          downloadPageUrl: "https://github.com/taligentx/ZeeTweak/releases/download/v5.1/ZeeTweak_v5.1.zip",
          baseAppBytes: 467604,
          baseAppSha256: "70a8c06ff6da4abc56ff7fcb98c32b6f1a6d0c13cacdb02dac5636381ca0acbe",
          patchPath: "/firmware-patches/dso3d12-v5.1-exp-1/2b9fb893105fe90391f1ccc77997d82203577df0f96e00a7ffaffecae503d991.zwpatch",
          patchBytes: 15123,
          patchSha256: "2b9fb893105fe90391f1ccc77997d82203577df0f96e00a7ffaffecae503d991",
        },
      ],
    },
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
