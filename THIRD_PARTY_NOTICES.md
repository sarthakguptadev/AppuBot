# Third-party notices

AppuBot contains code adapted from the projects below. `packages/chat-core/src/credits.json` lists every port, what it was used for and the files it covers (the apps show the list under Settings › About › Credits). The licences of npm packages, fonts, icons and speech models are in the built app's THIRD_PARTY_NOTICES.txt (`apps/desktop/scripts/notices.mjs`).

## Synara

https://github.com/emanuele-web04/synara

Used for: The chat transcript (turn layout, tool rows, streaming text, durations, table repair), sign-in checks, the Claude model catalog, settings layout and styles, the empty chat's animated ASCII background.

```text
MIT License

Copyright (c) 2026 T3 Tools Inc.
Copyright (c) 2026 Emanuele Di Pietro

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## T3 Code

https://github.com/pingdotgg/t3code

Used for: Through Synara and Akeru Bot, both built on it; directly: how the Usage page reads Claude Code, Codex, Grok, OpenCode and Pi history and prices it, and how the ⌘K palette matches and ranks what you type. Also the model picker: each agent's model catalog with every model's options and effort levels, how the picker's list, search, trigger and options column are worked out, and how an agent's own options are read from its sessions and kept.

```text
MIT License

Copyright (c) 2026 T3 Tools Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Akeru Bot

https://github.com/opencoredev/akeru-bot

Used for: Conversation history and priming, the bot roster, question cards.

```text
MIT License

Copyright (c) 2026 T3 Tools Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## MonoCode

https://github.com/hardbeat920/monocode

Used for: The work view (how a bot's steps are grouped, summed up in a line and folded away in the chat), and how plan limits read their windows and reset times.

```text
MIT License

Copyright (c) 2026 Nick

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## shadcn/ui

https://github.com/shadcn-ui/ui

Used for: The text shimmer.

```text
MIT License

Copyright (c) 2023 shadcn

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Silero VAD

https://github.com/snakers4/silero-vad

Used for: The voice activity model voice mode ships (silero_vad_v5.onnx).

```text
MIT License

Copyright (c) 2020-present Silero Team

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Rare UI

https://rareui.com

