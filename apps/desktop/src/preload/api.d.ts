import type { BotFile, DirectoryIndex, SkillsIndex } from '@appubot/protocol';

/** A file of another computer: which one (`own`, `team-<id>`), its id there, its name and size. */
export interface RemoteFileRef { computer: string; id: string; name: string; size?: number }

/**
 * Where the bots at the top of the screen sit: in a MacBook's notch (the camera housing's size in px, and `band`, the
 * menu bar's height the island takes when it comes out), or a pill under the top edge.
 */
export interface GlanceShape { notchWidth: number; notchHeight: number; band: number; virtual: boolean; /** a finger's tap on it is felt */ taps?: boolean }

/**
 * Settings' Calibrate, as the Mac's helper measures it: keeping still, then so many taps and passes `done` (`next`: the
 * next may come), then the sensitivity it `picked`, or what went wrong.
 */
export type NotchCalibration =
  | { step: 'still' }
  | { step: 'taps' | 'passes'; done: number; next: boolean }
  | { picked: 'gentle' | 'standard' | 'firm' }
  | { failed: 'lid' | 'dark' | 'light' | 'taps' | 'pass' | 'sensors' };

/** The window's side of usage analytics (`AppuBotDesktopApi.analytics`). */
export interface AnalyticsBridge {
  track(event: string, props?: Record<string, unknown>): void;
  /** a feature used (`feature_used`, once a day) */
  featureUsed(feature: string): void;
  /** profile traits (`heard_from`) */
  traits(props: Record<string, unknown>): void;
  /** an error the window caught */
  error(e: { name?: string; message?: string; stack?: string }): void;
  /** the signed-in account and the one paying for it (the web build's; main reads this Mac's own) */
  account?(a: { id: string; group: string } | null): void;
}

