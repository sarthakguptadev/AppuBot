# Self-hosting AppuBot on a VPS (or another PC)

AppuBot's core runs without a window: the same gateway, bots, agents, routines and channels as the desktop app, run by
plain Node on a server. Your desktop app pairs with it and switches to it from the computer menu, like it switches to
an AppuBot Cloud computer, without AppuBot's account or servers in between.

```
 your PC (AppuBot app) ──── end-to-end channel (X25519 + AES-GCM, key pinned at pairing) ────▶ VPS (AppuBot server)
         │                                                                                     bots, agents, routines,
         └── computer menu: This PC · My VPS · Office PC · Add a computer…                     Telegram, files…
```

You can pair one app with several computers (VPSes, or other PCs running the app) and switch between them.

## 1. Run the server

On the VPS (Linux, Node 22 or later):

```bash
git clone https://github.com/sarthakguptadev/AppuBot.git
cd AppuBot
corepack enable
pnpm install
pnpm -C packages/mcp-bridge build
APPUBOT_PUBLIC_HOSTS=203.0.113.9 pnpm server
```

Replace `203.0.113.9` with the VPS's public IP (or a DNS name pointing at it). The first start prints a pairing link:

```
Pair your AppuBot app with this server (good for 10 minutes, one device):

  appubot://pair?h=203.0.113.9%2C…&p=7890&c=123456&n=vps&k=…
```

Open port 7890 (TCP) in the VPS's firewall. Need a new link later (another device, or the old one expired)?

```bash
pnpm server:pair
```

### Settings

| Variable | What it does |
| --- | --- |
| `APPUBOT_PUBLIC_HOSTS` | Comma-separated public IPs or DNS names. Set, the server admits peers from anywhere; they get nothing in the clear but `/api/health` and the end-to-end channel (`/secure`). Unset: Tailscale and the local network only. |
| `APPUBOT_PORT` | The gateway's port (default 7890). |
| `APPUBOT_DATA_DIR` | Where its data lives (default `~/.appubot-server`). |
| `APPUBOT_BOTS_ROOT` | The bots' workspaces (default `~/AppuBot`). |
| `APPUBOT_NAME` | The name the apps show (default the host name). |
| `APPUBOT_DEBUG=1` | Debug lines in the log (`<data dir>/logs`). |
| `APPUBOT_AUTO_UPDATE=0` | Don't update itself (see below). |
| `APPUBOT_UPDATE_EVERY_MIN` | How often it looks for updates, in minutes (default 30). |

### Keep it running (systemd)

```ini
# /etc/systemd/system/appubot.service
[Unit]
Description=AppuBot server
After=network-online.target

[Service]
User=appubot
WorkingDirectory=/home/appubot/AppuBot
Environment=APPUBOT_PUBLIC_HOSTS=203.0.113.9
ExecStart=/usr/bin/env pnpm server
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl enable --now appubot
journalctl -u appubot -f      # the pairing link is in the log
```

### Automatic updates

Run from a git checkout, the server follows its branch by itself: every 30 minutes it fetches, and when there are new
commits it waits until no bot is at work, pulls them (fast-forward only), runs `pnpm install` and builds the MCP
bridge, then exits with code 75 so systemd starts the new version (`Restart=always` or `on-failure` above). If
installing fails it goes back to the version it was running. It leaves a checkout alone that has local changes or
commits of its own (it says so in the log), and does nothing with `APPUBOT_AUTO_UPDATE=0`.

```bash
journalctl -u appubot | grep auto-update   # what it did
```

## 2. Pair your app

In the AppuBot app: the computer menu (the round button at the foot of the sidebar) › **Add a computer…**, paste the
link, **Pair**. The app tries each address in the link; if none can be reached from where you are (a DNS name, a port
forwarded elsewhere), type the address under **Address**, e.g. `http://203.0.113.9:7890`.

Paired, the server is in the computer menu. Pick it to see its bots and chats; pick **This PC** to come back.

**Forget** (in the same dialog) removes it from this app. The server keeps a device row for it until you remove that
device there.

### Pairing another PC running the app

Any AppuBot can be added the same way: on the other PC, Settings › Devices › pair a device, then **Copy link for a
computer** (the QR code's link). A desktop pairs as a `full` device (its own window stays its owner); a headless server
pairs its first device as its `owner`. The app only makes a pairing code while it's signed in to an AppuBot account, so
sign in on the other PC first. The headless server needs no account.

## Security

- Pairing and everything after go through the end-to-end channel. The pairing link carries the server's public key,
  which the app pins: someone between you and the server sees only sealed bytes, and can't stand in for the server.
- The pairing code is good for 10 minutes and one device, and wrong codes are counted per address.
- The device token is kept on your PC sealed with the OS keychain, and only the app's own window reads it.
- On the server itself there is no keychain: its Vault secrets and device/connector tokens are sealed with a key
  file in its data folder (`secretbox.key`, readable only by the server's user, beside the folder it seals) — back
  that folder up whole, key included, and keep the key file private.
- The first device paired from a link the server prints is its **owner**: it can set the agents' keys, the Vault's
  secrets and the server's settings, since the server has no window of its own. Keep that link to yourself.
- Prefer [Tailscale](https://tailscale.com) when you can: put the VPS and your PCs on one tailnet and leave
  `APPUBOT_PUBLIC_HOSTS` unset, so the gateway isn't reachable from the internet at all.
- Don't put the gateway behind a reverse proxy on the same machine: requests would arrive from `127.0.0.1`, which the
  gateway trusts as the computer itself.

## What works on a server

Bots, chats, agents (sign in to Claude Code, Codex… from the app once the server is on screen), routines, groups,
Telegram and the other channels, files, memory. A server has no screen, so computer use (clicking in apps) and the
Computer panel's live view aren't available there; voice and teach mode neither.

## Computer use on a server

A server has no screen. When `Xvfb` is installed (`sudo apt install xvfb openbox`) and no `DISPLAY` is set, the
server starts a virtual screen at launch and its bots use the computer there, like on a desktop; the app can watch it
and take control. Already in an X session (or under `xvfb-run`), it uses that display.

| Variable | Default | |
| --- | --- | --- |
| `APPUBOT_COMPUTER_USE` | on | `0`: no screen, no computer use |
| `APPUBOT_DISPLAY` | `:99` | the virtual screen's number |
| `APPUBOT_SCREEN` | `1440x900` | its size |

Its version and automatic updates are also in the app: Settings › Server, with the server on screen.
