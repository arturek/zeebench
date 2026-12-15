# Experimental firmware patches in ZeeBench

Let DSO3D12 users try open-source changes before they are merged into ZeeTweak. The user obtains a supported base firmware file from its publisher and selects it locally. ZeeBench applies a published binary patch in memory, verifies the result, and offers it to the existing experimental flasher. Publish the patch, release metadata, and source and build instructions. The patch can contain small redistributable binary fragments. Users with the base and patch can reconstruct and share the application.

## First release

- The bundled catalog includes **DSO3D12 v5.0-exp-1** for hardware generation **III**. Use `ZeeTweak_v5.0.fls` from the publisher’s v5.0 ZIP as the base. The firmware host serves the verified delta and build documentation. [Publisher download](https://github.com/taligentx/ZeeTweak/releases/download/v5.0/ZeeTweak_v5.0.zip) · [Release notes](https://zeebench-firmware.oritio.com/releases/dso3d12-v5.0-exp-1/RELEASE.html)
- Stock DSO3D12 v3.0.7 III is the build input for the experimental target. A future stock-based delta would need to reconstruct the same tested output. Give a separately built output its own release entry and hardware verification.
- Publish one delta per accepted base. Match the bytes of its application record. Filenames, version labels, and the presence of a bundled bootloader do not determine compatibility.
- Keep ordinary `.fls` inspection, drag-and-drop, and flashing available. The first release offers curated patches listed by ZeeBench.

The ZeeTweak fork builds against a user-supplied stock image and produces a `.fls` that includes the experimental changes. [Pinned source](https://github.com/arturek/ZeeTweak/tree/ecb4799d10f36eddb02ca2be922b06f310ba716f) · [Release build notes](https://zeebench-firmware.oritio.com/releases/dso3d12-v5.0-exp-1/BUILD.html)

## User workflow

1. In **Tools → Firmware**, choose **Apply experimental patch**. Show the release, changes, supported hardware revisions, source link, and publisher download pages for accepted bases.
2. Select a local `.fls`. Validate it, extract the app record, and identify the base by SHA-256. For an unsupported base, list the accepted versions. For a damaged file, show the validation error. Disable flashing in both cases.
3. When a base matches in patch mode, ZeeBench automatically fetches and verifies the patch and reconstructs the app record. Switching from direct inspection with a matching file also starts preparation. After cancellation or a failed download, choose **Retry preparation**. Show the matched base, target release, model, and existing firmware validation report. Preparation works with the scope disconnected and performs zero USB or serial operations.
4. If you prepared the patch with the scope disconnected, use **Connect scope** in the firmware panel. Use **Connection settings** to choose a different device family or method. The report stays available through either path. Confirm the scope model and hardware revision, acknowledge the backup and experimental-risk warning, and explicitly start flashing. The panel blocks incompatible devices and explains when it is waiting for the transport to become idle. If a multimeter probe fails to restore the previous baud rate, retry restoration or reconnect before flashing. Neither the W806 ROM bootloader nor current ZeeTweak `FRAME_INFO` reports scope model or hardware revision, and the CH340 USB identity identifies only the bridge, so manual confirmation is the expected path today.
5. After the last block, wait for the bootloader's final acknowledgment. ZeeBench reports completion and requests a reboot only after it receives that acknowledgment. Verify that the scope starts in the expected build. To recover, re-enter the ROM bootloader and reinstall a known-good local `.fls` through **Inspect & flash .fls**. You can also drop the file directly onto the firmware panel or its backdrop. The panel ignores file drops during transfer.

## Validation and flashing

The base and output are exact W806 application **record streams**, each with its 64-byte container header followed by its body. Use the existing parser and validator to check magic, header and body JAMCRC-32, and flash bounds. Because `validateFlsFirmware` selects the first matching application record without rejecting multiple `type=1` records or pinning `runAddr`, the patch flow enforces stricter checks on top of `safeToFlash === true`: require the selected base to contain exactly one `imageType === 1` record (a valid container with a `secboot` record can still supply the base app). Hash the bytes in `appRecord.stream` for matching. Use the same stream definition in the release tool and browser. [FLS parser and validator](../src/parsers/fls.ts)

Hash the fetched patch before decoding. Compare the output byte count and SHA-256 against the catalog and pass the standalone stream through `validateFlsFirmware`. Require `safeToFlash === true`, `records.length === 1`, `imageType === 1`, `headerAddr === 0x08010000`, `runAddr === 0x08010400`, and `spanEnd <= 0x08096000` (exclusive end). Preserve the target header and CRCs produced by the firmware build. The 1 KiB header page belongs to the flash address map. The record stream carries a 64-byte header before the body.

Bind the validated result to the selected release and base. Clear the result and confirmations when the file, release, or mode changes. Dropping a `.fls` file onto the main window continues to open direct `.fls` inspection and clears any active patch preparation state and confirmations so the two flows cannot cross-contaminate. Cancel or ignore obsolete work so an earlier file read or patch fetch cannot replace a newer result. During an active flash, lock input changes and prevent a second transfer. At the flash entry point, require the current validated result, an idle connected transport, and explicit confirmation.

Use the existing app-only flasher. Preserve the DSO3D12 continuous power-button warning, existing reset controls, bootloader and calibration protections, and inactive DTR/RTS on normal connect, reconnect, and baud changes. [Flash integration](../src/App.tsx) · [Firmware UI](../src/ui/ToolsModal.tsx) · [W806 flasher](../src/transport/w806-flasher.ts)

## Release catalog and patch format

Bundle the small release catalog in ZeeBench (pinning all expected hashes in the app build) and host immutable `.zwpatch` binaries, release changelogs, and GPLv3 notices in a separate Cloudflare Workers Static Assets repository and deployment. This keeps `zeebench` MIT-licensed and free of binary patch bloat while keeping the decoder independent of the catalog, USB, and React.

| Level | Fields | Meaning |
|---|---|---|
| Catalog | `schemaVersion`, `patchOrigin`, `releases` | Schema version `1`, pinned `https://` patch host origin, and available release entries. An empty catalog can use a null origin. |
| Release | `id`, `label`, `notes` | Immutable release ID and plain-text description. |
| Release | `model`, `hardwareRevisions` | DSO3D12 and the tested hardware revisions. |
| Release | `sourceUrl`, `buildInstructionsUrl`, `noticesUrl` | Pinned source, build instructions, and applicable notices. |
| Release | `appBytes`, `appSha256`, `bases` | Expected reconstructed app size and hash, and accepted base entries. |
| Base | `label`, `downloadPageUrl` | Exact publisher release and where the user can obtain it. |
| Base | `baseAppBytes`, `baseAppSha256` | Exact base application record size and hash. |
| Base | `patchPath`, `patchBytes`, `patchSha256` | Path on `patchOrigin`, exact patch size, and hash. |

Use lowercase 64-digit hexadecimal SHA-256 strings, positive integer byte lengths, and `https://` URLs for external catalog links (`sourceUrl`, `buildInstructionsUrl`, `noticesUrl`, `downloadPageUrl`). Validate `patchOrigin` as an exact `https://` origin (no path, query, or fragment), put patches at `/firmware-patches/<release-id>/<patch-sha256>.zwpatch`, restrict `<release-id>` to a strict slug (`[a-z0-9._-]+`, no path traversal), require `<patch-sha256>` in the path to match `patchSha256`, and resolve fetches strictly against `patchOrigin`. Match bases by both `baseAppBytes` and `baseAppSha256`. Validate the catalog before use and reject unknown schema versions, duplicate release IDs, and duplicate base matches within a release. Deploy the patch asset to the separate patch site before updating and deploying ZeeBench's catalog, and keep an existing asset immutable while any deployed ZeeBench catalog can still reference it.

The ZWP1 encoding is a small sequence of copy and literal operations. Copies can refer to any offset in the original app record, so the patch can move data and change image length. All integers below are unsigned 32-bit little-endian unless shown as a single byte.

| Element | Layout and meaning |
|---|---|
| Header | ASCII `ZWP1` (4 bytes), then output length (4 bytes). |
| Copy | Opcode `0x01` (1 byte), base byte offset (4 bytes), length (4 bytes). Append that range from the original application record. Offsets start at the record header. |
| Literal | Opcode `0x02` (1 byte), length (4 bytes), then exactly that many bytes to append. |
| End | End of file immediately after the operation that fills the output. |

Cap the local `.fls` input (checked via `file.size` before reading into memory) and fetched patch at 1 MiB each, and cap output at `0x85C40` bytes (`64`-byte header + `0x85C00` max body for `0x08010400..0x08096000`). Fetch cross-origin patches from `patchOrigin` with `mode: "cors"`, `redirect: "error"`, and `credentials: "omit"`, bound the streamed body even when `Content-Length` is absent, and reject non-2xx or `text/html` responses defensively. In the separate patch repo, allow credential-free browser reads of `/firmware-patches/*` from the exact production ZeeBench origin and loopback origins. The Worker returns the allowed origin and `Vary: Origin`. Generate exact `Cache-Control: public, max-age=31536000, immutable` rules for the existing patch assets, and omit `"not_found_handling": "single-page-application"` in its `wrangler.jsonc` so missing patches return HTTP `404` instead of HTML (unlike ZeeBench's own [wrangler.jsonc](../wrangler.jsonc)). Verify the exact patch byte length and SHA-256 digest before decoding.

Require the embedded output length to equal `appBytes` from the catalog, then allocate one bounded output buffer. Reject unknown opcodes, empty (`length === 0`) operations, truncated inputs, out-of-range copies, writes beyond the output length, incomplete output, and trailing data. Because the format is uncompressed and forbids empty operations, decoding runs in strict linear time with no decompression-bomb risk. Serve raw patch files; HTTP content encoding can compress them in transit, and catalog size and digest cover the patch bytes after HTTP decoding.

## Building and publishing a patch

On Windows, run `scripts/New-FirmwarePatchRelease.ps1` from the `zeebench-firmware` checkout to generate and stage a draft release. It uses Node.js 22.18 or newer and runs the generator in that checkout. The generator imports the validator and decoder from the sibling ZeeBench checkout.

```powershell
.\scripts\New-FirmwarePatchRelease.ps1 -BaseFirmware "C:\path\to\base.fls" `
    -TargetFirmware "C:\path\to\target.fls" `
    -ExperimentalFirmwareName "DSO3D12 v5.0-exp-1"
```

Pass `-ZeeBenchRepoPath` if the ZeeBench checkout is elsewhere. Pass `-FirmwarePatchRepoPath` to stage the release in a different firmware checkout. The name above becomes release ID `dso3d12-v5.0-exp-1`. The script requires a new release ID and keeps existing releases in place.

The script stages only the verified `.zwpatch` in `public/firmware-patches/<id>/`. It creates draft `RELEASE.md`, `BUILD.md`, and `NOTICES.md` under `public/releases/<id>/`, keeps `candidate.json` in the ignored `staging/<id>/` directory, and regenerates and validates the cache headers. Complete the templates and review redistribution before publishing. The script ends at local staging.

### Generate a private patch without staging a release

From the `zeebench-firmware` repository, run the generator with Node.js 22.18+ and an existing private directory outside the three repositories. The local round trip used Node.js 26.14.0.

```text
npm run firmware:patch -- <base.fls> <target.fls> <release-id> <existing-private-directory> [zeebench-checkout]
```

The command creates a new release subdirectory with the digest-named patch and `candidate.json`. This fragment contains the verified byte metadata. Before adding it to the [bundled catalog](../src/firmware/releases.ts), fill in the publisher link, compatible hardware revisions, release and build metadata, and the authorized patch host. Review the reported largest literal spans as part of the distribution review.

1. Build from a pinned firmware commit using locally acquired inputs. Record the base release, board revision, toolchain version, build options, and any post-build mods. Use the actual image tested on hardware as the release target.
2. Use the MIT generator in `zeebench-firmware/scripts/` with the ZeeBench application validator to extract and validate the application record from each candidate base and the target. Feed only those streams into the generator. Index matching byte ranges, emit references to the base, and emit the remaining bytes as literals. Generate deterministic output for fixed inputs, writing the `.zwpatch` file and catalog metadata locally for the separate patch repository. Report copied bytes, literal bytes, raw patch size, and hashes. Review the literal payload for accidentally included large firmware or asset blocks. Respect the applicable terms for the code and data in the patch. Publish corresponding source and build scripts where required. [GPLv3 distribution terms](https://opensource.org/license/gpl-3.0)
3. Decode every patch using the exact `ZWP1` decoder shipped in ZeeBench, compare the reconstructed record against the target byte for byte, and run the FLS checks. A mismatch fails release preparation.
4. Publish the approved `.zwpatch` assets, changelog, and pinned source and notices to the separate patch repository and deploy it first; then commit and deploy the matching catalog entry in ZeeBench. Keep full base and target images out of Git, deployed site assets, public CI artifacts, and test fixtures. Use small synthetic FLS records and deltas for routine CI. Run the real-image round trip with local release inputs.

The earlier feasibility check reproduced the same 476,732-byte experimental DSO3D12 app record from both bases. It used a different encoding and compression. The published ZWP1 patch for ZeeTweak v5.0 is 12,738 bytes.

| Base | Literal bytes | Compressed test delta |
|---|---:|---:|
| Stock v3.0.7 III | 20,274 | 15,696 |
| ZeeTweak v5.0 | 8,824 | 8,117 |

## Privacy and notices

Keep the selected file, computed base hash, and reconstructed image out of network requests, analytics, browser storage, and URLs. Patch preparation fetches only the public `.zwpatch` asset from the pinned `patchOrigin` (`credentials: "omit"`). Publisher and source links are ordinary user-initiated navigation. Document this read-only fetch to the patch host in both the in-app and standalone notices, and keep them updated together whenever privacy or flashing copy changes. [In-app notice](../src/ui/LegalModal.tsx) · [Standalone notice](../public/privacy.html)

## Implementation and acceptance

| Step | Deliverable and checks |
|---|---|
| 1. Patch core | Implement and unit-test catalog validation and binary decoding. Test moved ranges, literals, growth and shrinkage, malformed headers, invalid copy and output ranges, truncation, extra bytes, and exact hash matching. |
| 2. Release tool | Implement a deterministic patch and catalog metadata generator in `zeebench-firmware/scripts/` using local files. Run synthetic round trips in CI and real-image round trips locally. Test a valid base with bundled secboot, the same base as app-only, a wrong base, and invalid or out-of-range reconstructed records. |
| 3. Firmware UI | Exercise successful preparation with no device, wrong, damaged, and oversized (`> 1 MiB`) `.fls` inputs, HTTP `404`, CORS/network errors, corrupt assets, and defensive HTML fallback rejection, a failed retry, a change of selection during preparation, confirmation resets, and disconnected and mismatched devices. Verify that direct `.fls` inspection and drag-and-drop still work and clear active patch state. |
| 4. Hardware and deployment | On the supported DSO3D12 revision, verify installation, reboot into the build under test, the experimental feature, calibration and settings preservation, and recovery by reflashing a known-good base. Record browser, transport, board revision, base, and output. Verify the separate patch deployment serves `.zwpatch` files with CORS and immutable cache headers, returns `404` for missing paths, and inspect preparation network traffic. |

Run `npm run typecheck`, `npm test`, and `npm run build` before completing the implementation. Keep the existing experimental flasher warning.
