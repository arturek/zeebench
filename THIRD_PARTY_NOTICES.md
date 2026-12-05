# Third-Party Notices & Attributions

`zeebench` is an independent TypeScript implementation that interoperates with
Zeeweii oscilloscopes and open capture formats documented by the community:

## wm-tools (`dso-parser` & `dso3d12-gui`)
- Repository: https://github.com/rssdev10/wm-tools
- License: MIT License
- Reference for the `.zwcap` CBOR capture container schema, multi-variant
  2048-byte Gallery screenshot offsets, stock ASCII debug dump parsing,
  spike-preserving per-column min/max waveform decimation, dual-cursor model,
  and per-capture scale isolation UX.

## ZeeTweak
- Repository: https://github.com/taligentx/ZeeTweak
- License: GNU General Public License v3.0 or later (GPL-3.0-or-later)
- Wire-protocol reference for interoperability with ZeeTweak 5.x firmware
  (`0xA5 0x5A` framing, `ZWSHOT`, `ZWDUMP`, `ZWFLSH` container formats, and
  device memory/settings layouts). No source code or lookup tables from
  ZeeTweak are copied into `zeebench`.
