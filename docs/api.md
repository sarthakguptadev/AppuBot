# Reaching your bots from outside the app

AppuBot can be reached from scripts and from MCP clients on the same computer. Everything here is off until you turn it on in **Settings › API**.

- **Bot keys.** Each bot can have its own key. A script that holds it can send that bot a message and get the reply, as one answer or streamed as it's written. A key reaches its own bot and nothing else.
- **MCP server.** With **MCP server** on, MCP clients such as Claude Desktop, Cursor or Codex can list your bots, send them work, wait for replies, read chats, stop a turn and switch a bot's model.

Nothing here can answer an approval or a bot's question, and nothing here deletes anything. When a bot needs you, it waits for you in the app, as it always does.

## Where it listens

The API is served by the app itself while it runs, at the address Settings › API shows:

```
http://127.0.0.1:7890/api/v1
```

(The port is the one AppuBot's gateway uses: 7890 unless something else had it.)

Keys count only from this computer. Turn on **Over Tailscale** to use them from your own devices on your tailnet too, at the computer's Tailscale address. They never count from the local Wi-Fi in the clear, from AppuBot Connect or from the internet. The API doesn't answer web pages either, so a site you visit can't use a key even if it has one.

## Bot keys

In Settings › API, press **Create key** next to a bot. The key is shown once, so copy it then. AppuBot keeps only a hash of it. Creating another key for the same bot replaces the old one, **Revoke** ends it, and deleting the bot ends it too.

Send the key in the `Authorization` header:

```
Authorization: Bearer abk_…
```

A key in the address (`?token=`) is refused, so it never ends up in a log or a shell history by accident.

### Send a message

```sh
curl -s http://127.0.0.1:7890/api/v1/messages \
  -H "Authorization: Bearer $APPUBOT_KEY" \
  -H "Content-Type: application/json" \
  -d '{"text": "Summarise my unread email"}'
```

```json
{
  "bot": { "id": "bot_…", "name": "Ada" },
  "chat": "thr_…",
  "message": "msg_…",
  "status": "complete",
  "reply": "You have three unread emails…"
}
```

The body takes:

| Field | |
| --- | --- |
| `text` | The message. Required. |
| `chat` | A chat of the bot's to continue. Without it, the message goes to the bot's current chat, as one typed in the app would. |
| `new` | `true` starts a new chat for this message. |
| `wait` | `false` answers as soon as the message is in, without the reply (`202`, `"status": "running"`). |
| `timeout` | How long to wait for the reply, in seconds. 600 by default, 3600 at most. |
| `stream` | `true` streams the reply (see below). |
| `bot` | Not needed with a bot key. If you give it, it must name the key's bot. |

`status` is one of:

- `complete`: the bot finished; `reply` is what it said.
- `cancelled`: the turn was stopped; `reply` holds what it had said.
- `error`: the bot couldn't finish; `error` says why.
- `running`: the wait ran out while the bot was still working (`202`).
- `waiting`: the bot is waiting for you in the app, for an approval or an answer (`202`).

For the last two, ask again later with `GET /chats/{chat}/reply?message={message}`.

### Stream the reply

Send `"stream": true`, or `Accept: text/event-stream`, and the reply comes as server-sent events:

```
event: start
data: {"bot":{"id":"bot_…","name":"Ada"},"chat":"thr_…","message":"msg_…"}

event: text
data: {"text":"You have "}

event: text
data: {"text":"three unread emails…"}

event: done
data: {"bot":{…},"chat":"thr_…","message":"msg_…","status":"complete","reply":"You have three unread emails…"}
```

`text` events carry the words as the bot writes them. `done` always carries the whole reply, so a script that only needs the end can read that.

In Python:

```python
import json, os, requests

with requests.post(
    "http://127.0.0.1:7890/api/v1/messages",
    headers={"Authorization": f"Bearer {os.environ['APPUBOT_KEY']}"},
    json={"text": "Draft a reply to the last email from Priya", "stream": True},
    stream=True,
) as r:
    event = None
    for line in r.iter_lines(decode_unicode=True):
        if line.startswith("event: "):
            event = line[7:]
        elif line.startswith("data: ") and event == "text":
            print(json.loads(line[6:])["text"], end="", flush=True)
```

### Everything else

| | |
| --- | --- |
| `GET /bots` | The bots the key reaches: `id`, `name`, `job`, `model`, and `busy` while one is working. |
| `GET /chats?bot=` | A bot's chats, newest first. `current` marks the one a message without `chat` goes to. |
| `GET /chats/{chat}/messages?limit=20` | A chat's latest messages as text (`role` is `user` or `bot`), up to 200. |
| `GET /chats/{chat}/reply?message=&timeout=` | Waits for a reply: the one `message` names, else the one being written, else the chat's latest. |
| `POST /chats/{chat}/stop` | Stops what the bot is doing there, and the messages waiting behind it. |
| `GET /models?bot=` | The models the bot can switch to, and the one it uses. |
| `POST /model` | `{"model": "…"}` switches the bot's model, for its current chat and its next ones. |

Errors come back as `{"error": "…"}` with a `4xx` status: `401` for a missing, wrong or revoked key, `403` for another bot's chat, `404` for something that isn't there.

## MCP server

Turn on **MCP server** in Settings › API, then press **Copy** next to **Config**. It looks like this (the paths are your computer's):

```json
{
  "mcpServers": {
    "appubot": {
      "command": "/Applications/AppuBot.app/Contents/MacOS/AppuBot",
      "args": ["/Applications/AppuBot.app/Contents/Resources/bridge/outside.mjs"],
      "env": {
        "ELECTRON_RUN_AS_NODE": "1",
        "APPUBOT_MCP_ACCESS": "/Users/you/Library/Application Support/AppuBot/mcp-access.json"
      }
    }
  }
}
```

It runs AppuBot's own binary as a small stdio MCP server, so there's nothing else to install. The server reads where the app is and its key from `mcp-access.json` in AppuBot's data folder (readable by you alone). That file exists only while MCP server is on, and the server reads it again for every call, so restarting AppuBot or turning MCP on later just works. Turning MCP server off deletes the file and ends the key.

- **Claude Desktop:** Settings › Developer › Edit Config, and merge the `mcpServers` entry into `claude_desktop_config.json`.
- **Cursor:** add the entry to `~/.cursor/mcp.json` (or the project's `.cursor/mcp.json`).
- **Codex:** add it to `~/.codex/config.toml`:

  ```toml
  [mcp_servers.appubot]
  command = "/Applications/AppuBot.app/Contents/MacOS/AppuBot"
  args = ["/Applications/AppuBot.app/Contents/Resources/bridge/outside.mjs"]
  env = { ELECTRON_RUN_AS_NODE = "1", APPUBOT_MCP_ACCESS = "/Users/you/Library/Application Support/AppuBot/mcp-access.json" }
  ```

### Tools

| Tool | |
| --- | --- |
| `list_bots` | Your bots, with their jobs and models, and which are working. |
| `send_message` | Sends a bot a message, in its current chat, a chat you name, or a new one. Waits up to `wait_seconds` (45 by default) and returns the reply, or the chat and message ids to wait on. |
| `wait_for_reply` | Waits for a reply by chat and message id, or for whatever a bot is writing now. |
| `list_chats` | A bot's chats, marking its current one. |
| `read_chat` | A chat's latest messages as text. |
| `interrupt` | Stops what a bot is doing in a chat. |
| `list_models` | The models a bot can switch to. |
| `switch_model` | Switches a bot's model. |

The MCP server reaches every bot, so treat MCP server like a bot key for all of them: turn it on only for MCP clients you trust.