Used for: Animated components by Swami Malode (https://github.com/swamimalode07/rare-ui), ported into src/renderer/src/components/rare: voice mode's orb (FluidOrb), voice notes (VoiceNote), pictures and files appearing (GridReveal), the time and date wheels (DurationPicker), secret fields on Vault cards (PasswordInput), one-time codes (OTPInput), notices (Toast), reactions (EmojiReaction), the Usage page's activity grid (GitHubActivity) and rolling numbers (AnimatedCounter), code blocks (CodeBlock), the chat's working line (AiStatus), ticks and checkboxes (the task list's check) and the delete button that asks in place (DeleteButton). The app's own controls, cards and motion follow Rare UI's design language since the 2026-11-14 overhaul.

```text
MIT + Commons Clause License Condition v1.0 + Attribution

Copyright (c) 2026 Swami Malode

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, and distribute the Software as part of an
application, website, or product, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

Attribution Requirement

Any project that ships any part of the Software must credit Rare UI with a
visible link to https://rareui.com, placed where a visitor or user can find it,
such as a site footer, an about page, a credits screen or a README. The credit
and the copyright notice above must not be removed from the source you copied.

Commons Clause Restriction

You may use this Software, including for any commercial purpose, so long as you
do not sell, sublicense, or redistribute the components themselves, whether
alone, in a bundle, or as a ported version.

No Warranty

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Baileys

https://github.com/WhiskeySockets/Baileys

Used for: The WhatsApp client behind the WhatsApp channel (packages/whatsapp/vendor/baileys, version 7.0.1, with its Signal layer replaced by our own).

```text
MIT License

Copyright (c) 2026 Rajeh Taher/WhiskeySockets

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Caramel-2

https://cloudy.so

Used for: The Caramel-2 voice Settings › Voice offers on Apple-silicon Macs: its inference code (caramel.py, https://github.com/naklecha/caramel-2) ported to C++ on MLX in native/caramel, and its tokenizer, take scoring and mastering ported to TypeScript in apps/desktop/src/main/core/services/caramel. Licensed under the Apache License, Version 2.0 (https://www.apache.org/licenses/LICENSE-2.0).

```text
Caramel-2
Copyright 2026 Cloudy Softwares Inc. (https://cloudy.so)

This product includes the Caramel-2 model weights and inference code developed by
Cloudy (https://cloudy.so).

Licensed under the Apache License, Version 2.0. Any redistribution, modification,
fine-tune, or commercial deployment of Caramel-2 or its derivatives must retain
this NOTICE file and credit Cloudy (https://cloudy.so) as required by Section 4(d)
of the Apache License, Version 2.0.

Distilled from VoxCPM2 by OpenBMB (Apache License 2.0).
```

## MLX

https://github.com/ml-explore/mlx

Used for: Runs the Caramel-2 voice on an Apple-silicon Mac's GPU: built from source into native/caramel's module with its Metal kernels (mlx.metallib), with metal-cpp (Apple, Apache 2.0), fmt (Victor Zverovich, MIT) and nlohmann/json (Niels Lohmann, MIT).

```text
MIT License

Copyright © 2023 Apple Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Freefall

https://github.com/walidboulanouar/freefall

Used for: Parts of Hey Appu, the notch's voice and screen mode (apps/desktop/src/main/core/services/heyAppu, packages/protocol/src/heyAppu.ts): the action line grammar, the instant commands, the safety checks and the planner loop.

```text
MIT License

Copyright (c) 2026 Freefall contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## The store badges

`apps/desktop/src/renderer/src/assets/store-badges`, shown in the app's Get AppuBot for mobile window, each linking to AppuBot's page in its store, unaltered.

- `app-store.svg`: Apple's "Download on the App Store" badge (black, US-UK), from https://developer.apple.com/app-store/marketing/guidelines/. App Store and the Apple logo are trademarks of Apple Inc., registered in the U.S. and other countries.
- `google-play.png`: Google's "Get it on Google Play" badge, from https://play.google.com/intl/en_us/badges/. Google Play and the Google Play logo are trademarks of Google LLC.

## The browsers' logos

`apps/desktop/src/renderer/src/assets/browser-logos`, shown in Settings, Devices beside each browser a person is signed in with.

- `arc.svg`, `brave.svg`, `chrome.svg`, `edge.svg`, `firefox.svg`, `opera.svg`, `safari.svg`: from SVG Logos (https://github.com/gilbarbara/logos, CC0 1.0). Each is a trademark of its owner (The Browser Company, Brave Software, Google LLC, Microsoft Corporation, the Mozilla Foundation, Opera Norway AS and Apple Inc.), used only to say which browser it is.

## The apps' logos

`apps/desktop/src/renderer/src/assets/app-logos`, shown beside each app's name where a person connects it, unaltered.

- All 49 files: from Composio's logo collection (https://github.com/ComposioHQ/logo-cdn, MIT), whose licence follows. It covers the files. Each logo is a trademark of its owner, used only to say which app it is, and no owner endorses AppuBot.

```
MIT License

Copyright (c) 2025 Composio

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## The README's logos

`assets/readme/logos`, used in the README only (the download buttons and the Telegram question); nothing in the app uses them.

- `tux.svg`: Tux by Larry Ewing (lewing@isc.tamu.edu), made with The GIMP. Free to use and change if you credit Larry Ewing and The GIMP. Source: https://commons.wikimedia.org/wiki/File:Tux.svg
- `apple.svg`, `app-store.svg`, `windows.svg`, `google-play.svg`: the Apple, App Store, Windows and Google Play logos, trademarks of Apple Inc., Microsoft Corporation and Google LLC, used only to say where AppuBot can be downloaded. Sources: https://commons.wikimedia.org/wiki/File:Apple_logo_black.svg, https://commons.wikimedia.org/wiki/File:App_Store_(iOS).svg, https://commons.wikimedia.org/wiki/File:Windows_logo_-_2021.svg, https://commons.wikimedia.org/wiki/File:Google_Play_2022_icon.svg
- `telegram.svg`: the Telegram logo, unchanged, from Telegram's own logo pack (https://telegram.org/tour/screenshots), shown beside the README's Telegram question only. It belongs to Telegram, and AppuBot doesn't represent Telegram.