/** Shape of `window.appubot` exposed by the preload script. Renderer talks to the gateway over WebSocket like any other client. */
export interface AppuBotDesktopApi {
  /** Local gateway endpoint for this desktop (loopback) + the owner token. */
  getGateway(): Promise<{ url: string; token: string; deviceId: string }>;
  platform: 'darwin' | 'win32' | 'linux';
  version: string;
  /** the scheme of the links that open this build: `appubot`, a dev build's `appubot-dev` */
  linkScheme: string;
  openExternal(url: string): Promise<void>;
  /**
   * An agent's sign-in run on another computer that comes back to a port there (`DeviceLogin.relay`): listens on that
   * port here, opens `url` in this computer's browser and resolves with the address the sign-in came back to (main's
   * electron/authRelay.ts). Absent from a main process older than the window.
   */
  authRelay?(req: { url: string; port: number; path: string }): Promise<string>;
  authRelayCancel?(port: number): Promise<void>;
  /**
   * The support chat widget's panel (main's electron/supportChat.ts lays Chatwoot's chat page over it): open with its
   * place in the page (CSS px) and corner radius, or closed (hidden, kept loaded). `user` and `plan` tell the chat who
   * is writing.
   */
  supportPanel(state: { open: boolean; bounds?: { x: number; y: number; width: number; height: number }; radius?: number; user?: { id?: string; email?: string; name?: string }; plan?: string }): void;
  /** Main asks the widget to open or close (Escape in the chat, the Help menu, the tray). */
  onSupportToggle(cb: (to: { open: boolean }) => void): () => void;
  /** Replies waiting in the collapsed chat. */
  onSupportUnread(cb: (u: { count: number }) => void): () => void;
  /** the support chat's page didn't load (true), or is loading again (false) */
  onSupportFailed(cb: (f: { failed: boolean }) => void): () => void;
  showInFolder(path: string): Promise<void>;
  /** Opens the file of every package's licence this build carries (THIRD_PARTY_NOTICES.txt); false where it has none. */
  openNotices(): Promise<boolean>;
  /**
   * Another computer's files on this one (main's electron/remoteFiles.ts, a folder per computer: `own`, `team-<id>`):
   * whether a copy is here (its path), its bytes to show, saving fetched bytes, opening the copy in its own app, and
   * putting it in Downloads (shown in Finder). `forget`: one computer's copies, or every one's. Absent from a main
   * process older than the window (a dev reload): the window then keeps the bytes in memory and the browser saves them.
   */
  remoteFile?(req:
    | { op: 'cached' | 'open'; ref: RemoteFileRef }
    | { op: 'download'; ref: RemoteFileRef; quiet?: boolean }
    | { op: 'read'; ref: RemoteFileRef }
    | { op: 'save'; ref: RemoteFileRef; bytes: Uint8Array }
    | { op: 'forget'; computer?: string }): Promise<string | Uint8Array | null>;
  /**
   * The picture behind the chat (main's electron/chatPicture.ts): `pick` asks for a PNG, JPEG or WebP and returns its
   * bytes (null when none was picked); `save` keeps the window's screen-sized WebP of it in the app's data folder;
   * `load` reads that back (null when there is none); `clear` forgets it. Absent from an older main process.
   */
  /**
   * The account's brain as a gateway (main's electron/brainWire.ts, core services/brainWire.ts): a ticket for its
   * socket (the whole address, and the id this install goes by), or one of its files, pages or an upload, fetched with
   * this computer's session; `account`: a shared plan's or team's, by its id. A refusal comes back as `{ error }` with the backend's code. Absent from an older main.
   */
  brainWire?(req:
    | { op: 'ticket'; account?: string }
    | { op: 'fetch'; account?: string; path: string; method?: 'GET' | 'POST'; body?: Uint8Array; type?: string; range?: string }): Promise<
    | { url: string; expiresAt: number; deviceId: string }
    | { status: number; type: string; bytes: Uint8Array }
    | { error: { code: string; message: string } }>;
  chatPicture?(req: { op: 'pick' | 'load' } | { op: 'save'; bytes: Uint8Array } | { op: 'clear' }): Promise<Uint8Array | boolean | null>;
  pickFiles(opts?: { multiple?: boolean; directories?: boolean; filters?: { name: string; extensions: string[] }[] }): Promise<string[]>;
  /** Saves text the window made (a bot's .appubot file) where the person picks, Downloads to start; its path, or null when cancelled. */
  saveFile?(req: { name: string; text: string; filter?: { name: string; extensions: string[] } }): Promise<string | null>;
  /**
   * The Marketplace at appu.bot, fetched by main (electron/directory.ts): its bots, its skills, one bot's file by its
   * slug (each checked against the protocol's schemas), or counting an add. Absent from a main process older than the
   * window.
   */
  directory?(req: { kind: 'index' }): Promise<DirectoryIndex>;
  directory?(req: { kind: 'skills' }): Promise<SkillsIndex>;
  directory?(req: { kind: 'bot'; slug: string }): Promise<BotFile>;
  directory?(req: { kind: 'added'; slug: string }): Promise<null>;
  /**
   * Asking once for a star on GitHub (main's electron/githubStar.ts): `check` says whether to ask now and how a yes
   * would star (the GitHub CLI here, or GitHub connected in Apps); `finished` notes a bot's finished reply; `answer`
   * keeps "Not now" or "Don't ask again"; `star` stars, or opens the repository's page when it can't. Absent from a
   * main process older than the window.
   */
  githubStar?(req: { op: 'check' }): Promise<{ show: boolean; via?: 'gh' | 'apps' }>;
  githubStar?(req: { op: 'finished' } | { op: 'answer'; answer: 'later' | 'never' }): Promise<null>;
  githubStar?(req: { op: 'star' }): Promise<{ starred: boolean; via?: 'gh' | 'apps'; opened?: boolean }>;
  /** Where a dropped or pasted file lives on disk ('' for one that has no file, like a copied screenshot). */
  pathForFile(file: File): string;
  /** A picture on disk the window can't decode (HEIC, TIFF…) as a JPEG ≤2048px (macOS `sips`, else nativeImage); null when it can't. */
  imageToJpeg(path: string): Promise<{ data: string; mimeType: string } | null>;
  /** a file's thumbnail as the system draws it (a data: URL), null where there is none */
  fileThumbnail(path: string): Promise<string | null>;
  setTheme(theme: 'system' | 'light' | 'dark'): Promise<void>;
  /** The language the window applied (`chosen`: picked in Settings, not Automatic), for main's menus and notifications. */
  setLanguage?(code: string, chosen: boolean): void;
  onNativeTheme(cb: (dark: boolean) => void): () => void;
  getNativeTheme(): Promise<boolean>;
  windowControl(action: 'minimize' | 'maximize' | 'close'): void;
  /** the window's zoom, 1 for 100% (Settings › Appearance › Interface size; the View menu's zoom is the same one) */
  zoom: { get(): number; set(factor: number): void };
  /**
   * macOS: `place` puts the window's traffic lights on the top bar's centre line at the page's zoom (asked again when
   * the zoom changes); `onFullScreen` hears the window going in and out of full screen, where they are hidden.
   * Windows and Linux: `tint` paints the window buttons' area the colour of the strip under it (`#rrggbb`), as tall as
   * that strip (px at 100%; 0 keeps the window's own height).
   * macOS: `windowGlass` lays Liquid Glass (macOS 26 and later) under the whole page, or takes it away; it resolves
   * whether the glass is there (false before macOS 26, where the window's vibrancy shows instead). `windowActive` is
   * whether the window is in front, and `reducedTransparency` the system's Reduce transparency, each heard again as it
   * changes. Optional: a preload from before.
   */
  windowChrome: {
    place(): void;
    tint(color: string, height: number): void;
    onFullScreen(cb: (full: boolean) => void): () => void;
    windowGlass?(on: boolean): Promise<boolean>;
    windowActive?(): Promise<boolean>;
    onWindowActive?(cb: (active: boolean) => void): () => void;
    reducedTransparency?(): Promise<boolean>;
    onReducedTransparency?(cb: (on: boolean) => void): () => void;
  };
  /** Opens Terminal.app running a command (used for provider login flows). */
  openTerminal(command: string): Promise<void>;
  openSystemSettings(pane: 'accessibility' | 'screen_recording' | 'input_monitoring' | 'microphone'): Promise<void>;
  /** Asks the OS to let AppuBot use the microphone (macOS prompts once); elsewhere 'unknown' and the browser's own prompt applies. */
  requestMicrophone(): Promise<'granted' | 'denied' | 'unknown'>;
  /** Whether macOS lets AppuBot use the microphone, without asking ('not-asked' until it has); elsewhere 'unknown'. */
  microphoneAccess(): Promise<'granted' | 'denied' | 'not-asked' | 'unknown'>;
  /** This Mac's name as Finder shows it ("Sarthak’s MacBook Pro"), read again on every ask. Optional: a preload from before. */
  computerName?(): Promise<string>;
  /** Whether the person is at this Mac: the window in front, or the keyboard or mouse used lately with the screen unlocked. Optional: a preload from before. */
  atComputer?(): Promise<boolean>;
  /**
   * The person just typed or clicked in the window: an update waiting to install doesn't restart AppuBot under them.
   * The Mac's own gateway only hears of work done on this Mac, so with an AppuBot computer on screen nothing else
   * says the app is in use.
   */
  usedApp?(): void;
  /**
   * Usage analytics (chat-core `analytics`): main's `AnalyticsService` sends them for the window, so they are this
   * app's whichever computer is on screen; the web build has a client of its own. Only catalog events leave. `account`:
   * the web build's (main reads this Mac's account itself). Absent from a main process older than the window.
   */
  analytics?: AnalyticsBridge;
  relaunch(): void;
  /** Main asks before quitting (`working`: bots mid-turn). Ack at once if the dialog can show, then answer. */
  onQuitRequest(cb: (req: { id: number; working: number }) => void): () => void;
  /** Main stopped waiting for that request (no ack in time, the window hung, or the app is stopping): drop its dialog. */
  onQuitCancel(cb: (id: number) => void): () => void;
  /** ⌘Q while a bot works (macOS): the hint to show over the window, null once it goes */
  onQuitHint(cb: (hint: { botIds: string[]; working: number } | null) => void): () => void;
  quitAck(id: number): void;
  answerQuit(id: number, ok: boolean): void;
  /** The menu bar's call bar (`?view=voicebar`): its content size, so the window fits it with its bottom edge kept. */
  voiceBarSize(size: { width: number; height: number }): void;
  /** Clicks go through the call bar's window to what's behind it (around the bar), or are taken again. */
  voiceBarIgnore(ignore: boolean): void;
  voiceBarClose(): void;
  /** The menu bar's "End call": hang up (the page then closes its window). */
  onVoiceBarEnd(cb: () => void): () => void;
  /** Brings the main window forward. */
  showApp(): void;
  /** A window over other apps (push to talk, the bots at the top of the screen, the dock): its content's size, so the window fits it. */
  floatSize(size: { width: number; height: number }): void;
  /** Clicks go through that window to what's behind it (around its content), or are taken again. */
  floatIgnore(ignore: boolean): void;
  /** That window has something to show, or nothing (it hides, taking no clicks). */
  floatShow(show: boolean): void;
  /** Opens a bot, a group's room (`chatId`: which of its threads) or the new bot dialog in the main window, in front of the app in use. `computer`: the bot is this computer's, put on screen first; `draft`: words for the chat's message box, not sent. */
  openInApp(to: { botId: string; computer?: 'local'; draft?: string } | { groupId: string; chatId?: string } | { newBot: true } | { chatId: string; computer: 'cloud' }): void;
  /** the main window only: the Dashboard in a window of its own (electron/dashboardWindow.ts), or the open one brought forward */
  openDashboardWindow(): void;
  /** The push-to-talk panel is done (sent, cancelled, or left): it hides until the shortcut comes again. */
  talkHide(): void;
  /** The push-to-talk shortcut was pressed: `fresh` when it just opened the panel, else while the panel is up. */
  onTalkKey(cb: (key: { fresh: boolean }) => void): () => void;
  /** Settings: the push-to-talk shortcut in use (null: off), whether the system gave it to AppuBot, and the ones to pick from. */
  talkStatus(): Promise<{ shortcut: string | null; registered: boolean; choices: string[] }>;
  /**
   * Settings › Hey Appu: its talk and open shortcuts as they apply (null: none free), the ones to pick from, push to
   * talk's (null: off), and whether the system gave AppuBot the open one. Null before the settings were first read.
   */
  heyAppuKeys(): Promise<{ talk: string | null; open: string | null; choices: string[]; pushToTalk: string | null; openRegistered: boolean; talkRegistered?: boolean } | null>;
  /** The bots at the top of the screen moved to another screen: around its notch, or a pill. */
  onGlanceShape(cb: (shape: GlanceShape) => void): () => void;
  /** The pointer is on the island (it takes clicks) or not (clicks go through to what's behind). */
  glanceHit(hit: boolean): void;
  /** The island is in use, from the pointer arriving until its close has settled: it stays on its screen and may hold the keyboard. */
  glanceActive(active: boolean): void;
  /** Linux, which forwards no pointer moves to a click-through window: where the pointer is, in the window's px. */
  onGlancePointer(cb: (p: { x: number; y: number }) => void): () => void;
  /** A finger tapped the MacBook's camera housing: the panel opens, or closes if it was open. */
  onGlanceTap(cb: () => void): () => void;
  /** A finger's tap on the notch: whether this Mac has one, and whether taps turned out not to be felt here. */
  notchTaps(): Promise<{ notch: boolean; missing: boolean }>;
  /** Finds how light a tap should count here; the taps open nothing meanwhile. Call what it returns to end it. */
  calibrateNotch(cb: (c: NotchCalibration) => void): () => void;
  /** Hey Appu's open shortcut: open the island's panel with the caret in its ask box */
  onHeyAppuOpen(cb: () => void): () => void;
  /** Hey Appu's talk key went down: this island listens (held: until the keys come up; tapped: until the speech ends). */
  onHeyAppuTalk(cb: () => void): () => void;
  /** This island listens (its mic button) or stopped listening (it gives the keyboard back). */
  heyAppuTalking(on: boolean): void;
  /** Where the pointer is now, in screen points (for "click" when the talk key comes up). */
  heyAppuPointer(): Promise<{ x: number; y: number }>;
  /** Whether this island is Hey Appu's voice (the last one talked to): it reads answers aloud. Asked at once. */
  onHeyAppuVoice(cb: (here: boolean) => void): () => void;
  /** Hey Appu's drawings: the pointer is on a drawing's line or words (it takes clicks) or not (clicks go through). */
  drawHit(hit: boolean): void;
  /** Linux, which forwards no pointer moves to a click-through window: where the pointer is, in the drawing window's px. */
  onDrawPointer(cb: (p: { x: number; y: number }) => void): () => void;
  /** The main window: a menu bar call opened, so voice mode here ends (one conversation at a time). */
  onEndVoice(cb: () => void): () => void;
  /**
   * The menu bar menu opens a place in the window: Settings, the support chat or a bot. A clicked notification opens
   * its chat (`chat`: `id` the thread, or `groupId` a group's room) on the computer it is on (`computer`: `local`,
   * `cloud`, `cloud:<team>`), which the window switches to first. An `appubot://apps/open` link opens Connect apps
   * on one app (`apps`: `id` its slug). The bots at the top of the screen open a bot or a group's room (`group`:
   * `groupId`, and `id` which of its threads) on the computer on screen.
   */
  onNavigate(cb: (to: { to: 'settings' | 'bot' | 'group' | 'newBot' | 'chat' | 'apps' | 'workflow' | 'marketplace'; id?: string; computer?: string; groupId?: string; step?: string; draft?: string }) => void): () => void;
  /**
   * A Composio sign-in the window started for the cloud computer came back to `appubot://apps/signed-in` (main checked
   * the link): hand it to the cloud with `apps.finishSignIn`.
   */
  onAppsSignedIn(cb: (back: { code?: string; state?: string; error?: string }) => void): () => void;
  /**
   * Photon's sign-in for a bot's iMessage, started for the cloud computer, came back to `appubot://imessage/signed-in`
   * (main checked the link): hand it to the cloud with `messengers.finishSignIn`.
   */
  onImessageSignedIn(cb: (back: { code?: string; state?: string; error?: string }) => void): () => void;
  /** The main window's voice mode started: an open menu bar call hangs up through its own end path. */
  endVoiceBar(): void;
}
declare global { interface Window { appubot: AppuBotDesktopApi } }
export {};
