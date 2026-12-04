# Vendored: baileys 7.0.1

`lib/` and `WAProto/` are the published build of [baileys](https://github.com/WhiskeySockets/Baileys) 7.0.1 (MIT, see `LICENSE`), a WhatsApp Web client. It is kept as compiled JavaScript with its type declarations.

## Removed

- Its Signal layer: `lib/Signal/libsignal.js` and all of `lib/Signal/Group/` (sender keys). They were built on `libsignal`, which is GPL-3.0.
- The `libsignal` and `whatsapp-rust-bridge` packages. Nothing imports either now.
- Source maps (`*.js.map`, `*.d.ts.map`), the protobuf schema and its generator scripts.

## Changed

- `lib/Defaults/index.js`: `makeSignalRepository` is this package's `src/repository.ts`, on the Signal code in `src/signal/`. It keeps baileys' key store layout, address format, LID resolution and session migration. `lib/Signal/lid-mapping.js` is baileys' own and unchanged.
- `lib/Utils/crypto.js`: the curve functions come from `src/signal/curve.ts`; `md5` and `hkdf` come from `src/bridge.ts` (node:crypto).
- `lib/Utils/chat-utils.js` and `lib/Utils/lt-hash.js`: `expandAppStateKeys` and the LT hash come from `src/bridge.ts`.
- `lib/Utils/messages-media.js` and `lib/Utils/link-preview.js`: `jimp`, `sharp`, `music-metadata`, `audio-decode` and `link-preview-js` are loaded only if present at run time, so a bundler leaves them out. Without them there are no thumbnails, audio lengths, waveforms or link previews; messages still send.
- The matching `.d.ts` files point at the same places.
