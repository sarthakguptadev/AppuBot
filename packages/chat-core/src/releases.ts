import type { ReleaseNotes } from './whatsNew';

/**
 * What's new, newest first: shown once after an update (the desktop's sidebar card, then the dialog), listed in
 * Settings › What's new, and on the website's /releases page (only versions already published there). Add the next
 * release's notes under the date it should ship (or earlier: an installed version shows the newest notes at or below
 * it), in plain words for users, like the release page's `Changelog:` lines.
 * The first feature is the one the card shows. The update dialog shows the release's `headline` (one short line), its
 * first four features (put the biggest first) as title and `summary` (two short lines; the full `description` stays in
 * Settings and on the website), an icon per feature, its header picture (made with the desktop's scripts/whats-new-header.mjs; without one it draws
 * a stand-in with the version) and, only for real measured results, a card of one or two `stats` over the picture.
 */
export const RELEASES: readonly ReleaseNotes[] = [
  {
    version: '2027.102.2',
    headline: 'A free week for the bots on your computer, and a furry Appu',
    features: [
      {
        id: 'week-for-everyone',
        icon: 'cloud',
        title: '7 free days in the cloud, for your bots here too',
        summary: 'Already have bots on this computer? Try them in the cloud for 7 days, no card needed.',
        description: 'If you already have bots on this computer and haven’t used your free week yet, AppuBot now offers it after you sign in: 7 days in the cloud, no card needed. Nothing moves until you say so, and a bot in a chat app the cloud can’t connect stays here and keeps answering.',
      },
      {
        id: 'furry-appu',
        icon: 'bot',
        title: 'Appu is furry, and brings his team',
        summary: 'Appu is furry from the loading screen on. A new install opens on bots you can pick up and throw.',
        description: 'Appu is furry everywhere in the app, from the loading screen on. And a new install now opens on a team of bots that fall in and can be picked up and thrown.',
      },
      {
        id: 'second-way',
        icon: 'globe',
        title: 'A second way to the cloud',
        summary: 'Some home networks block appu.bot. AppuBot now goes through a second address by itself.',
        description: 'Some home networks block appu.bot. AppuBot now notices, reaches your account and your cloud bots through a second address by itself, and opens the sign-in page there too. If a network blocks both, AppuBot tells you to try another one.',
      },
      {
        id: 'which-computer',
        icon: 'computer',
        title: 'Warnings say which computer they mean',
        summary: 'A warning about a full memory or disk names the computer and says what helps there.',
        description: 'The warnings about a full memory, a busy processor or a full disk say which computer they are about, this one, your cloud computer or a server by its name, and what helps there. On a Mac, the one about memory no longer comes up when the memory couldn’t be read properly.',
      },
      {
        id: 'plans-and-credit',
        icon: 'card',
        title: 'Plans side by side, and clear words when free use runs out',
        summary: 'All plans fit in one window, and the chat says what ran out and how to go on.',
        description: 'Choosing a plan fits in the window, with all the plans side by side. When your free credit, or the free AI for the day, is used up, the chat says so in your language and shows the way to a plan. And if the payment of a plan someone shares with you fails, the app says it is paused.',
      },
      {
        id: 'small-fixes',
        icon: 'check',
        title: 'Small fixes',
        summary: 'Clearer help when ChatGPT refuses a sign-in code, and a sidebar button that is easy to press.',
        description: 'When ChatGPT refuses a sign-in code, AppuBot says which ChatGPT setting to turn on. On a Mac with the list folded, the sidebar button no longer touches the window buttons.',
      },
    ],
  },
  {
    version: '2027.102.1',
    headline: 'Groups keep all their bots, and a cancelled plan is kept with one press',
    features: [
      {
        id: 'groups-whole',
        icon: 'users',
        title: 'Groups keep all their bots',
        summary: 'A bot that goes to the cloud or comes back keeps its place in its groups.',
        description: 'When one bot of a group moves to the cloud or back to your computer, it keeps its place in the group. Groups on your computer that had lost a bot this way get it back when AppuBot starts.',
      },
      {
        id: 'keep-my-plan',
        icon: 'card',
        title: 'Keep my plan, with one press',
        summary: 'Changed your mind after cancelling? Keep my plan in Settings › Billing does it on the spot.',
        description: 'Cancelled your plan and changed your mind? Keep my plan in Settings › Billing now keeps it with one press, without opening the billing page.',
      },
      {
        id: 'moved-while-open',
        icon: 'cloud',
        title: 'No restart when you get the new cloud',
        summary: 'If your account gets the new cloud while AppuBot is open, your bots are there without a restart.',
        description: 'If your account moves to the new AppuBot Cloud while AppuBot is open, the app goes with it, on the same chat, and messages you typed meanwhile are kept and sent. Before, it said it couldn’t reach the cloud until you opened it again.',
      },
      {
        id: 'last-words',
        icon: 'chat',
        title: 'The list shows what was really said',
        summary: 'Each chat in your list shows its last real message.',
        description: 'Each chat in your list of bots shows its last real message, never a note like “Session closed”. And when OpenCode is out of free use, the chat says so instead of working without end.',
      },
    ],
  },
  {
    version: '2027.101.2',
    headline: 'On a plan, your bots move to the cloud by themselves',
    features: [
      {
        id: 'bots-move',
        icon: 'cloud',
        title: 'Your bots move to the cloud by themselves',
        summary: 'On a plan, the bots on your computer go to the cloud while you keep working.',
        description: 'On a plan, the bots on your computer move to the cloud by themselves, with their chats, files and routines, while you keep working. Bots you brought back to your computer before the plan started go too. A bot in the middle of something goes when it is done, and one the cloud can’t take yet stays on your computer and says why. Passwords and sign-ins stay on your computer, and so do the originals, switched off.',
      },
      {
        id: 'missed-routine',
        icon: 'routine',
        title: 'When a routine didn’t run',
        summary: 'If your computer was off at a routine’s time, AppuBot tells you once and offers the cloud.',
        description: 'If your computer was off or asleep, or AppuBot was closed, when a routine was due, a small card says so once, at most once a day. Its button has your bots work in the cloud instead, and “Don’t show again” turns it off.',
      },
      {
        id: 'one-list',
        icon: 'bot',
        title: 'One list of bots',
        summary: 'On the new cloud, all your bots are in one list, even if you still have your earlier cloud computer.',
        description: 'If you moved to the new AppuBot Cloud and still have your earlier cloud computer, all your bots are in one list now. The computer itself is in Settings › Account.',
      },
      {
        id: 'usage-credits',
        icon: 'card',
        title: 'Plans say what you get more of',
        summary: 'The big figure on each plan, like 2.5×, now says what it counts: Usage Credits.',
        description: 'The big figure on each plan, like 2.5×, now says what it counts: Usage Credits, for AppuBot AI and for cloud computers.',
      },
    ],
  },
  {
    version: '2027.101.1',
    headline: 'The new AppuBot Cloud, tabs, and a new look for your bots',
    features: [
      {
        id: 'new-cloud',
        icon: 'cloud',
        title: 'The new AppuBot Cloud',
        summary: 'Your bots work in the cloud with your computer off. Your first week is free, with no card.',
        description: 'Your bots can live in the cloud, so they keep working while your computer is off. When a job needs a computer, the bot starts one, and you can watch its screen and take over. Sign in with a free account and your first 7 days in the cloud are free, with no card. After that, plans start at $19 a month, with Usage Credits for AppuBot AI and for cloud computers. The app on your own computer stays free. If you already have a cloud computer, it stays as it is until we move it to the new cloud.',
      },
      {
        id: 'bring-your-bots',
        icon: 'bot',
        title: 'Bring your bots to the cloud',
        summary: 'One press brings your bots to the cloud with their chats and files, or back to your computer.',
        description: 'On the new cloud your bots are one list. One press brings the bots on your computer there, with their chats and files, and you can bring them back to your computer the same way.',
      },
      {
        id: 'tabs',
        icon: 'chat',
        title: 'A row of tabs, and one list of bots',
        summary: 'Chats, pages and workflows open as tabs along the top, with your bots listed beside every page.',
        description: 'What you have open is a row of tabs along the top: chats, pages and workflows. Your bots stay listed beside every page, one row each, and a press opens the bot’s chat. Older chats are in Search, under Earlier chats.',
      },
      {
        id: 'bots-look',
        icon: 'bot',
        title: 'A new look for your bots',
        summary: 'Smoother shapes in plain colour, and in a chat the bot stands on its name, larger.',
        description: 'Bots have smoother shapes, drawn in their plain colour, and the one with the curl is redrawn. In a chat the bot stands on its name, larger and without a circle around it. A working bot in the list moves instead of wearing a spinner.',
      },
      {
        id: 'tap-the-notch',
        icon: 'computer',
        title: 'Tap the notch',
        summary: 'On a MacBook with a notch, tap it with your finger to open your bots, and again to close them.',
        description: 'On a MacBook with a notch, you can tap the notch with your finger to open your bots, and tap again to close them. Turn it on in Settings › General › On your screen. A click on the bots in the notch now works while another app is in front, too.',
      },
      {
        id: 'reach',
        icon: 'phone',
        title: 'Your computer from your phone, the web and chat apps',
        summary: 'Reaching your own computer from your phone, the web and chat apps comes with a paid plan.',
        description: 'Reaching your own computer from your phone, the web, Telegram, WhatsApp, Slack, Discord and iMessage comes with a paid plan, and so does running AppuBot on servers of your own. The app on your computer stays free. The phones you paired and the chat apps you set up are kept, and work again with a plan.',
      },
      {
        id: 'opencode-limit',
        icon: 'clock',
        title: 'OpenCode’s limit says when it resets',
        summary: 'When OpenCode is out of free use, the chat says so and when it resets.',
        description: 'When OpenCode is out of free use, the chat says so and when it resets, instead of working without end.',
      },
      {
        id: 'add-anything',
        icon: 'search',
        title: 'Every agent and every model provider, in one list',
        summary: 'Settings › Bots › Add lists every ACP agent and model provider. Search, pick one, add it.',
        description: 'Settings › Bots › Add is one searchable list of every agent in the ACP registry and every model provider AppuBot connects to, each with its logo. Pick an agent and AppuBot downloads it and asks you to sign in. Pick a provider, paste its key, and its models are found for you to choose from. Claude, OpenAI, Gemini, Kimi, OpenCode and Ollama each have one row for both their agent and their key or plan.',
      },
      {
        id: 'providers',
        icon: 'key',
        title: 'More model providers',
        summary: 'OpenRouter, Bedrock, Vercel, Cloudflare, Fireworks, Together, NVIDIA and more, with a key each.',
        description: 'Bots can now use models from Anthropic, OpenAI, OpenRouter, Google Gemini, xAI, Amazon Bedrock, Vercel AI Gateway, Cloudflare AI Gateway, Fireworks, Together AI, DeepInfra, Baseten, NVIDIA, Meta, Neon, Ramp Router, and the OpenCode Go, GLM, Ollama Cloud, Kimi Code and Morph plans. Plans with limits on use show a short note when you add them. Your own server can speak the OpenAI, OpenAI Responses or Anthropic API.',
      },
      {
        id: 'agents-anywhere',
        icon: 'computer',
        title: 'Registry agents run without Node.js or uv',
        summary: 'An agent installed from npm or Python gets its own Node.js or uv, on a Mac, a PC or a cloud computer.',
        description: 'AppuBot downloads the Node.js or uv an agent needs when the computer has none, so agents from the ACP registry install on any Mac, PC or cloud computer. When the registry can’t be reached, the list that ships with the app is used, and an agent with no build for your computer says so.',
      },
    ],
  },
  {
    version: '2026.1218.2',
    headline: 'AppuBot\'s new look on film, quicker pages and three new bot shapes',
    features: [
      {
        id: 'new-look-film',
        icon: 'sparkles',
        title: 'AppuBot\'s new look, on film',
        summary: 'A short film of the new AppuBot: Appu, the new bot faces and the things a bot can wear.',
        description: 'A short film shows AppuBot\'s new look: Appu, the orange app icon, the new bot faces and the things a bot can wear, and appu.bot. In the app it plays at the top of this release\'s notes, muted until you turn the sound on.',
      },
      {
        id: 'quicker-pages',
        icon: 'bolt',
        title: 'Quicker pages',
        summary: 'Chats and pages switch quicker, a page you go back to shows as you left it, and none opens blank.',
        description: 'Switching between your chats, Workflows, the Marketplace, the Library and Usage is quicker, and a page you go back to shows right away, as you left it. Workflows, the Marketplace and the other pages open without a blank flash the first time.',
      },
      {
        id: 'new-bot',
        icon: 'bot',
        title: 'Three new shapes and a simpler New bot',
        summary: 'Bots come as a bunny, a sprout or a crown, and a new bot starts with something to wear.',
        description: 'Bots come in three new shapes: bunny, sprout and crown. New bot is simpler, with no title field or File or link tab, and a new bot starts with something to wear, picked at random like its shape and colour, which you can change in the row under the shapes. The + at the top of the sidebar makes a new bot; right-click it for groups and folders.',
      },
      {
        id: 'billing-picture',
        icon: 'settings',
        title: 'Billing and your picture',
        summary: 'Billing shows under Account in Settings, signed in or not, and your picture fills its button.',
        description: 'Settings shows Billing right under Account wherever the cloud is offered, signed in or not. Your profile picture fills its button at the foot of the sidebar.',
      },
    ],
  },
  {
    version: '2026.1218.1',
    headline: 'A new look, the Caramel-2 voice and a simpler Settings',
    features: [
      {
        id: 'new-look',
        icon: 'bot',
        title: 'A new look for AppuBot and your bots',
        summary: 'A new app icon, soft new bot faces with things to wear, and a chat where the bot floats at the top.',
        description: 'AppuBot has a new icon: Appu, the orange bot with two white eyes, which turns black in dark mode on its own, so the icon picker is gone. Bots have soft, rounded new faces with white eyes, and you can give one a cap, headphones, glasses, a beret, a bow or daisies from its look picker. The chat\'s top bar is gone: the bot floats at the top of its chat, and clicking it opens its side panel, where its settings, skills, memory, routines, files and chats sit in boxes that open in place. Groups float at the top the same way. On a Mac, the sidebar and the rail are one see-through glass frame, and the bot\'s circle and name are glass too.',
      },
      {
        id: 'caramel-voice',
        icon: 'voice',
        title: 'Caramel-2, a lifelike voice on Macs',
        summary: 'On Apple-silicon Macs, Settings › Voice offers Caramel-2, a lifelike English voice in five tones.',
        description: 'On Apple-silicon Macs, Settings › Voice offers Caramel-2, a lifelike English voice in five tones, as a download. Settings › Voice is shorter too: the voice, how calls talk and voice replies, with speech engines, models and downloaded files under Advanced. Voice mode keeps your words in the chat, not recordings.',
      },
      {
        id: 'settings-list',
        icon: 'settings',
        title: 'Settings in one short list',
        summary: 'A short list of pages with their own icons, Account first with Billing under it, and Storage that cleans up.',
        description: 'Settings is one short list of pages, each with its own icon, starting with Account and Billing right under it. Vault, Channels, Devices, API and Apps are under Connections, and Storage, Backups, Import and Transfer are under Data. In Storage, open a part to pick voice models, downloaded agents, chat files or logs and delete them right there.',
      },
      {
        id: 'faster',
        icon: 'bolt',
        title: 'Faster typing, scrolling and motion',
        summary: 'Typing and streaming are much faster in long chats, and messages spring into place.',
        description: 'Typing and streaming replies are much faster, especially in long chats, long chats scroll more smoothly, and AppuBot uses less battery while it waits in the background. The command palette and Find in chat appear the moment you press their keys. Messages spring into place when sent and received, and dialogs, menus and popovers fade out when they close.',
      },
      {
        id: 'computer-use',
        icon: 'computer',
        title: 'Computer use takes fewer steps',
        description: 'A bot can go straight to a window by its name, a wait ends as soon as the window shows something new, and search results on their way come back with the step instead of costing another turn. Quick turns is a switch of its own in Settings › Computer use. On a Mac, AppuBot\'s Dock icon stays while a bot uses the computer.',
      },
      {
        id: 'library',
        icon: 'folder',
        title: 'A tidier Library',
        description: 'The Library shows only files shared in chats, without voice messages, pages or web links, and its icon in the side bar is now files. The Library, the Marketplace and Usage fill wide windows, and on a Mac a file opened from the Library has the window\'s see-through top bar.',
      },
      {
        id: 'subagents',
        icon: 'users',
        title: 'Bots split work with subagents',
        description: 'Bots no longer start side threads: when a task splits up, the bot\'s own agent hands parts to its subagents. A side thread from before reads as one of the bot\'s ordinary chats.',
      },
      {
        id: 'support-analytics',
        icon: 'shield',
        title: 'Verified support chats and simpler analytics',
        description: 'Support chats from a signed-in account now show as verified to our team. Usage analytics move to a cookieless service and are always on. The app never sends your messages, files, names or email with them, and the analytics notice and its switch are gone.',
      },
      {
        id: 'calmer-details',
        icon: 'sparkles',
        title: 'Calmer details',
        description: 'Buttons and fields no longer show a ring when focused. A working bot shows a quiet grey spinner, the app icon comes alive while AppuBot starts, new messages are marked with short wavy lines either side of NEW, and the buttons at the foot of the side bar light up as circles.',
      },
    ],
  },
  {
    version: '2026.1214.1',
    headline: 'A computer picker, iMessage contact cards and easier Settings',
    features: [
      {
        id: 'computer-picker',
        icon: 'computer',
        title: 'Settings and pages show their computer',
        summary: 'Settings, Library and Planning name the computer they are for, and let you pick another at the top.',
        description: 'When the sidebar shows every computer\'s bots, Settings and pages like Library and Planning show which computer they are for, open on this computer, and let you pick another at the top. A page no longer mixes this computer\'s settings with another computer\'s.',
      },
      {
        id: 'imessage-contact-card',
        icon: 'chat',
        title: 'Save your bot in one tap on iMessage',
        summary: 'After its first reply, a bot sends its contact card, so you can save it with its name and picture.',
        description: 'On iMessage, a bot sends its contact card after its first reply to someone, so they can save it with its name and picture in one tap. It sends the card again only if its name, picture or number changes.',
      },
      {
        id: 'settings-polish',
        icon: 'settings',
        title: 'Settings are easier to scan',
        summary: 'Lines between rows, a short note only where a setting needs one, and key caps on Keyboard.',
        description: 'Settings rows have lines between them and a short note only under settings that need one. Keyboard shows its shortcuts as keys, About has a copy button for the version, Sign out is set apart, and a page that can\'t load offers Try again.',
      },
      {
        id: 'two-computers',
        icon: 'cloud',
        title: 'Two computers work better together',
        summary: 'Switching between your cloud computer and another no longer sends your messages or settings to the wrong one.',
        description: 'With your cloud computer and another one (a team\'s or one more of your own), switching between them, a switch that fails, or moving a bot from one to the other no longer leaves the window sending your messages and settings to the wrong computer, or showing the last computer\'s models, files or runs. Telegram on your computer comes back by itself once your cloud computer lets the bot go. Scheduled workflows on a cloud computer run on time while it sleeps, and a run missed while it was asleep runs when it wakes. A bot copied to another computer gets its own iMessage line, and its routines keep their time zone, one-off time, chats and missed-run choice.',
      },
      {
        id: 'simpler-billing',
        icon: 'card',
        title: 'Simpler Billing',
        summary: 'Billing no longer offers to start a team, and discount codes now come as links.',
        description: 'Billing no longer offers to start a team, since Work plans aren\'t sold any more. For more than 5 people, contact us. The "Have a code?" field is gone from Billing and setup: a discount code now comes as a link that opens checkout with the code applied.',
      },
    ],
  },
  {
    version: '2026.1213.2',
    headline: 'Library, Workflows and Dashboard on cloud computers',
    features: [
      {
        id: 'cloud-pages',
        icon: 'cloud',
        title: 'The new pages on cloud computers',
        summary: 'Library, Workflows, Dashboard and Usage now open on an AppuBot Cloud computer too.',
        description: 'AppuBot Cloud computers are updated, so the Library, Workflows, Dashboard and Usage pages open on them just as they do on your own computer, instead of asking you to update it.',
      },
      {
        id: 'usage-notice-once',
        icon: 'shield',
        title: 'The usage notice shows only once',
        summary: 'The anonymous usage notice no longer comes back after you have seen it.',
        description: 'The notice about anonymous usage data now shows only once. Turn sharing on or off any time in Settings › General › Privacy.',
      },
    ],
  },
  {
    version: '2026.1213.1',
    headline: 'Workflows, a Dashboard, a Library, the Marketplace and chats as tabs',
    features: [
      {
        id: 'workflows',
        icon: 'routine',
        title: 'Workflows',
        summary: 'Join bots, approvals, conditions and messages into steps on a board, and run them by hand or on a schedule.',
        description: 'A new Workflows page in the left rail: drag steps onto a board, connect them and watch each one light up as it runs. Steps can be a bot, a model, a condition, an approval, a wait, a file or a message, and a workflow can start by hand, on a schedule, or from a message to your bot on Telegram, Slack or Discord. Ask the workflow\'s chat for a change in plain words and the bot builds it on the board. Every run is kept, with retries, dry runs, version history, folders, notes and drawings on the board, and export and import.',
      },
      {
        id: 'dashboard',
        icon: 'chart',
        title: 'A Dashboard your bots keep',
        summary: 'Bots put numbers, charts, tables, notes and boards on a page of cards that can keep themselves up to date.',
        description: 'A new Dashboard page holds cards your bots add: numbers, charts of every kind, tables, notes, lists, timelines, kanban boards, pictures and small interactive tools. Move and resize cards, send one back to its bot for an update, or open the board in a window of its own. A card can refresh itself from a link or a command once you allow it.',
      },
      {
        id: 'library',
        icon: 'folder',
        title: 'Every file in one Library',
        summary: 'Every picture, clip and file from your chats and workflows, in folders, with search, filters and a viewer.',
        description: 'A new Library page shows every picture, clip and file shared with your bots or by them, by day, as a mosaic, grid or list. Search and filter by type, bot and time, sort files into folders (bots can too), drag them around, open pictures full screen and PDFs full page, and jump back to the message a file came from.',
      },
      {
        id: 'marketplace',
        icon: 'apps',
        title: 'The Marketplace',
        summary: 'Add ready-made bots, skills and apps from one place in the left rail, even when you\'re offline.',
        description: 'The Marketplace in the left rail lists every bot, skill and app you can add, each on its own colourful card. Add on the appu.bot website opens it straight in AppuBot. Connect apps now opens the Marketplace\'s Apps tab, and what you have added shows as Added.',
      },
      {
        id: 'chat-tabs',
        icon: 'chat',
        title: 'Chats as tabs, with back and forward',
        summary: 'Open bots and group rooms as tabs in the top bar, and go back and forward through every page and chat.',
        description: 'The top bar shows your open bots and group rooms as tabs you can switch between and close, kept after a restart, with a button at its end for the bot\'s side panel. Every page has back and forward arrows, also on ⌘[ and ⌘] (Alt+← and Alt+→ on Windows and Linux) and the mouse\'s side buttons.',
      },
      {
        id: 'usage-page',
        icon: 'bolt',
        title: 'See and stretch your AI plans',
        summary: 'A Usage page and rings in the rail show what\'s left of each plan, and bots switch accounts at a limit.',
        description: 'Usage is now a page of its own: cost and tokens by bot, chat, model and day, how fast each plan limit is going and when it resets. The rail shows a ring per signed-in AI with what is left. AppuBot warns at 80% and 95%, and when a Claude Code or Codex account hits its limit, bots carry on with your other accounts, or a message waits for the reset or another model.',
      },
      {
        id: 'planning',
        icon: 'clock',
        title: 'Planning and better routines',
        summary: 'Every routine on a day, week or month calendar, with past runs, next runs and one-off routines.',
        description: 'A new Planning page shows every routine on a calendar in its bot\'s colour, with the runs that went well or failed and what runs next. Click a day or hour to make a routine there. Routines can run once at a set time, keep their time zone, run inside a window of hours, catch up a run missed while AppuBot was closed, and list their last ten runs.',
      },
      {
        id: 'imessage-web',
        icon: 'globe',
        title: 'iMessage, and AppuBot in your browser',
        summary: 'Text your bots on iMessage, and open your cloud computer\'s bots in any browser at appu.bot/app.',
        description: 'Bots can answer on iMessage: Add channel › iMessage, sign in to your free Photon account, enter your number and text your bot from your iPhone or Mac. AppuBot also runs in the browser at appu.bot/app, with your cloud computer\'s bots, chats, approvals and settings.',
      },
      {
        id: 'plans-people',
        icon: 'users',
        title: 'Plans for you and the people you work with',
        summary: 'Starter takes 1 person, Pro up to 2 and Ultra up to 5. Bots are Personal unless you share them.',
        description: 'Each plan now says how many people it takes: Starter 1, Pro up to 2 and Ultra up to 5. Invite people to your plan from Settings › Team, and use Contact us under the plans for bigger teams or self-hosting. On a shared cloud computer each bot is Personal, seen only by you, unless you make it Shared, and each person\'s agents and sign-ins run as their own computer user.',
      },
      {
        id: 'chat-better',
        icon: 'chat',
        title: 'Chats that do more',
        summary: 'Delete one message, ask about selected words, copy tables, drop files anywhere and find in group rooms.',
        description: 'Delete a single message on every device, and the bot stops reading it. Select words in a reply to ask about them, quote them or have them explained or improved. Copy a reply\'s table as Markdown or CSV, drop files anywhere on a chat, paste long text as a file, and keep unsent words in each chat. Long chats get a rail of your messages, unread replies get a pill, a bot\'s plan shows as a card, and Find works in group rooms too.',
      },
      {
        id: 'bots-better',
        icon: 'bot',
        title: 'Bots, folders and the sidebar',
        summary: 'Duplicate a bot, give it a title, sort bots into folders and fold the sidebar to their faces with ⌘B.',
        description: 'Duplicate a bot from its menu, give bots titles like "Team lead", and sort bots and groups into folders. ⌘B (Ctrl+B) folds the sidebar to your bots\' faces. Bots move and react more, come in cat, star and robot shapes, and show a status light for working, waiting, done and stopped; a bot waiting on you shows Review or Answer in the list. New bots start on Ask.',
      },
      {
        id: 'settings-new',
        icon: 'settings',
        title: 'Your keys, size, sounds and icon',
        summary: 'Change keyboard shortcuts, the interface size, sounds, notification kinds and the app icon in Settings.',
        description: 'Settings › Keyboard lets you change shortcuts (⌘/ opens it). Appearance has an Interface size from 67% to 200%, optional sounds and a choice of app icon: Default, Dark, Christmas or New Year. Notifications lets you choose which kinds of bot news reach the desktop, and Storage warns when the processor, memory or disk stays nearly full.',
      },
      {
        id: 'never-lost',
        icon: 'shield',
        title: 'Nothing you type or save gets lost',
        summary: 'Saves survive a crash or power cut, and words you typed come back when a send or answer fails.',
        description: 'Settings, chats and other saved data survive a crash or power cut, and a damaged file comes back from its backup. Words you typed are never lost when a send fails, Try again resends pictures and files, Stop says what it stopped, and errors say what went wrong in plain words. On a Mac, quitting while a bot works takes holding ⌘Q.',
      },
      {
        id: 'notch-notices',
        icon: 'bell',
        title: 'The notch and notices',
        summary: 'The notch shows group questions and Always allow, and notices in the top right match the app.',
        description: 'The notch shows questions and approvals from group rooms, what each working bot is doing in plain words, Review or Answer on a waiting bot, and Always allow on approvals. Notices in the top right now use the app\'s own colours, buttons and icons in light and dark.',
      },
      {
        id: 'computer-runs-bots',
        icon: 'computer',
        title: 'Your computer always runs its bots',
        summary: 'Settings › Account no longer has Where your bots work. Your computer runs its own bots beside the cloud.',
        description: 'Settings › Account no longer has "Where your bots work". Your computer always runs its own bots, routines and Telegram bots next to your cloud computer, and one that was set to "Only in the cloud" runs them again.',
      },
      {
        id: 'privacy-switch',
        icon: 'key',
        title: 'A switch for anonymous usage',
        summary: 'Settings › General › Privacy turns off anonymous usage sharing. Setup asks where you heard of AppuBot.',
        description: 'AppuBot shares anonymous usage, never your messages, names or files, so we can see what to make better. Settings › General › Privacy has a switch to stop it, which also forgets this install\'s id. Setup asks where you heard about AppuBot, and you can skip it.',
      },
    ],
  },
  {
    version: '2026.1208.2',
    headline: 'Right-click shows the right actions, and Sign in when signed out',
    features: [
      {
        id: 'right-click-everywhere',
        icon: 'sparkles',
        title: 'Right-click shows the right actions',
        summary: 'Right-click a bot, thread, button or field for what you can do there, with shortcuts beside them.',
        description: 'Right-click anything in the window for the actions that fit it. Bots can be opened, renamed, pinned, marked as read or unread, moved up or down, or have their ID copied. Threads can be opened, renamed, marked, archived or deleted. Buttons that open a menu open it on right-click too. Text fields get spelling fixes, Cut, Copy and Paste, and rows show their keyboard shortcuts.',
      },
      {
        id: 'sign-in-menu',
        icon: 'key',
        title: 'Sign in from the account button',
        summary: 'When you\'re signed out, the account button offers Sign in and Create account.',
        description: 'When you\'re signed out, the account button now offers Sign in and Create account instead of Upgrade plan. Create account opens the sign-up page directly. When you\'re signed in, it shows your account, Billing, Settings and Log out.',
      },
      {
        id: 'right-click-chat',
        icon: 'chat',
        title: 'Right-click in a chat',
        summary: 'Copy a reply as text or Markdown, quote it, open or copy a link, copy code, or copy a picture.',
        description: 'Right-click a reply to copy it as text or Markdown, quote what you selected or react. Links open or copy, code blocks copy, and pictures and files open, show in Finder or copy. A message that didn\'t send can be tried again, edited or deleted, and a failed turn can be tried again.',
      },
    ],
  },
  {
    version: '2026.1208.1',
    headline: 'Every computer\'s bots look and act the same with all listed',
    features: [
      {
        id: 'all-same-as-picked',
        icon: 'computer',
        title: 'All shows bots as their computer does',
        summary: 'With all computers listed, cloud bots look and act as they do with their computer open, even after it sleeps.',
        description: 'With all your computers listed, a cloud computer\'s bots now look and act as they do with that computer picked: their picture shows what they are doing, their threads open under them, right-click, pin and drag work, and new replies are marked. A cloud computer that is asleep isn\'t greyed out any more: its bots show as they were last. When it wakes for a message from Telegram, a routine or your phone, the list follows it within seconds.',
      },
      {
        id: 'sleep-sooner',
        icon: 'cloud',
        title: 'Cloud computers sleep sooner',
        summary: 'A cloud computer you switched away from no longer stays awake for up to half an hour while you use AppuBot.',
        description: 'A cloud computer you switched away from no longer stays awake for up to half an hour while AppuBot is in front. It goes back to sleeping as usual a minute after you leave it.',
      },
    ],
  },
  {
    version: '2026.1207.2',
    headline: 'Drag bots into your order, and see every computer\'s bots work live',
    features: [
      {
        id: 'drag-reorder',
        icon: 'bot',
        title: 'Drag bots into your order',
        summary: 'Drag a bot up or down in the sidebar to move it. The order stays on its computer, so your phone sees it too.',
        description: 'Drag a bot up or down in the sidebar to change its place, with all your computers listed or just one. The order is kept on the bot\'s own computer, so your phone and your other Macs show it the same way. With the keyboard, Alt and the up or down arrow moves the bot you are on, and Escape cancels a drag.',
      },
      {
        id: 'all-live',
        icon: 'computer',
        title: 'Every computer\'s bots, live',
        summary: 'With all computers listed, bots on your other cloud computers and servers show what they are doing live.',
        description: 'With all your computers listed, bots on your other cloud computers and servers now show their latest line, when they are working or waiting on you, and new replies, as it happens, not only on the computer you have open. A cloud computer that is asleep stays asleep: its bots show as they were until it wakes.',
      },
      {
        id: 'backups-signins',
        icon: 'shield',
        title: 'Backups leave out your sign-ins',
        summary: 'Downloads and backups of a cloud computer no longer carry your chat app sign-ins, browser logins or MCP keys.',
        description: 'Downloading your bots from an AppuBot Cloud computer, and its backups, no longer include your Slack, Discord and WhatsApp sign-ins, your bots\' browser logins or your MCP keys. Restoring one keeps this computer\'s own sign-ins instead of replacing them.',
      },
    ],
  },
  {
    version: '2026.1207.1',
    headline: 'One main chat per bot, and every computer\'s bots in one list',
    features: [
      {
        id: 'main-thread',
        icon: 'chat',
        title: 'One main chat per bot',
        summary: 'Click a bot and you are in its main chat. Big asks go to threads it starts, follows and reports back on.',
        description: 'Every bot now has one main chat that stays: click the bot anywhere and you are in it. Ask for something quick and it answers there. Ask for something big, like comparing three laptops, and it starts a thread for each part, follows them, answers their questions and brings you the result in the main chat. The Threads tab sorts its threads into In progress, Done and Archived, with Archive on finished ones, and the sidebar shows only the threads still working. Open any thread to talk to it directly. Your earlier chats are kept as threads, and the bot still remembers everything it knew.',
      },
      {
        id: 'all-bots',
        icon: 'computer',
        title: 'Every bot in one list',
        summary: 'Bots from all your computers show together, each marked with its computer. The button by search picks one.',
        description: 'The sidebar lists the bots from all your computers together: this Mac, your cloud computers, your servers and your teams\'. A small chip on each bot shows which computer it is on, even with one computer, and clicking the bot opens it there. Bots on a computer that is asleep or offline are dimmed. The round computers button next to search shows one computer\'s bots or all of them, and its menu adds a computer. The column on the left now holds tabs, starting with Bots.',
      },
      {
        id: 'side-threads',
        icon: 'chat',
        title: 'Threads work at the same time',
        summary: 'Threads run on the agent and model that suit them. A live card in the chat shows them until all are done.',
        description: 'Threads a bot starts work at the same time, each on the agent and model that suit its part, and report back to the main chat when they are done. One live card in the chat shows the threads it started, each with its model, and leaves once they are all done. Stop in the chat stops them all. Pick the agents they may use, their model and how many run at once in Settings › Global.',
      },
      {
        id: 'chat-background-still',
        icon: 'image',
        title: 'A still picture behind the whole window',
        summary: 'Your chat background covers the whole window and stays still, and the cards over it are see-through.',
        description: 'The picture from Settings › Appearance › Chat background now covers the whole window as one picture that stays still when you open a panel, scroll or resize. Cards and replies over it are see-through, so it shows behind them.',
      },
      {
        id: 'bot-colour',
        icon: 'bot',
        title: 'Each chat in its bot\'s colour',
        description: 'A bot\'s chat uses the bot\'s own colour for options, the NEW line and links, instead of orange.',
      },
      {
        id: 'unread-clears',
        icon: 'check',
        title: 'Unread clears as you read',
        description: 'The unread dot and the NEW line now clear while you are reading a bot\'s chat.',
      },
      {
        id: 'support-button',
        icon: 'chat',
        title: 'Chat with us from the left',
        description: 'A chat button sits above your account at the bottom of the left column. Click it to chat with us, and a blue dot shows on it when we reply while the chat is closed. The chat loads in the app again, and knows who you are when you are signed in, so you are not asked for your email. Support in the account menu still opens the same chat.',
      },
      {
        id: 'speed-controls',
        icon: 'bolt',
        title: 'Matching speed controls',
        description: 'In the model picker, Standard, Fast and Ultracode share one look: the same round tracks, size, text and selected style.',
      },
      {
        id: 'cloud-card-scrolls',
        icon: 'cloud',
        title: 'The cloud card fits short windows',
        description: 'In a short window, the Computer tab\'s cloud card scrolls instead of getting cut off, and its button to try a plan sits right under its subtitle.',
      },
      {
        id: 'home-removed',
        icon: 'home',
        title: 'Home is gone',
        description: 'Home is gone from the sidebar: the app opens on a bot\'s chat, and your usage and limits are in Settings › Usage.',
      },
      {
        id: 'quieter-rows',
        icon: 'sparkles',
        title: 'Calmer rows and header',
        description: 'Rows in the sidebar and the Threads tab get a soft rounded fill when you point at them, and their buttons change colour instead of showing a background. The bot\'s name at the top of a chat stays centred as its arrow appears, and the Needs you label there is gone; the sidebar dots, cards and notifications still tell you.',
      },
      {
        id: 'appu-bot',
        icon: 'globe',
        title: 'AppuBot is at appu.bot',
        description: 'AppuBot\'s website is now appu.bot, and links in the app go there. Signing in and your account page open at appu.bot/app.',
      },
    ],
  },
  {
    version: '2026.1205.1',
    headline: 'Your computers on the left and Settings for every bot',
    features: [
      {
        id: 'computer-rail',
        icon: 'computer',
        title: 'Your account on the left',
        summary: 'A column on the left holds AppuBot\'s icon and your account. Connect apps sits under your bots.',
        description: 'A narrow column at the window\'s left edge holds AppuBot\'s icon and your account, with Settings in its menu. Connect apps is a full-width button under your bots.',
      },
      {
        id: 'settings-global',
        icon: 'settings',
        title: 'Set things once for every bot',
        summary: 'Settings › Global sets the model, permissions, language and instructions for every bot at once.',
        description: 'Settings › Global holds the model, permissions, language, backup models, About you and instructions every bot uses. A bot can still have its own model, permissions or voice: its Details then show a reset button that takes it back to Global. Your bots keep their current settings.',
      },
      {
        id: 'voice-call-choice',
        icon: 'voice',
        title: 'Choose how voice calls talk',
        summary: 'Settings › Voice lets you pick how calls talk: Automatic, Live call or On this device.',
        description: 'Settings › Voice now asks how calls talk: Automatic (a live call when it can, else on this device, as before), Live call (realtime voice through Codex, which needs a paid ChatGPT plan) or On this device (private, works offline, slower). Each shows whether it is ready, and the on-device voice can be downloaded right there. If you pick Live call and it can\'t start, the call says why and offers to go on with this device instead.',
      },
      {
        id: 'live-call-reasons',
        icon: 'chat',
        title: 'Live calls say why they can’t start',
        summary: 'Voice mode says why, like “Needs a paid ChatGPT plan”, instead of quietly switching.',
        description: 'When a live call can’t start, voice mode now says why, like “Needs a paid ChatGPT plan”, instead of quietly switching to the voice on this computer.',
      },
      {
        id: 'computer-name-and-marks',
        icon: 'bell',
        title: 'See which computer you are on',
        summary: 'With more than one computer, its name sits above your bots and a dot marks one that needs you.',
        description: 'With more than one computer, the name of the one on screen sits above your bots. Click it for that computer\'s plan, devices and settings, or to rename a team\'s computer. A computer you are not looking at shows a dot when one of its bots needs you, and clicking a notification about a bot switches to its computer and opens the chat.',
      },
      {
        id: 'billing-popup',
        icon: 'card',
        title: 'Plans side by side',
        summary: 'Billing opens in its own window with every plan side by side.',
        description: 'Billing opens in its own large window with every plan side by side, the same cards as on appu.bot/pricing. Settings, the + on the left, the cloud card and Upgrade plan all open it, and changing or managing your plan works as before.',
      },
      {
        id: 'settings-tidy',
        icon: 'wrench',
        title: 'A tidier Settings',
        summary: 'Rows, buttons and pickers in Settings are one size and one style.',
        description: 'Every row in a card is the same height, buttons and pickers are one size and one style, empty lists are a quiet line, and the explanations above each card are gone. Channels shows each bot\'s avatar by its name, and Backups puts Back up now beside the last backup.',
      },
      {
        id: 'no-citation-marks',
        icon: 'eraser',
        title: 'No more stray source marks in replies',
        summary: 'Replies no longer show marks like “citeturn0search0”.',
        description: 'Bots that search the web no longer leave marks like “citeturn0search0” in their replies, previews, notifications, copied text or messages on Telegram, Slack, Discord and WhatsApp. Chats you already have are cleaned too. A quote above the message box is a plain grey card.',
      },
      {
        id: 'agent-profiles-found',
        icon: 'users',
        title: 'Your other Claude Code and Codex accounts show up',
        summary: 'Agents lists the other Claude Code and Codex accounts already on your computer.',
        description: 'Settings › Agents finds the other Claude Code and Codex accounts on your computer, like ~/.claude-work or a folder set in CLAUDE_CONFIG_DIR or CODEX_HOME, and adds each one under its agent with its login. Nothing is copied: each runs from its own folder. Remove one and it stays removed.',
      },
      {
        id: 'chat-background',
        icon: 'image',
        title: 'A picture behind your chats',
        summary: 'Settings › Appearance puts a dotted landscape or your own picture behind the chat.',
        description: 'Settings › Appearance › Chat background puts one of eight dotted landscapes behind your chats, among them mountains, a forest, the ocean, a city and an aurora, each in a dark and a light version, or a picture of your own, which can be dotted too. Dim sets how far it steps back so messages stay easy to read. None, the default, keeps today\'s look.',
      },
      {
        id: 'update-dialog',
        icon: 'sparkles',
        title: 'What’s new after every update',
        summary: 'Opens once after an update with a picture for the release and its biggest changes.',
        description: 'After an update, What’s new opens once with a picture made for the release, its biggest changes with an icon each, and buttons to step to earlier and later versions. Open it any time from Settings › What’s new.',
      },
      {
        id: 'notch-app-open',
        icon: 'bell',
        title: 'The notch shows with AppuBot open',
        summary: 'Replies and questions come out of the notch while AppuBot is open, except for the chat you are reading.',
        description: 'The bots at the top of the screen now come out while AppuBot is open too, also when its window is full screen on a Mac. Only the chat you are reading stays quiet there, since you can already see it.',
      },
    ],
  },
  {
    version: '2026.1204.2',
    features: [
      {
        id: 'cloud-voices',
        title: 'ElevenLabs, Cartesia, Deepgram and OpenAI voices',
        description: 'Bots can read aloud with ElevenLabs, Cartesia or Deepgram, and hear you with any of those or OpenAI, using your own API key. Pick them in Settings › Voice, and give each bot its own voice in its Details. Your computer’s own speech stays the default.',
      },
    ],
  },
  {
    version: '2026.1204.1',
    features: [
      {
        id: 'bot-threads-in-sidebar',
        title: 'Threads under each bot',
        description: 'Open them from the arrow beside a bot.',
      },
      {
        id: 'computer-use-fewer-turns',
        title: 'Bots finish tasks in your apps in fewer steps',
        description: 'A bot can now fill in a whole form, wait for a page to load and scroll a long list to the row it wants in one go, instead of stopping to look after every click. After each go it is told only what changed in the window, so there is less for it to read.',
      },
      {
        id: 'computer-use-after-scroll',
        title: 'The right row after a scroll',
        description: 'After scrolling a list, a bot that clicks a row by its name now clicks where the row is, not where it was before the scroll. On Windows and Linux, Enter after typing into a named field goes to that field.',
      },
      {
        id: 'computer-use-linux-panel',
        title: 'Quicker clicks on Linux desktops with a panel',
        description: 'On Linux desktops with a panel or dock (XFCE, KDE) and on AppuBot Cloud computers, a bot\'s clicks, keys and scrolls no longer wait a quarter of a second each for a window that was already in front.',
      },
      {
        id: 'computer-use-steadier-steps',
        title: 'Scrolls and clicks that land where they should',
        description: 'On Linux desktops and AppuBot Cloud computers, a long scroll now arrives whole instead of stopping short. A click on something by its name finds it when the browser was behind another window, and a click right after a look no longer goes to a window you brought forward in between.',
      },
      {
        id: 'computer-use-faster-looks',
        title: 'Bots read your windows faster on Mac and Linux',
        description: 'Before a bot clicks in an app it reads the window: its buttons, fields and text. That read now takes a half to a third of the time on macOS and Linux, so every step that starts with a look is quicker.',
      },
      {
        id: 'backup-models',
        title: 'Backup models when a plan runs out',
        description: 'Give a bot up to eight backup models in Details › Backup models. When its model hits its usage limit, is signed out or stops answering, the next backup answers, and the bot goes back to its own model once that works again.',
      },
      {
        id: 'default-backup-models',
        title: 'Backup models for every bot',
        description: 'Set backup models once in Settings › General, and every bot without its own list uses them.',
      },
      {
        id: 'one-error-per-failed-turn',
        title: 'One place for a failed turn',
        description: 'A turn that fails now shows its error card in the chat only, without a second red line in the chat’s header.',
      },
      {
        id: 'channels-slack-discord',
        title: 'Talk to your bots from Slack and Discord',
        description: 'Settings › Telegram is now Channels. Each bot can have its own Slack app and Discord bot as well as its Telegram bot. Slack opens with the app already filled in from the bot. Messages there go to the bot’s current chat, and replies, approvals and files come back the same way.',
      },
      {
        id: 'channels-whatsapp',
        title: 'Talk to your bots on WhatsApp',
        description: 'Add WhatsApp to a bot in Settings › Channels and link it by scanning a QR code with your phone, or with a code you type on it. Give the bot a number of its own that people can message, or use your own number and talk to the bot in your Message yourself chat. Choices and approvals come as numbered lists: reply with the number.',
      },
      {
        id: 'channels-waiting',
        title: 'Let people in from Settings',
        description: 'When someone who isn’t on a bot’s list writes to it on Telegram, Slack or Discord, they wait in Settings › Channels and you get a notification. Let them in, or turn them away, with one click.',
      },
      {
        id: 'approval-levels',
        title: 'Four approval levels for each bot',
        description: 'Pick Ask, Edits, Auto or Full access for a bot, on any agent, and change it even while it works. Approvals waiting for you are answered as soon as the new level allows them.',
      },
      {
        id: 'never-allowed',
        title: 'Commands no level allows',
        description: 'Wiping a disk, deleting your home folder or the whole disk, fork bombs and the like are refused at every level, Full access included.',
      },
      {
        id: 'confirm-purchase',
        title: 'Confirm purchase',
        description: 'When a bot using your computer is about to press Pay, Place order, Book or the like, it waits for your Confirm purchase on your Mac, your phone or Telegram.',
      },
      {
        id: 'push-to-talk',
        title: 'Push to talk from any app',
        description: 'Hold ⌥ Space (Ctrl+Alt+Space on Windows and Linux) and speak to a bot from whatever app you’re in, then let go to send. Tap it instead to keep talking until you press it again. The answer shows in the same small panel.',
      },
      {
        id: 'bots-at-the-top',
        title: 'Your bots at the top of the screen',
        description: 'On a MacBook, your bots wait out of sight in the notch and come out when one has a question, needs your OK, hits a problem or has a reply you haven’t read. Point at it to answer right there, in a box like the one you type in, with every bot under it. It shows on every screen at once, with a notch drawn the same size on screens that have none; Settings can keep it to the main screen.',
      },
      {
        id: 'bot-dock',
        title: 'A dock for your bots',
        description: 'Turn on the dock in Settings › General to keep your bots on the edge of the screen. Click one to chat with it there.',
      },
      {
        id: 'bot-browser',
        title: 'A browser of its own for every bot',
        description: 'Each bot now browses the web in its own Chrome, apart from your windows, and stays signed in to the sites you sign it in to. Watch it from the Browser tab, take control to sign in or solve a check, then hand it back. When a site refuses it, like a Google sign-in, the bot moves the task to your own browser.',
      },
      {
        id: 'daily-digest',
        title: 'A morning summary',
        description: 'Turn on Daily digest in Settings › General to get one notification every morning with how many chats need you and what your bots finished.',
      },
      {
        id: 'search-every-chat',
        title: 'Search every chat',
        description: 'Search in ⌘K now looks through every chat of every bot, older ones included. All results lists every match by bot and chat, and opens the chat at that message.',
      },
      {
        id: 'live-calls',
        title: 'Live voice calls on your ChatGPT plan',
        description: 'With Codex signed in to your ChatGPT account, voice mode now talks with you in real time: you can speak over it, and your bot still does the work and answers. Turn it off or pick its voice in Settings › Voice. Without Codex, voice mode runs on your computer’s own speech as before.',
      },
      {
        id: 'themes',
        title: 'Themes',
        description: 'Pick one of nine themes in Settings › Appearance, each in light and dark. Or describe one to your bot, and it designs the theme and switches the app to it.',
      },
      {
        id: 'bot-api',
        title: 'Reach your bots from scripts and MCP clients',
        description: 'Give a bot its own key in Settings › API, and any script on your computer can send it a message and get the reply, at once or as it’s written. Turn on MCP server, and Claude Desktop, Cursor or Codex can list your bots, send them work, wait for replies, read chats, stop a turn and switch a bot’s model. It stays on your computer unless you allow Tailscale.',
      },
      {
        id: 'password-managers',
        title: 'Logins from 1Password and Bitwarden',
        description: 'Connect 1Password or Bitwarden in Settings › Vault, then pick which of their vaults each bot may use in its Details. Bots sign in with those logins and their one-time codes, typed by AppuBot, so they never see the password.',
      },
      {
        id: 'backups',
        title: 'Backups of everything, sealed with your password',
        description: 'Settings › Backups saves your bots, chats, memory, skills, routines, settings and Vault in one file locked with a password you choose, now or every day or week, and keeps the newest few. Restore one on this computer or another, your cloud computer included.',
      },
      {
        id: 'documents-dashboards',
        title: 'Documents and dashboards',
        description: 'Ask a bot for a PDF, Word document, Excel workbook or PowerPoint deck, and it makes a real file, shows it in the chat and saves it in its folder. Give it a CSV or Excel file and it can answer questions about the data and show you a dashboard of charts and tables.',
      },
      {
        id: 'menus-one-look',
        title: 'Every menu in one look',
        description: 'Menus, pickers and lists open in the same rounded panel, with even rows and finer lines between groups. Choices in Settings open this list too, instead of the system’s.',
      },
      {
        id: 'cloud-bots-use-your-computer',
        title: 'Cloud bots can use your own computer',
        description: 'Bots on your cloud computer can run commands, look at the screen, open apps and links, and work in apps on your Mac, Windows or Linux computer. Pick each bot’s level in Settings › Transfer: off, ask first, or full. A bar shows while a bot is at work, and Stop ends it at once.',
      },
      {
        id: 'computer-use-rows-further-down',
        title: 'Rows further down a list, in one go',
        description: 'A bot that clicks a row by its name now scrolls to it by itself when the row is further down the list, instead of failing first and looking again. Finding a row in a long list also reads the window fewer times on the way. And a file far down a folder of hundreds in a web page is found, where the scroll used to reach it and still fail.',
      },
      {
        id: 'computer-use-windows-steps',
        title: 'Quicker steps on Windows',
        description: 'On Windows, a bot\'s clicks, keys and scrolls are quicker: checking which window is in front no longer asks every open app. And a bot scrolling to a row in a browser page that is behind your windows now lands on the row, where it used to give up or go past it.',
      },
      {
        id: 'computer-use-right-place',
        title: 'Typing and clicks that go where they should',
        description: 'On Linux, typing after a click on another field no longer goes back into the field the bot typed into by name. A click by name no longer goes by an old look of a list that has since been scrolled, on a Mac it no longer lands on the window\'s corner when the row is out of sight, and select-all inside a run of steps no longer types the letter "a".',
      },
    ],
  },
  {
    version: '2026.1203.2',
    features: [
      {
        id: 'faster-computer-use',
        title: 'Faster computer use on Mac, Windows and Linux',
        description: 'A bot’s clicks, typing, keys and scrolling in your apps are much quicker, and more of them land, web pages included. On a Mac, a click on screen now takes a fraction of a second instead of about three.',
      },
      {
        id: 'background-no-pointer',
        title: 'Working behind your windows without taking your pointer',
        description: 'With Work in the background on, a bot’s clicks, typing and scrolling on a Mac, and its clicks on web pages and scrolls in lists on Windows, no longer move your pointer or take focus. A few steps, like scrolling a web page that is fully covered, still bring the bot’s window forward for a moment once you pause, then put you back.',
      },
      {
        id: 'linux-computer-use',
        title: 'Steadier computer use on Linux',
        description: 'Typing after a click on a field now lands in that field, and lists scroll behind your windows without taking your mouse.',
      },
    ],
  },
  {
    version: '2026.1203.1',
    features: [
      {
        id: 'web-apps',
        title: 'Manage your cloud computer’s apps from the web',
        description: 'See, connect and disconnect your cloud computer’s apps from your web account.',
      },
      {
        id: 'grok-sign-in-lost',
        title: 'Grok tells you when its sign-in stops working',
        description: 'When Grok stops accepting your sign-in, Agents now shows it as not logged in, and Sign in on the chat’s error card starts signing in to it right away.',
      },
      {
        id: 'mixed-directions',
        title: 'Right-to-left and left-to-right in one message',
        description: 'Messages that mix right-to-left and left-to-right languages now show each paragraph in the right direction.',
      },
    ],
  },
  {
    version: '2026.1202.3',
    features: [
      {
        id: 'picker-stays-open',
        title: 'The model picker stays open on your pick',
        description: 'Picking a model keeps the picker open on that model’s own options, so you can set its level and switches right away. Each model remembers the level and switches you picked for it.',
      },
      {
        id: 'opencode-levels',
        title: 'OpenCode models show their real levels',
        description: 'OpenCode’s models now list the reasoning levels they really have, instead of “Set by the model”.',
      },
    ],
  },
  {
    version: '2026.1202.2',
    features: [
      {
        id: 'quiet-loading',
        title: 'No more “Couldn’t load” while a screen opens',
        description: 'Panels and settings no longer flash “Couldn’t load” or “No files yet” while they open. They show a quiet placeholder until the content is there.',
      },
      {
        id: 'faster-start',
        title: 'A faster start',
        description: 'The desktop app starts faster and does less work while a reply streams in.',
      },
      {
        id: 'lighter-titles',
        title: 'Lighter titles in chat',
        description: 'Titles in chat now use a lighter, cleaner font.',
      },
    ],
  },
  {
    version: '2026.1202.1',
    features: [
      {
        id: 'model-own-options',
        title: 'Each model shows its own options',
        description: 'The model picker now shows every model’s real effort levels and default, and its switches (Thinking, Fast mode, Ultracode) only where the model has them.',
      },
      {
        id: 'older-models-search',
        title: 'Older models fold away, search finds more',
        description: 'Older models sit under Show more, and the search finds a model by any words of its name.',
      },
      {
        id: 'ended-credit',
        title: 'An ended credit stops promising a return',
        description: 'The included Claude limit no longer says when a credit comes back if that credit has ended for good.',
      },
    ],
  },
  {
    version: '2026.1201.4',
    features: [
      {
        id: 'levels-follow-model',
        title: 'Effort levels always belong to your model',
        description: 'The effort levels in the model picker now always belong to the model you chose, not to another one.',
      },
      {
        id: 'refresh-models',
        title: 'Refresh an agent’s models',
        description: 'More agents now show their own models in the picker, and a refresh button beside the search reads an agent’s models again.',
      },
    ],
  },
  {
    version: '2026.1201.3',
    features: [
      {
        id: 'thread-status',
        title: 'See each chat’s status in the sidebar',
        description: 'Under an open bot, each chat shows how long ago it was active, and beside it whether it has something unread, is waiting on you, or is being worked on.',
      },
      {
        id: 'memory-no-rename',
        title: 'Memory no longer renames your chats',
        description: 'A chat is no longer renamed after the bot’s memory, and chats that were get their name back.',
      },
      {
        id: 'grok-models-listed',
        title: 'Grok always lists its models',
        description: 'A signed-in Grok always lists its models in the model picker, and the effort column no longer shows another agent’s model.',
      },
    ],
  },
  {
    version: '2026.1201.2',
    features: [
      {
        id: 'bot-face-turns',
        title: 'Bot faces that turn like a solid',
        description: 'Bot avatars move smoothly now: their heads turn like a real solid, with taller eyes, calm motion and natural blinks. It looks the same on the bot’s cursor and as its Telegram picture.',
      },
      {
        id: 'sonnet-5-5-name',
        title: 'Sonnet 5.5 by its name',
        description: 'AppuBot AI’s Sonnet row in the model picker is now named Sonnet 5.5.',
      },
    ],
  },
  {
    version: '2026.1201.1',
    features: [
      {
        id: 'all-languages',
        title: 'AppuBot in all 20 of its languages',
        description: 'The desktop app now speaks all 20 of its languages everywhere, from onboarding and Settings to Billing, menus, notifications and errors. Arabic reads right to left.',
      },
      {
        id: 'picker-real-models',
        title: 'A model picker with every agent’s real models',
        description: 'The model picker shows each agent’s real models and each model’s own effort levels, with the agents down the side, a search across all of them and the levels beside the list. Each agent lists one Default, and one that isn’t signed in shows no usage.',
      },
      {
        id: 'memory-in-background',
        title: 'Memory updates quietly',
        description: 'Bots now keep their memory up to date in the background, and nothing about it shows in your chats. The weekly tidy-up merges repeated facts and drops outdated ones by itself, and you can still see and edit what a bot knows in its Memory tab.',
      },
      {
        id: 'claude-included-name',
        title: '“Claude included”',
        description: 'Billing, the AppuBot AI agent and usage limits now call the Claude your plan includes “Claude included”, in every language.',
      },
    ],
  },
  {
    version: '2026.1130.4',
    features: [
      {
        id: 'first-run-intro',
        title: 'A new first run',
        description: 'A new install now shows what AppuBot does before it asks anything: bots to pick up and throw, three short slides and a demo bot to try. Then you choose where your bots work: a cloud computer, or this computer for free.',
      },
    ],
  },
  {
    version: '2026.1130.3',
    features: [
      {
        id: 'memory-search',
        title: 'Bots remember what matters',
        description: 'A bot now searches its memory by meaning, in any language, and each new chat starts with the saved facts closest to what you ask, plus anything pinned. The search runs on your computer.',
      },
      {
        id: 'memory-updates',
        title: 'Memory keeps itself up to date',
        description: 'When a chat goes quiet, the bot saves what it learned and replaces facts that changed. The chat shows what was saved, with Undo.',
      },
      {
        id: 'about-you',
        title: 'About you',
        description: 'Settings › About you holds what every bot knows about you. Each new chat starts with it, bots add to it as they learn, and you can edit it on your computer or your phone.',
      },
      {
        id: 'memory-tidy',
        title: 'Suggestions to tidy memory',
        description: 'Once a week a bot suggests merging facts that say the same thing or removing ones that are out of date. Nothing changes until you apply a suggestion in its Memory tab.',
      },
    ],
  },
  {
    version: '2026.1130.2',
    features: [
      {
        id: 'effort-levels-per-model',
        title: 'Each model gets its own effort levels and default',
        description: 'The effort slider now shows the levels the chosen model really has, from Low to Max or Ultra, in the same order and with the same names on every agent, even before the agent has started. Each model starts on its own default (Medium on Claude Code, High on Grok, and Low or Medium on Codex, depending on the model), and the reset goes back to it. New bots follow each model’s default unless you pick a level in Settings. Grok also starts on the level you picked.',
      },
    ],
  },
  {
    version: '2026.1130.1',
    features: [
      {
        id: 'effort-bar-always-shows',
        title: 'The effort bar shows every time',
        description: 'Opening the model picker on a new chat, or after changing a chat’s model, sometimes showed an empty effort bar until you sent a message. The picker now shows the levels of the chat’s own model straight away. A model without a choice of effort, like Haiku 4.5, says Set by the model in one line instead of an empty bar.',
      },
    ],
  },
  {
    version: '2026.1129.3',
    features: [
      {
        id: 'pinned-without-card',
        title: 'Pinned bots sit on the sidebar without a card',
        description: 'Pinned bots at the top of the sidebar no longer sit on a grey card: the picture and name rest on the sidebar itself. Pointing at one shows a light highlight, and the bot that is open keeps its highlight. Pinned groups look the same.',
      },
    ],
  },
  {
    version: '2026.1129.2',
    features: [
      {
        id: 'discount-code',
        title: 'Have a code? Enter it before checkout',
        description: 'Got a discount code for AppuBot Cloud? Under the plans, in Settings › Billing or while setting up, choose Have a code? and type it in before you pick a plan. The code takes the place of the $1 trial: a code for the whole price starts your plan at once with nothing to pay, and any other code gives you its price from the first day.',
      },
      {
        id: 'trial-costs-one-dollar',
        title: 'The trial says what it costs',
        description: 'Wherever AppuBot offers the trial, it now says it is 3 days for $1, on the plan cards, the sidebar card and the setup steps. A plan on its trial shows Trial in Billing.',
      },
    ],
  },
  {
    version: '2026.1129.1',
    features: [
      {
        id: 'friendly-solid-bots',
        title: 'Friendlier bots that move in 3D',
        description: 'Every bot has the same friendly face, with bigger, brighter eyes, at every size. Bots turn like solid shapes and now and then blink or glance aside while they rest. They stay one flat colour.',
      },
      {
        id: 'photo-avatars',
        title: 'Use a photo as a bot’s picture',
        description: 'In a bot’s look, Image now takes a photo (PNG, JPEG, WebP or HEIC). Drag and zoom it to crop it to a circle, and the bot shows it round everywhere, on Telegram too.',
      },
      {
        id: 'generate-look',
        title: 'A cleaner Generate',
        description: 'Generate in a bot’s look matches the rest of the app, with ideas to start from, clearer progress while your agent draws and a plain message if something goes wrong.',
      },
      {
        id: 'chief-star-sidebar',
        title: 'The chief’s star stays in the sidebar',
        description: 'Your chief bot wears its gold star only in the bot list on the left. Chats, the header, the side panel and the bot’s cursor show it without the star.',
      },
    ],
  },
  {
    version: '2026.1128.4',
    features: [
      {
        id: 'chief-star-badge',
        title: 'A gold star for your chief',
        description: 'Your chief bot wears a small gold badge with a white star on the corner of its avatar, in the app, on its cursor and as its Telegram picture. It replaces the crown.',
      },
      {
        id: 'flat-bots',
        title: 'A cleaner look for your bots',
        description: 'Bots are now one flat colour, with no shading, and still turn, nod and move in 3D as before. New bots’ orange is a slightly deeper shade.',
      },
    ],
  },
  {
    version: '2026.1128.3',
    features: [
      {
        id: 'chief-crown',
        title: 'A crown for your chief',
        description: 'Your chief bot wears a gold crown on its avatar, in the app, on its cursor and as its Telegram picture. In the app the crown turns with the bot’s head.',
      },
      {
        id: 'settings-own-pages',
        title: 'Settings pages of their own',
        description: 'Vault, Usage, Instructions, Permissions and What’s new each have their own entry in the Settings sidebar instead of sitting behind tabs on another page.',
      },
      {
        id: 'side-panel-per-bot',
        title: 'The side panel stays where you left it',
        description: 'Opening the side panel on one bot no longer opens it on every bot. Switching bots closes it, and it stays closed when you come back.',
      },
      {
        id: 'phone-app-code',
        title: 'Get AppuBot on your phone',
        description: 'Get AppuBot for mobile in the account menu shows a code to scan with your phone’s camera, with the App Store and Google Play buttons under it.',
      },
      {
        id: 'tidier-menus',
        title: 'A tidier account menu, chat and About',
        description: 'The account menu no longer shows your plan’s usage (Settings › Usage has it), the “is using an app” bar above the message box is gone, and Settings › About shows the app’s name, version and update status in a cleaner card.',
      },
    ],
  },
  {
    version: '2026.1128.2',
    features: [
      {
        id: 'bot-screen-desktop',
        title: 'Every bot’s screen is a full desktop',
        description: 'On AppuBot Cloud, each bot’s own screen now shows the same desktop as your cloud computer, with the wallpaper and the dock at the bottom, instead of a black screen.',
      },
      {
        id: 'simpler-screen-view',
        title: 'A simpler screen view',
        description: 'A bot’s Computer tab shows just its screen. Expand opens it straight to full size, with Take control under the screen and Esc to go back, and Watch in a chat opens that bot’s own screen.',
      },
      {
        id: 'screen-try-again',
        title: 'Try again when a screen can’t start',
        description: 'If a bot’s screen can’t start, the viewer says so and offers Try again, instead of reconnecting over and over.',
      },
    ],
  },
  {
    version: '2026.1128.1',
    features: [
      {
        id: 'new-look-1127',
        title: 'A fresh new look',
        description: 'AppuBot has a cleaner, roomier look: pinned bots are tiles in the sidebar, chats are wider and a bot’s messages group together, the message box is slimmer, and search, menus and dialogs open the moment you ask for them.',
      },
      {
        id: 'avatars-3d',
        title: 'Bots in 3D',
        description: 'Bot avatars are now 3D characters. The round bot is a shaded ball that turns to look at your pointer, glances about, spins and flips while it works, and does a little happy dance when it’s done.',
      },
      {
        id: 'new-settings',
        title: 'A new Settings',
        description: 'Settings opens over your chats as its own window, with one search box that finds any setting, rounded cards, larger text and blue switches. Esc or a click outside closes it.',
      },
      {
        id: 'custom-connectors',
        title: 'Add your own connectors',
        description: 'In Settings › Apps you can add your own MCP servers, remote or on this computer, or paste a config from another app. Your bots can use their tools, and you choose which bots get each one and which tools are on.',
      },
      {
        id: 'bot-screens',
        title: 'A screen for each bot',
        description: 'On AppuBot Cloud every bot gets a screen of its own, so several bots can use the cloud computer at once. A bot’s Computer tab shows its screen live, with Take control and Full size.',
      },
      {
        id: 'media-in-chat',
        title: 'Audio, video and pictures in chat',
        description: 'Songs, recordings and clips play right in the chat in AppuBot’s own player, with their real length, a scrubber and Open or Download. Pictures show as themselves in a rounded box, and the ones you send sit right over your message.',
      },
      {
        id: 'what-its-doing',
        title: 'See what a bot is doing',
        description: 'While a bot works, its chat says what it is doing right now, like “Reading report.md” or “Searching the web”, and “Working” shows the moment you send.',
      },
      {
        id: 'new-replies',
        title: 'New replies stand out',
        description: 'Pinned bots show a blue dot when they have a reply for you, and a chat marks where its new replies begin.',
      },
      {
        id: 'clearer-questions',
        title: 'Clearer questions',
        description: 'When a bot asks you something, its options are lettered A, B, C and fold to the one you pick, and the message box tells you that typing answers it.',
      },
      {
        id: 'several-messages',
        title: 'Several messages in a row',
        description: 'Bots can send as many separate messages in a row as you ask for.',
      },
    ],
  },
  {
    version: '2026.1126.2',
    features: [
      {
        id: 'add-account',
        title: 'Add another account',
        description: 'Connect apps now shows the account each app is signed in with, and an Add another account button under it. Adding a second Gmail, or a second account of any app, now opens its sign-in instead of doing nothing.',
      },
      {
        id: 'apps-search',
        title: 'Better app search',
        description: 'Search in Connect apps finds an app by several words at once, such as “send email”, and by its category, such as “CRM”.',
      },
    ],
  },
  {
    version: '2026.1126.1',
    features: [
      {
        id: 'mid-job-notes',
        title: 'Bots keep you posted',
        description: 'During a long job a bot now tells you what it is doing in a short line or two, and answers a question you ask mid-job without dropping the job. Where an AI can’t read a message mid-job, yours waits until it finishes instead of cutting the job short, and the chat says so.',
      },
      {
        id: 'follow-ups',
        title: 'Next steps under a reply',
        description: 'The suggestions under a bot’s reply are no longer the same five every time: you get two to five that still apply. A bot can add next steps of its own too, such as “Email it to the team”. Tap one to send it.',
      },
      {
        id: 'several-accounts',
        title: 'Several accounts of one app',
        description: 'Connect two Gmails, or a second account of any app, and the first one stays. Both are listed under Connect apps, you choose which is the default, and you can tell a bot which account to use.',
      },
      {
        id: 'apps-popup',
        title: 'Connect apps opens over your chat',
        description: 'Connect apps is now a popup instead of a separate page, so your chat stays where it was. Your connected apps are inside it, one click away.',
      },
      {
        id: 'opencode-tools',
        title: 'OpenCode bots get AppuBot’s tools',
        description: 'Bots on OpenCode 2.2 or later can now use the computer, send files and pages to the chat, ask you questions, and reach your connected apps, the vault, memory and goals. OpenCode 2 had hidden these from the bot.',
      },
      {
        id: 'round-rows',
        title: 'Rows and menus are round too',
        description: 'Rows, menus and icon tiles now match the round buttons: pills and circles with Shape set to Round, and as before with Squircle. Small boxes with tight corners now have the same corner as cards.',
      },
      {
        id: 'segmented-keys',
        title: 'Arrow keys in Settings',
        description: 'In Settings, the arrow keys move between the choices of a setting, and Home and End jump to the first and the last.',
      },
      {
        id: 'steadier-connect',
        title: 'Quicker to notice a lost connection',
        description: 'After your computer wakes or changes network, AppuBot Connect notices a dead connection within seconds instead of sometimes taking most of a minute. When bots hand a task back and forth quickly, their messages stay in the order they were written.',
      },
      {
        id: 'cloud-payment-day',
        title: 'A payment that didn’t go through',
        description: 'When a payment for AppuBot Cloud doesn’t go through, the app now says your bots and files are kept for one day and then deleted, with the date.',
      },
      {
        id: 'clearer-words',
        title: 'Clearer words',
        description: 'Thirteen apps under Connect apps have new descriptions, and the note for a thread that has grown too long for its model says more plainly what to do.',
      },
      {
        id: 'apache-licence',
        title: 'Open source under Apache 2.0',
        description: 'AppuBot’s code, every version from the first release on, is now available under the Apache License 2.0.',
      },
    ],
  },
  {
    version: '2026.1124.2',
    features: [
      {
        id: 'bot-handoff',
        title: 'Hand a task to another bot',
        description: 'In any chat, write @Ledger and the task goes to Ledger, which answers right there in the same chat. Bots can pass work on to each other too, and stop after a few hand-offs until you write again.',
      },
      {
        id: 'mention-menu',
        title: 'Pick a bot with @',
        description: 'Type @ in a chat or a group and a list of your bots opens where you are typing. Keep typing to narrow it, and press Enter to pick one.',
      },
      {
        id: 'smarter-palette',
        title: 'A smarter ⌘K',
        description: 'The ⌘K palette finds what you mean from the start of each word, forgives a typo, shows what matched in bold and remembers what you picked. It also searches your open chats’ messages, and lets you switch theme, model or reasoning effort without leaving it.',
      },
      {
        id: 'round-controls',
        title: 'Round all over',
        description: 'Buttons, fields and chips across the app are now fully round. Prefer the old corners? Pick Squircle in Settings › Appearance.',
      },
      {
        id: 'agents-anywhere',
        title: 'Every agent, one click',
        description: 'Codex, Copilot and OpenCode now install without Node.js, and Claude Code, Cursor and Grok with their makers’ own installers, on Mac, Windows and Linux. Sign in with your Claude, ChatGPT, GitHub, Cursor or Grok account right inside AppuBot.',
      },
      {
        id: 'windows-fixes',
        title: 'Better on Windows',
        description: 'Lending folders to another computer now works on Windows, and the usage page counts your bots’ requests as theirs.',
      },
      {
        id: 'quick-motion',
        title: 'Quicker, quieter motion',
        description: 'Menus and the side panel open at once. Settings, dialogs, popovers and tooltips fade in quickly, and tabs and lists change in place without sliding.',
      },
      {
        id: 'computer-menu',
        title: 'A tidier computer menu',
        description: 'The computer menu at the top of the sidebar now lists just your computers. Settings is still at the bottom of the sidebar.',
      },
      {
        id: 'cloud-one-day',
        title: 'An ended cloud plan',
        description: 'When a cloud plan ends, its computer is now kept for one day before it is deleted, so download anything you need right away.',
      },
    ],
  },
  {
    version: '2026.1124.1',
    features: [
      {
        id: 'apps-at-once',
        title: 'Apps open at once',
        description: 'The Apps page shows your connected apps and the catalog straight away, then checks for changes behind them. The Connect apps button’s logos come with AppuBot, so they show without waiting.',
      },
      {
        id: 'connect-after-wake',
        title: 'Back in touch after a wake',
        description: 'After your computer wakes or changes network, AppuBot reconnects to AppuBot Connect right away when the link went quiet, so your phone reaches it sooner.',
      },
    ],
  },
  {
    version: '2026.1123.1',
    features: [
      {
        id: 'voice-call-card',
        title: 'A simpler voice call',
        description: 'The menu bar voice call is now one small card: your bot, what it is doing, a level meter for whoever speaks, and Mute, Transcript, Settings and End.',
      },
      {
        id: 'device-room',
        title: 'Make room for a new device',
        description: 'When your AppuBot computer has no free place for another device, you can remove one right there instead of getting stuck.',
      },
      {
        id: 'calm-launch',
        title: 'A calmer start',
        description: 'AppuBot no longer flashes the wrong computer for a moment when it opens.',
      },
    ],
  },
  {
    version: '2026.1118.1',
    features: [
      {
        id: 'new-look',
        title: 'A fresh new look',
        description: 'Chats read like text messages, the app is set in Geist, and Settings › Appearance has eight backgrounds and round or squircle buttons. The window opens at a comfortable size and comes back the way you left it.',
      },
      {
        id: 'bot-panel',
        title: 'Set up a bot from its side panel',
        description: 'Click a bot’s name at the top of the chat for its threads, its computer and everything else under Advanced. Change its look, name and job in place; memory and instructions save as you type. New bots get a name to start with, 18 shapes, and a look made from your own image or drawn for you, then set themselves up in a short first chat.',
      },
      {
        id: 'fixes-in-place',
        title: 'Problems you can fix in place',
        description: 'When a reply can’t finish, you get a card that says why, with the fix right there: pick another model, sign in or try again. A free model that has been retired is swapped for one that works and your message is answered anyway.',
      },
      {
        id: 'files-inside',
        title: 'Files open inside AppuBot',
        description: 'Pictures, clips, sounds, documents, tables and your bots’ pages open in the app, the Files tab sorts them by kind, and files you attach show what they are before you send.',
      },
      {
        id: 'more-apps',
        title: 'More apps to connect',
        description: 'PayPal, Zapier, Fastmail, WordPress.com, Help Scout and more now connect on this computer: you sign in with your own account there, nothing else needed.',
      },
      {
        id: 'chat-extras',
        title: 'A new thread starts with a hello',
        description: 'Your bot opens each new thread itself, ideas to try show under its replies, and a mic beside the send button types what you say.',
      },
      {
        id: 'update-card',
        title: 'Updates show in the sidebar',
        description: 'When a new version of AppuBot is downloading or ready, a small card above Settings says so, with Restart right there.',
      },
    ],
  },
  {
    version: '2026.1116.2',
    features: [
      {
        id: 'app-own-on-cloud',
        title: 'Updates and notifications work on a cloud computer too',
        description: 'With your cloud computer on screen, Settings › About now shows AppuBot’s own update and lets you check for one, and Settings › General has this Mac’s desktop notifications and Open at login again. Your colour scheme no longer changes when you switch computers.',
      },
      {
        id: 'update-waits',
        title: 'An update waits while you use a cloud computer',
        description: 'A downloaded update used to restart AppuBot moments after you looked away, even if you had just written to a bot on your cloud computer. It now waits until you have left the app alone for a couple of minutes.',
      },
    ],
  },
  {
    version: '2026.1116.1',
    features: [
      {
        id: 'faster',
        title: 'A faster, lighter AppuBot',
        description: 'AppuBot opens sooner, chats open and switch faster, and a reply that is streaming in takes about half the work to draw. Scrolling up through a long chat now loads older messages as you go, without stopping at the top or jumping.',
      },
      {
        id: 'cloud-card-art',
        title: 'A painting on the cloud card',
        description: 'The AppuBot Cloud card in the sidebar now carries a small twilight painting of a river under a cloud with AppuBot’s face.',
      },
    ],
  },
  {
    version: '2026.1115.2',
    features: [
      {
        id: 'cloud-only',
        title: 'Let your bots work only in the cloud',
        description: 'If you have a cloud computer, Settings › Account › Where your bots work lets you choose “Only in the cloud”. This Mac then stops running routines and Telegram for its bots, and AppuBot opens on your cloud computer. Nothing is deleted, and you can switch back any time.',
      },
      {
        id: 'transfer-more',
        title: 'Transfer brings your groups, and fits bigger bots',
        description: 'Settings › Transfer now brings your groups over with their members, lead and model. A bot too big to send in one go leaves its heaviest part out by itself and tells you which, instead of failing with “request too large”.',
      },
      {
        id: 'mac-save',
        title: 'Bots on your cloud computer can save to your Mac',
        description: 'Each folder you lend from this Mac has a new switch, “Bots can save changes here”. With it on, a bot on your cloud computer can add or replace files there; the version it replaces goes to the Trash. It is off until you turn it on.',
      },
      {
        id: 'routine-lines',
        title: 'Routines no longer fill the chat',
        description: 'A routine’s run is now one small line you can open, not a message bubble. Runs with nothing new fold into a single line, don’t notify you and don’t mark the chat unread.',
      },
      {
        id: 'work-trail',
        title: 'See what your bot is doing',
        description: 'Settings › Appearance › Chat shows › Everything adds a trail above each reply: the files it read, the commands it ran and what it thought, folded away once the reply is done.',
      },
      {
        id: 'pin-groups',
        title: 'Pin your groups',
        description: 'Right-click a group and choose Pin to top to keep it with your pinned bots. The + button offers New bot and New group straight away.',
      },
      {
        id: 'reactions-answered',
        title: 'A reaction always gets an answer',
        description: 'React to a reply and your bot answers with a short line or a reaction of its own, even when it was asleep or busy.',
      },
      {
        id: 'github-known',
        title: 'Bots use the GitHub sign-in you brought over',
        description: 'Bots on your cloud computer know git is already signed in to GitHub there and no longer ask you for a token.',
      },
      {
        id: 'tidier-look',
        title: 'A tidier look',
        description: 'The chat’s title sits in a small box centred over the message box, Settings › Storage shows what takes the space at a glance, an empty chat has a dotted backdrop, Settings has “Back to app” at its bottom left, and Settings › About lists the credits.',
      },
    ],
  },
  {
    version: '2026.1115.1',
    features: [
      {
        id: 'cloud-vault',
        title: 'Bring your logins and keys to your cloud computer',
        description: 'Your cloud computer now locks its Vault with a key of its own that its bots can’t reach. Settings › Transfer can bring over the logins, API keys and contact info saved on this Mac, and Settings › Vault there can import the passwords saved in your browser.',
      },
      {
        id: 'quiet-working',
        title: 'A quieter working line',
        description: 'While a bot works, the chat shows just “Working” and how long it has been, not the commands it runs.',
      },
      {
        id: 'same-corners',
        title: 'The same soft corners everywhere',
        description: 'The lines above the message box, the find bar, tags and chips now have the same soft square corners as the rest of the app.',
      },
    ],
  },
  {
    version: '2026.1114.4',
    features: [
      {
        id: 'import-bots',
        title: 'Bring your bots from another assistant',
        description: 'Settings › Import brings over the bots you keep in Grok Bot, dots, Muse, OpenBot, MausBot, OpenClaw, Hermes Agent or Manus. Pick where they are now, send that assistant the message AppuBot gives you, and choose the file it answers with. Each bot arrives with its instructions, what it remembers and its skills, and its routines come along switched off so you can turn on the ones you want.',
      },
      {
        id: 'fresh-look',
        title: 'A fresh, softer look',
        description: 'Buttons and controls have soft square corners, presses and menus move more smoothly, and code blocks, memory, instructions and skills now sit in the same clear card with colours that follow your bot. Pictures fade in, voice notes glow while they play, and while a bot works you can see what it is doing right now.',
      },
      {
        id: 'settings-full-window',
        title: 'Settings, simpler',
        description: 'Settings now fills the window, with Back at the top left, one list without headings, a search button and the computer switcher right at the top.',
      },
      {
        id: 'cloud-first-visit',
        title: 'Move your bots to your cloud computer',
        description: 'The first time you open your cloud computer, AppuBot asks whether your bots should work only there or on both, and moves or copies them over with their memory, skills, files, chats and routines. Nothing is deleted from your Mac.',
      },
      {
        id: 'cloud-carry',
        title: 'Your GitHub and your files on your cloud computer',
        description: 'Settings › Transfer can now also set up git with your GitHub sign-in on your cloud computer, and let the bots there read folders you choose on this Mac while it is on, without moving your files.',
      },
      {
        id: 'import-passwords',
        title: 'Import your passwords',
        description: 'Settings › Vault can import the passwords you export from Chrome, Safari, Firefox, 1Password, Bitwarden, LastPass or Dashlane, so your bots can sign in for you without ever seeing them.',
      },
      {
        id: 'group-bubbles',
        title: 'Group chats look like your other chats',
        description: 'Messages in a group now sit in the same bubbles as a chat with one bot, each bot\'s name in its colour above its first message.',
      },
      {
        id: 'quit-normally',
        title: 'Quit like any other app',
        description: 'Cmd+Q now quits AppuBot straight away. It only asks first while a bot is still working.',
      },
    ],
  },
  {
    version: '2026.1114.3',
    features: [
      {
        id: 'voice-whole-sentences',
        title: 'A voice that finishes its sentences',
        description: 'In voice mode, a long sentence was cut in two before it was read, so you heard a line end, a pause, and a new line start in the middle of a thought. A sentence is now read whole, or paused only where there is a comma. You will notice it most with the free models, which write longer sentences.',
      },
      {
        id: 'voice-just-answers',
        title: 'Bots just answer when you speak',
        description: 'On the free models, a bot sometimes replied by talking about voice mode itself, like "your voice message came through". It now simply answers what you said.',
      },
    ],
  },
  {
    version: '2026.1114.2',
    features: [
      {
        id: 'cloud-computer-tidier',
        title: 'A tidier cloud computer',
        description: 'Groups from this computer no longer show up on your cloud computer, and the yellow dot on Settings no longer appears every time you open AppuBot there. It now shows only when the connection has really been down for a while.',
      },
      {
        id: 'cloud-name-fits',
        title: 'The computer name always fits',
        description: 'When there is little room at the top of the sidebar, your cloud computer now reads "Cloud" instead of a name cut off with dots. The menu still shows the full name.',
      },
      {
        id: 'control-says-you',
        title: 'Giving control back reads right',
        description: 'After you give the cloud computer\'s screen back to your bots, AppuBot no longer says for a moment that your email address has control. Other people watching see your name, not your email.',
      },
    ],
  },
  {
    version: '2026.1114.1',
    features: [
      {
        id: 'free-models',
        title: 'Bots that work with no account',
        description: 'AppuBot now sets up OpenCode by itself, an agent with free models that needs no account and no key. A new AppuBot starts on it, so your first bot answers straight away. If your own agent is not installed or signed in, your bots move to it. Signed in to Claude Code or Codex? Nothing changes for you, and OpenCode is there to pick.',
      },
      {
        id: 'free-models-labelled',
        title: 'Free models are easy to find',
        description: 'In the model picker, OpenCode\'s free models now say "(Free)" and come first in the list.',
      },
      {
        id: 'new-setup',
        title: 'A simpler setup',
        description: 'Setup now asks one thing first: where your bots should work. Start a cloud computer that is always on, with a 3-day free trial, or use this computer. Each choice then shows only the steps it needs.',
      },
      {
        id: 'apps-that-connect',
        title: 'Apps that connect, and long results',
        description: 'Apps that could never connect (X, Shopify, PayPal and others) are no longer listed, and a connection that fails says why. Bots can now read long results from your apps, like full emails and big lists, and the apps that need no sign-in work for every bot.',
      },
    ],
  },
  {
    version: '2026.1113.1',
    features: [
      {
        id: 'voice-on-cloud',
        title: 'Talk to the bots on your cloud computer',
        description: 'Voice mode and dictation now work while your AppuBot cloud computer is on screen. Your Mac or PC hears you, and the bot answers out loud. Settings, under Voice, shows the voice your cloud computer reads with.',
      },
      {
        id: 'phone-voice',
        title: 'Voice on the phone, with any computer',
        description: 'In the phone app you can now talk with the bots on your cloud computer too. Where the phone knows your language it can hear you by itself, so your computer has less to load before a conversation starts.',
      },
      {
        id: 'phone-steadier',
        title: 'A steadier phone app',
        description: 'Fixed a crash when opening Settings, then Account, on the phone. The phone app now opens on the computer you used last, and a cloud computer you just bought is ready on it straight away.',
      },
      {
        id: 'agent-timeout-reason',
        title: 'Clearer errors when an agent does not answer',
        description: 'When an agent takes too long to start, AppuBot now shows what the agent itself said, so it is easier to see what went wrong.',
      },
      {
        id: 'app-store-codes',
        title: 'The iPhone app is on the App Store',
        description: 'The codes for getting the phone app, in setup and in Settings under Devices, now open the App Store.',
      },
    ],
  },
  {
    version: '2026.1112.1',
    features: [
      {
        id: 'free-trial',
        title: 'Try AppuBot Cloud free for 3 days',
        description: 'Every AppuBot Cloud plan now starts with a 3-day free trial. Pick any plan and your bots get a cloud computer of their own that keeps working around the clock. Nothing is charged until the trial ends, and cancelling before then costs nothing.',
      },
      {
        id: 'trial-in-billing',
        title: 'See where your trial stands',
        description: 'While a trial runs, Settings, under Billing, shows "Free trial" on your plan and the date of the first charge, and we email you the day before.',
      },
    ],
  },
  {
    version: '2026.1111.1',
    features: [
      {
        id: 'cleaner-look',
        title: 'A cleaner, calmer look',
        description: 'AppuBot has a fresh look: a darker sidebar, flat bots without the shine, and your bots and groups in one tidy list. Pinned bots are bigger, and the one + at the top makes a new bot or a new group.',
      },
      {
        id: 'search-button',
        title: 'Search from one button',
        description: 'The search field in the sidebar is now a button. It opens one search for everything: bots, groups, chats, actions and settings.',
      },
      {
        id: 'quiet-tooltips',
        title: 'No more labels popping up',
        description: 'The little labels that appeared when the pointer rested on a button are off now. If you like them, turn them back on in Settings, under Appearance.',
      },
      {
        id: 'cloud-card-close',
        title: 'Close the cloud card',
        description: 'The AppuBot Cloud card in the sidebar now has a close button.',
      },
    ],
  },
  {
    version: '2026.1110.1',
    features: [
      {
        id: 'launch-gift',
        title: 'A launch gift: unlimited Claude, free for 24 hours',
        description: 'AppuBot is live on Product Hunt, and to celebrate everyone gets unlimited Claude in AppuBot, free for 24 hours. Open the gift when AppuBot offers it, sign in, and choose which bots use it: nothing to pay and no key to enter. When the gift ends, your bots go back to what they used before.',
      },
    ],
  },
  {
    version: '2026.1109.2',
    features: [
      {
        id: 'goals',
        title: 'Bots that keep going',
        description: 'When a job needs many steps, a bot can now propose a goal: you see it on a card, adjust it if you like and tap Allow, and the bot carries on by itself, step after step, until it’s done or needs you. A bar above the message box shows how far it got, with Pause, Resume and Stop, and you’re told when it finishes.',
      },
      {
        id: 'group-goals',
        title: 'Groups that work on their own',
        description: 'A group’s lead can set the whole group a goal: the bots hand out the parts and keep the work moving until it’s done, within the number of messages you allow, and the room tells you when it’s finished or stuck.',
      },
      {
        id: 'group-rooms',
        title: 'Group chats, all grown up',
        description: 'Groups read like a group chat now, with each bot’s name and picture, @mentions as chips and the time in every bubble. Start a new thread in a group, pick one model for every bot in it, speak a message with the voice button, attach files, and answer the bots’ questions and cards right in the room.',
      },
      {
        id: 'device-language',
        title: 'Bots speak your language',
        description: 'Bots now write in your computer’s language by default, unless you write to them in another one. Your own instructions still come first.',
      },
      {
        id: 'cloud-time-zone',
        title: 'Your cloud computer, on your time',
        description: 'Your AppuBot computer now runs on your own time zone, so a routine set for 9:00 runs at your 9:00.',
      },
    ],
  },
  {
    version: '2026.1109.1',
    features: [
      {
        id: 'bots-together',
        title: 'Bots that work together',
        description: 'Put a few bots in a group and give them something to do: they talk it through in a room of their own, hand each other parts with @Name and report back, while you read along and chime in. Mark a bot as chief and it leads its groups and can message every bot at once. Any bot can also message another one directly and get its answer.',
      },
      {
        id: 'request-cards',
        title: 'Bots ask with a card',
        description: 'When a bot needs an app connected, a Telegram bot linked, a routine approved or changed, or wants to make or change a bot, it asks on a card right in the chat: connect, paste the token, check the schedule or see each change laid out there, no trip to Settings. Forms can now take a star rating and a file too.',
      },
      {
        id: 'interface-language',
        title: 'AppuBot in your language',
        description: 'Settings › General › Language offers 19 languages: Spanish, French, German, Italian, Portuguese, Dutch, Polish, Turkish, Ukrainian, Russian, Arabic, Hindi, Bengali, Indonesian, Vietnamese, Thai, Japanese, Chinese and Korean, or it follows your computer’s language by itself. Settings, the sidebar and the message box come first; the rest follows. The phone app has the same setting.',
      },
      {
        id: 'global-instructions',
        title: 'Instructions for every bot',
        description: 'Write once what every bot should know about you and how you like things done, in Settings › Agents › Instructions (on the phone, Settings › Instructions). Each bot’s own instructions add to it.',
      },
      {
        id: 'phone-pushes-always',
        title: 'Phone notifications every time',
        description: 'Your phone now hears of every finished task, question and approval, even while you were just at your Mac, so a routine’s notice is never missed.',
      },
      {
        id: 'cloud-chats-open',
        title: 'Chats on your AppuBot computer open at once',
        description: 'A long computer-use chat no longer keeps the other chats from being kept on this Mac, so every bot opens to its conversation instead of a spinner.',
      },
      {
        id: 'telegram-cloud',
        title: 'Telegram bots connect again on your AppuBot computer',
        description: 'Telegram bots on your AppuBot computer connect again, and a Telegram bot that couldn’t start now says why and tries again by itself.',
      },
    ],
  },
  {
    version: '2026.1108.2',
    features: [
      {
        id: 'no-blank-chats',
        title: 'No more blank chats',
        description: 'A chat on your AppuBot computer that AppuBot has nothing saved for yet shows that it’s loading from the moment it opens, instead of a blank page while the computer wakes. What you last saw is also kept right up to the moment AppuBot quits.',
      },
      {
        id: 'cloud-welcome',
        title: 'What your AppuBot computer is',
        description: 'The first time your AppuBot computer comes on screen, AppuBot says what it is: a second, fresh computer in the cloud, with your Mac’s bots untouched and the computer menu to switch between them, and how to copy bots over from Settings › Transfer.',
      },
      {
        id: 'phone-app-codes',
        title: 'The phone app, one scan away',
        description: 'Pairing a phone now shows the codes for the iPhone and Android apps: point the phone’s camera at one and the store opens. In onboarding and in Settings › Devices.',
      },
    ],
  },
  {
    version: '2026.1108.1',
    features: [
      {
        id: 'chats-open-at-once',
        title: 'Chats open at once',
        description: 'Each bot’s latest chat is read ahead as soon as AppuBot connects, so opening it shows the conversation right away instead of a spinner. What was already there stays on screen while the newest messages come in.',
      },
      {
        id: 'more-chats-kept',
        title: 'Earlier chats stay ready',
        description: 'Going back to a chat you looked at a while ago shows its latest messages straight away, then catches up.',
      },
    ],
  },
  {
    version: '2026.1107.2',
    features: [
      {
        id: 'sign-in-from-here',
        title: 'Sign your AppuBot computer’s agents in from here',
        description: 'Claude Code, Google’s agents and most others now sign in on your AppuBot computer through your own browser on this Mac, where you’re already signed in. No more doing it on its screen; Codex still takes a one-time code.',
      },
      {
        id: 'steady-pickers',
        title: 'Steadier model picker',
        description: 'The thinking slider no longer turns into “Set by the model” for a moment after you switch models, and the picker keeps one size on every tab.',
      },
      {
        id: 'quieter-errors',
        title: 'Fewer false alarms',
        description: 'A chat cut off by a dropped connection reloads by itself when the connection is back, instead of showing an error.',
      },
      {
        id: 'no-slash-menu',
        title: 'A plain message box',
        description: 'Typing “/” no longer opens a list of commands. A command you type in full still reaches the bot.',
      },
    ],
  },
  {
    version: '2026.1107.1',
    features: [
      {
        id: 'quiet-connecting',
        title: 'Your chats open at once',
        description: 'Opening AppuBot, or switching to your AppuBot computer, shows your chats straight away and brings them up to date behind. No more “Waking up” or “Connecting”: AppuBot only says something if it can’t reach the computer for 30 seconds.',
      },
      {
        id: 'form-cards',
        title: 'Bots can ask with a form',
        description: 'When a bot needs a few details, it asks with a short form you fill in right in the chat. For a login or a card it asks for a Vault item, which you pick or add without the bot ever seeing the secret.',
      },
      {
        id: 'stop-button',
        title: 'Stop is back',
        description: 'While a bot works, the send button turns into Stop. Start typing and it becomes Send again, and your message reaches the bot mid-task.',
      },
      {
        id: 'agent-update-notice',
        title: 'Know when your agents can update',
        description: 'When a newer Claude Code, Codex or other agent your bots use is out, AppuBot tells you once and updates it with one click.',
      },
      {
        id: 'cloud-clipboard',
        title: 'Copy and paste with your AppuBot computer',
        description: 'While you’re in control of its screen, what you copy there lands on this Mac and what you copy here pastes there, and ⌘C, ⌘V and the other shortcuts work as you’d expect.',
      },
      {
        id: 'short-names',
        title: 'Computer names that fit',
        description: 'A long computer name shortens to “Sarthak’s Cloud” or “MacBook Pro” in the switcher instead of being cut off; the menu still shows it in full.',
      },
    ],
  },
  {
    version: '2026.11.07',
    features: [
      {
        id: 'plans-signed-out',
        title: 'See the plans before you sign in',
        description: 'Settings › Billing now shows every AppuBot computer plan right away. Pick one and AppuBot signs you in, then opens its checkout.',
      },
      {
        id: 'telegram-group',
        title: 'Join the AppuBot Users group',
        description: 'Settings › About now links our Telegram group, where you can ask questions, share what your bots do and hear first what’s new. Both X accounts sit in one row.',
      },
      {
        id: 'live-view-phones',
        title: 'Live view works from every phone again',
        description: 'If the AppuBot app on your phone hasn’t updated yet, you can click and type on this computer from its live view again.',
      },
    ],
  },
  {
    version: '2026.11.06',
    features: [
      {
        id: 'cloud-computer',
        title: 'Your own computer in the cloud',
        description: 'Get an AppuBot computer that keeps your bots working all day, even with your Mac closed. Pick a plan in Settings › Billing, bring your bots over with Settings › Transfer, and watch or take over its screen from the Computer tab. Paid plans come with a Claude launch bonus.',
      },
      {
        id: 'work-plans',
        title: 'Work plans for teams',
        description: 'Share one AppuBot computer with your team. Invite several people at once, make admins, and choose whether everyone signs in to their own AI accounts or uses the team’s.',
      },
      {
        id: 'instant',
        title: 'Everything happens at once',
        description: 'Messages you send show up instantly with the bot already working on them, and renaming, pinning, reacting and changing the model, effort or permissions never wait or jump back.',
      },
      {
        id: 'plan-limits',
        title: 'See what’s left of your AI plans',
        description: 'The model picker and Settings › Usage show how much of your Claude, ChatGPT, OpenCode Go, Grok, Cursor, Kimi and Google Antigravity plans is left, per model.',
      },
      {
        id: 'pair-sign-in',
        title: 'Sign in to pair a phone',
        description: 'Pairing a new phone now asks you to sign in to AppuBot first. Phones you’ve already paired keep working as before.',
      },
      {
        id: 'lighter',
        title: 'Faster and lighter',
        description: 'AppuBot opens faster, uses less power while it sits open, and reopens chats at once. Empty chats get a subtle animated background, which you can turn off in Settings › Appearance.',
      },
    ],
  },
  {
    version: '2026.11.04',
    features: [
      {
        id: 'support-bubble',
        title: 'Chat with me from a bubble',
        description: 'The support chat is now a chat bubble at the bottom right of the window. Click it to write to me, and close it to get back to your bots. It also opens from the Help menu, the menu bar and Settings › About.',
      },
      {
        id: 'connect-apps-button',
        title: 'A bigger Connect apps button',
        description: 'With the chat button gone from the sidebar, Connect apps now fills the bottom row, so it’s easier to find and click.',
      },
    ],
  },
  {
    version: '2026.11.03',
    features: [
      {
        id: 'voice-models',
        title: 'Pick the voice models you like',
        description: 'Settings › Voice now lets you choose the model that hears you, from 11 that run on your Mac (Parakeet, Whisper, Qwen3-ASR, SenseVoice, Hindi and more), and the voice that reads replies: Supertonic, or Kokoro with 28 English voices.',
      },
      {
        id: 'dialogs',
        title: 'A calmer look for dialogs and menus',
        description: 'New bot, routines, skills, pairing and every other dialog now look like Settings: solid, clear and easy to read in light and dark.',
      },
      {
        id: 'small-windows',
        title: 'Better in a small window',
        description: 'With the side panel open in a narrow window, the chat keeps its room, and the model picker keeps the model’s name in view.',
      },
      {
        id: 'keyboard',
        title: 'Menus work from the keyboard',
        description: 'Open a menu and use the arrow keys, Home, End and Esc. Dialogs and ⌘K also work better with VoiceOver.',
      },
      {
        id: 'fixes-2026-11-03',
        title: 'Fixes',
        description: 'Chat dates follow your 12- or 24-hour setting, “Find in chat” shows on your own messages, previews of tables read cleanly, Teach a task names the bot you picked, and checking your OpenCode sign-in no longer leaves it running.',
      },
    ],
  },
  {
    version: '2026.11.01',
    features: [
      {
        id: 'characters',
        title: 'Make your own bot characters',
        description: 'Describe a look, like “a sprout in a pot”, and your own Claude Code, Codex or other agent draws a few to pick from. Every character blinks, thinks and cheers like the rest, on Telegram and on the bot’s cursor too.',
      },
      {
        id: 'vault',
        title: 'Vault',
        description: 'Keep logins, cards, contact details and API keys in Settings › Vault. Bots can use them to fill forms and sign in without ever seeing the passwords, and they ask you first.',
      },
      {
        id: 'custom-models',
        title: 'Use your own models',
        description: 'Add Ollama, LM Studio or any OpenAI-compatible server under Settings › Providers › Add custom, and pick its models for your bots.',
      },
      {
        id: 'context-ring',
        title: 'See how full a chat is',
        description: 'A small ring next to the model shows how much of the chat’s memory is used, with Compact now when it gets full.',
      },
      {
        id: 'new-setup',
        title: 'A friendlier start',
        description: 'Setting up AppuBot now walks you through each step and shows exactly which switch to turn on for each permission.',
      },
      {
        id: 'fixes-2026-11-01',
        title: 'Fixes',
        description: 'Charts and pages no longer show a scroll bar when they fit, Usage shows only what your bots used, and Chat with Sarthak keeps one conversation.',
      },
    ],
  },
  {
    version: '2026.10.28',
    features: [
      {
        id: 'voice-mode',
        title: 'Talk to your bots',
        description: 'Press the round voice button in the chat and just talk. Your bot answers out loud, and you can cut in whenever you like.',
      },
      {
        id: 'menu-bar-call',
        title: 'Talk from the menu bar',
        description: 'Choose a bot under Talk to in the AppuBot menu bar icon for a voice call in a small bar over your work, without opening the app.',
      },
      {
        id: 'dictation',
        title: 'Dictate your messages',
        description: 'Press the mic in the chat box to speak a message instead of typing it.',
      },
      {
        id: 'private-voice',
        title: 'Voice stays on your computer',
        description: 'Hearing and speaking run on your own computer, so nothing you say is sent anywhere. Pick the models and the voice in Settings › Voice. Hindi speakers get a model of their own.',
      },
      {
        id: 'telegram-voice',
        title: 'Voice messages on Telegram',
        description: 'Send your bot a voice message on Telegram and it answers with one, with the text underneath. Turn it off with /voice off.',
      },
      {
        id: 'bot-voice',
        title: 'Bots can listen and speak',
        description: 'Bots can listen to audio files you give them and send you voice messages of their own.',
      },
      {
        id: 'visual-replies',
        title: 'Charts and pages in the chat',
        description: 'Bots can answer with a chart, a table or a diagram drawn right in the chat. Expand it to see it bigger.',
      },
      {
        id: 'steer',
        title: 'Message a bot while it works',
        description: 'Send a message while your bot is busy: Claude Code bots take it into the task they’re doing, other bots get it right after.',
      },
      {
        id: 'quick-messages',
        title: 'Quick updates from your bot',
        description: 'Bots can send a short message of their own mid-task, like “On it”, and on Telegram it arrives right away.',
      },
      {
        id: 'find',
        title: 'Find in a chat',
        description: 'Press ⌘F to search the chat you’re in and jump between matches.',
      },
      {
        id: 'quote',
        title: 'Quote a reply',
        description: 'Select part of a reply and press Quote, so your bot knows exactly what you mean.',
      },
      {
        id: 'recall',
        title: 'Bring back what you sent',
        description: 'Press ↑ in an empty chat box to bring back a message you sent before.',
      },
      {
        id: 'palette',
        title: 'Jump anywhere with ⌘K',
        description: 'Press ⌘K to go to any bot or chat, start voice, switch the theme or open a setting.',
      },
      {
        id: 'math',
        title: 'Diagrams and maths',
        description: 'Diagrams and maths formulas in replies now show properly.',
      },
      {
        id: 'gallery',
        title: 'Photo gallery',
        description: 'Click any picture in a chat to see all of its pictures.',
      },
      {
        id: 'photos',
        title: 'Big photos just work',
        description: 'Large photos are shrunk to fit and iPhone photos are converted, so your bot can always see them.',
      },
      {
        id: 'chats',
        title: 'Chats in the sidebar',
        description: 'Each bot’s chats are listed under it. Right-click one to rename it.',
      },
      {
        id: 'apps-sign-in',
        title: 'Connect apps by signing in',
        description: 'Connect Gmail, GitHub, Notion and more by signing in once in the browser, with no keys to copy. Apps you already connected elsewhere show up by themselves.',
      },
      {
        id: 'settings',
        title: 'A new Settings window',
        description: 'Settings opens over the app with a search, and Permissions has a tab of its own.',
      },
      {
        id: 'appearance',
        title: 'Appearance',
        description: 'Pick light or dark, how see-through the app is, Enter or ⌘Enter to send, and a 12- or 24-hour clock in Settings › Appearance.',
      },
      {
        id: 'usage',
        title: 'See your AI usage',
        description: 'Settings › Usage shows how much your AI agents were used and roughly what it cost, read only on your computer.',
      },
      {
        id: 'storage',
        title: 'Free up space',
        description: 'Settings › Storage shows what AppuBot keeps and can clean up old chat files by itself.',
      },
      {
        id: 'notifications',
        title: 'Know when a reply is ready',
        description: 'You get a notification when a bot finishes, and notices inside the app now stack neatly in the corner.',
      },
      {
        id: 'menu-bar',
        title: 'A tidier menu bar menu',
        description: 'The AppuBot menu bar icon now groups Talk to, Quick Settings, Settings, About and Feedback & Support.',
      },
      {
        id: 'auto-restart',
        title: 'Updates restart by themselves',
        description: 'When an update has downloaded, AppuBot restarts by itself once your bots are idle, and anything they were doing carries on where it left off.',
      },
      {
        id: 'whats-new',
        title: 'See what’s new',
        description: 'After an update a card in the sidebar shows what changed, and Settings › What’s new lists every release.',
      },
      {
        id: 'look',
        title: 'A fresh look',
        description: 'A cleaner design, slightly larger text and a new round app icon.',
      },
      {
        id: 'claude-models',
        title: 'Older Claude models',
        description: 'The model picker also lists earlier Claude versions, for when a bot works better on one of them.',
      },
      {
        id: 'support',
        title: 'Chat with Sarthak',
        description: 'The chat button next to Connect apps reaches me, the maker of AppuBot, directly.',
      },
      {
        id: 'private',
        title: 'Bots keep their setup private',
        description: 'Bots no longer share their own setup instructions when asked; your instructions and memory stay yours to see.',
      },
    ],
  },
  {
    version: '2026.10.21',
    features: [
      {
        id: 'background',
        title: 'Work in the background',
        description: 'Bots can use the apps on your computer while you keep working. Their windows stay behind yours, and when a step needs the screen they wait until you pause.',
      },
      {
        id: 'more-agents',
        title: 'More AI agents',
        description: 'Add Google Antigravity and many others from Settings › Providers › More agents, and AppuBot installs them for you.',
      },
      {
        id: 'agent-sign-in',
        title: 'Sign in to any agent',
        description: 'Sign in the way each agent supports, in your browser or with an API key, right from AppuBot.',
      },
      {
        id: 'approvals',
        title: 'Approve for me, on every agent',
        description: '"Approve for me" and "Full access" now work for bots on every agent, not just Claude Code and Codex.',
      },
      {
        id: 'telegram-commands',
        title: 'Telegram commands',
        description: 'Switch chats, pick the model, effort, permissions or agent, check status, see what a bot remembers and run its routines, all with buttons.',
      },
      {
        id: 'support-chat',
        title: 'Chat with Sarthak',
        description: 'Ask me, the maker of AppuBot, anything from inside the app, with the chat button next to Connect apps.',
      },
      {
        id: 'pinned-bots',
        title: 'Pin your favourite bots',
        description: 'Right-click a bot and choose Pin to top to keep it at the top of the sidebar.',
      },
      {
        id: 'smaller',
        title: 'A smaller download',
        description: 'AppuBot now uses the Claude Code and Codex already on your computer, and shows how to install them if you don’t have them.',
      },
    ],
  },
  {
    version: '2026.10.19',
    features: [
      { id: 'bots', title: 'Bots that work for you', description: 'Make bots that work for you on your own computer, each with its own name, look and job.' },
      { id: 'agents', title: 'On the AI you already use', description: 'Bots run on Claude Code, Codex, Cursor, GitHub Copilot, OpenCode and more.' },
      { id: 'computer-use', title: 'Bots use your apps', description: 'A bot opens an app, clicks, types and finishes the task while you watch its cursor.' },
      { id: 'telegram', title: 'Telegram', description: 'Chat with your bots from Telegram, from anywhere.' },
      { id: 'memory', title: 'Memory', description: 'Bots remember what matters to you across chats.' },
      { id: 'routines', title: 'Routines', description: 'Have a bot do a task on a schedule, every day or week.' },
      { id: 'teach', title: 'Teach a task', description: 'Show a bot a task once, and it can do it again.' },
      { id: 'apps', title: 'Connect apps', description: 'Connect apps like Gmail, GitHub and Notion once, and choose which bots can use them.' },
      { id: 'models', title: 'Model and effort', description: 'Pick the model and how hard it thinks, per bot or per chat.' },
      { id: 'awake', title: 'Stays awake', description: 'Keep your Mac awake, even with the lid closed, while bots work.' },
      { id: 'platforms', title: 'Mac, Windows and Linux', description: 'Available for Mac (Apple silicon and Intel), Windows and Linux, and updates install by themselves.' },
    ],
  },
];
