# GAIA mobile

The phone app for GAIA, built with Expo and React Native, for iOS and Android.

## What it is

GAIA runs on your PC. The phone is a paired remote for it: it pairs once with a code from the
PC, then talks to the PC's `/api/*` routes and SSE chat stream, the same ones the web Agent UI
uses, over TLS pinned to that PC's certificate. It works on your home network. Away from home
over Tailscale is built but experimental: it is off by default and not yet in the user guide.

The phone aims to do what the desktop app does: chats, documents, memory, scheduled tasks,
connectors and settings. Models, files, memory and keys live on the PC; the phone works with them
through it, and the few differences are listed below. For pairing steps, what stays on the PC and user-facing troubleshooting, see
the [Phone App guide](https://amd-gaia.ai/docs/guides/mobile). This page is for building and
changing the app.

## Where the phone differs from desktop, on purpose

**These differences are deliberate.** Don't change one to match the desktop Agent UI without a decision from the app's owner, and add a row here in the same change whenever the phone deliberately differs.

| Area | On the phone | Why |
| --- | --- | --- |
| Chat | The quick tour is one card on the first new chat, three steps, shown once: closing it, finishing it or sending a message ends it. It waits for a PC that answers, and doesn't show on-device or in the demo. The desktop has four steps, including skills and tools, and a button that reopens it. | A small screen has no room for a guide beside the message box, and what it describes (attaching, Cloud, Private chat) needs the PC. |
| Chat | Answer stats (time, place, first word, steps) are hidden under each reply. Turn them on in Settings › General › Show answer stats, or open one reply's ⋯ menu. | Small screens: the line costs space under every answer. |
| Chat | The session panel opens only when you open it. It never slides open by itself when a chat first makes a file; a file card in the thread is the cue. | A sheet opening mid-chat would cover the answer you're reading. |
| Chat | Tapping a generated image opens a full-screen preview with Close and Share, not an inline show-bigger toggle. | A full-screen view with the share sheet is the phone's natural way to look at and send an image. |
| Chat | Cards offer Copy and Share. There is no Print. | The share sheet covers it, and Print would need a new native dependency. |
| Chat | The features-changed notice after a model switch also shows in Settings › Model, where phone users usually switch; the desktop shows it once at the app level. | Phone users switch models in Settings, and the notice would otherwise wait behind that screen. |
| Chat | Messages waiting for GAIA to start, or for a PC that can't be reached, come back as Not sent after the app is closed, and go out only on Send again. The desktop keeps them waiting and sends them by itself. | A phone app can be closed for hours, so an old message shouldn't go out unasked when it opens again. |
| Chat | A new chat follows the PC's "New chats start in" for Ask and Auto, but starts in Ask when it is Full access. You can switch that chat to Full access in the message box, after the usual confirmation. | A phone chat can run commands on a PC you may not be sitting at, so leaving Ask is a choice you make per chat. |
| Chat | The notifications list never allows a request. Its buttons are Open chat and Deny; the desktop's panel can answer in place. | The chat's card shows the whole request before you answer. |
| Chat | Undo offers the original of a file that also changed while GAIA worked, as the desktop does, except when several changed files are shown with the same path, or the PC doesn't know the file you ticked. A shared path is listed once with the number of files it stands for, and both cases say to undo on the PC for the originals. If the list changes while the question is open, the phone clears the ticks and asks again. | The PC names your home folder and GAIA's own instead of spelling them out, so two files can look the same on the phone. And an undo must only cover files you saw. |
| Chat | Cards under an answer cover documents only (`.md`, `.markdown`, `.mdx`, `.txt`). The desktop also gives pictures and other files a card; on the phone those are in the session panel. | On a small screen, a card for every file would push the answer out of view. |
| Chat | Before a message goes to a cloud model, the phone asks once for each provider and PC. It also asks about a cloud provider that only reads images and scanned pages, even when the chat runs on the PC; that yes covers only that chat until the app restarts, or that one schedule or goal, and is not listed in Settings. Cancel leaves the message in its chat as Not sent; a new chat's first message and spoken words go back in the box. Schedules and goals started from the phone ask too. Files added to the library ask about library files on their own: the sheet says that only images and scanned pages in them, or in the folder, go to the provider, and that the PC reads the rest itself. A yes covers that one add and that one provider: the phone names it with the add, and the PC sends the images to no other. The PC checks files added by their path every 30 seconds and reads a changed one's text again; its images go only to a model on the PC or the image model picked in the PC's Settings, and otherwise wait. A document whose images wait says who they would go to, and Read again asks about that provider first, even one already allowed. For an older PC, which sends a changed file's images again without asking, the sheet still says so. The yes is not saved and is no yes for chats, messages, images, schedules or goals; a provider already allowed for chats is not asked about again. Memory cleanup never asks: the phone starts it only when the model runs on the PC. When the PC can't say where a model runs the phone asks each time; when it can't say where images are read, or not within 5 seconds, the phone asks about the cloud the PC last named, or else for each message with an image, a PDF or a PowerPoint file; it also asks each time files are added while the PC can't say. If the PC can't say which model reads images, GAIA doesn't ask about images when you start a schedule or goal, and it may later open one with a cloud model. When GAIA itself opens an image during a reply started from the phone, a card asks before a cloud model, or one the PC can't place, gets it; Allow covers that reply only. A message added from the phone to a reply that was started on the PC doesn't make it ask yet. The phone sends its earlier yeses for that PC with each message, so those providers aren't asked about again. Settings › Safety and privacy lists what was allowed, with Ask again; schedules already made keep running. The desktop has no such question. | The phone sends to a PC whose model someone else may have picked, so it says where the words go before they leave. |
| Chat | A reply's ⋯ menu has Report this answer, which opens a draft in the phone's own mail app. | The whole report is in the draft, to read and change before sending; the app sends nothing itself. |
| Chat | The composer shows no memory chip; memory is a setting (Settings), and a private chat shows a Private chip. | A chip for the default state ("Remember across chats") told nobody anything; only the unusual state earns a chip. |
| Memory | A due date is typed as a plain date and time (such as `2026-11-20 09:00`), not ISO 8601. Delete asks in place, in a confirm panel, not on a second click. The desktop deletes messages, goals and memories at once, with Undo; the phone asks first. | There is no double-click on a phone, a tap is easy to make by mistake, and nobody types ISO text on a keyboard that small. |
| Files | Opening a file previews it on the phone or shares it. Nothing ever opens on the PC (no "Open" or "Show in folder" on the PC), and the data folder shows as a read-only path. | Opening a window on a PC you aren't sitting at looks like nothing happened. |
| Voice | Dictation, read-aloud and voice mode use the phone's own on-device speech. No voice audio goes to the PC (a video you attach is a file, and goes with its sound), and there is no cloud or PC fallback. If on-device speech is missing, the app says why and how to fix it. | The promise that speech is turned into text on this phone has to stay true. |
| Voice | Settings › Models › Voice lists the phone's languages and voices, with a preview, not the PC's speech models and Kokoro voices. | The phone speaks and listens with its own engine, so the PC's models don't apply. |
| Voice | Dictation sends by itself when you pause, after a visible cue you can cancel. Settings › Models › Voice switches it to pressing Send. Empty text is never sent. | Hands-free is the natural phone flow, and Send stays available for people who want to edit first. |
| Voice | A message you spoke gets its reply read aloud. A typed message never does. A Settings › Models › Voice switch turns it off. | Speaking in means you're likely not looking at the screen. |
| Voice | A spoken yes to an approval counts only if its card was in view, ready to allow, from the first word, and the app was quiet. Read aloud and audio cards stop when voice mode opens; a reply that finishes behind it is read once it closes. With a screen reader running, a yes is given on screen or with push to talk. On Android, an answer spoken while the notification shade is over the card still counts. | The phone's microphone hears its own speaker, and Android doesn't tell the app when the shade covers it. |
| Voice | When GAIA asks a question in voice mode, its choices are tapped there, and **Back to chat** leads to the message box for a typed answer. | A keyboard over voice mode would compete with the microphone. |
| Setup | A phone with no PC paired can try a demo: the app on sample data, in memory only. It saves nothing except the phone's own theme, language and voice settings, and ends when the app quits or a PC is paired. | The desktop has GAIA right there; a phone has nothing to show before pairing. |
| Everywhere | In the demo, a "Demo" pill sits in every header, over sheets, previews and voice mode too. What needs a PC (signing in to a connector, a cloud key, a model download, attaching a file) says so where you tapped, in a neutral tone, and a key field isn't shown at all. A pairing link asks before it ends the demo. Approved actions run in the demo only, and schedules never fire. | Sample content must never be mistaken for a real PC's. |
| Setup | "Starting GAIA…" shows for 2 seconds at most, then the app opens and looks for the PC behind it. A PC that can't be reached is a small amber warning sign in the headers and the drawer; tap it for the likely reason and "Check again". Screens that need the PC say they fill in when it is back, and they do so by themselves. The desktop waits up to a minute. | The desktop starts its own backend, so waiting helps. A phone away from its PC would only look stuck, and a large notice would cover what still works. |
| Setup | While the PC can't be reached, buttons, switches and fields that need it are dimmed and say why when tapped; they come back by themselves. | The desktop runs on the PC, so it never loses it. A control that looks live and does nothing reads as broken. |
| Setup | Opening a pairing code, allowing a new device and turning the home listener on or off are done on the PC only. The phone can list devices but can't approve a new one. | The PC is the trust anchor: a phone can't vouch for another phone. |
| Setup | "Logs and report" is a button under the step rail that opens a sheet. It never opens by itself: when a step fails the button turns red instead. The download line says the download runs on your PC and you can close the app, and the eyes fold away while the keyboard is up. | A sheet opening on its own would cover the failure you're reading, closing the phone app never stops the PC's download, and the keyboard leaves no room for the eyes. |
| Setup | When a download would leave little space on the PC's drive, the highlighted button is Cancel (or Change models in setup), and Download anyway is the plain one. The desktop highlights Download anyway. | A tap is easy to make by mistake, and the PC whose drive fills up may not be in front of you. |
| Settings | The phone's Voice section (under Models) covers dictation, voice mode and sending when you stop talking, as well as read aloud; the PC's section is Read aloud. | The phone's own speech is set up on the phone, and it is more than reading aloud. |
| Everywhere | On a PC whose GAIA still lists two agents to the phone, the phone shows the choice between them (Settings, setup, the chip in a chat, a failed reply) and what Fast and light leaves out. On a PC with one agent it shows none of it, nor on AMD's own releases, which refuse a phone the list. The desktop has no choice left. | The phone updates on its own, so it also works with PCs that haven't updated. |
| Settings | No automation alerts switch under Notifications yet; the phone doesn't deliver automation alerts. | A switch that does nothing would be worse than none, so it waits until the phone delivers them. |
| Settings | Adding a cloud provider needs its key pasted. The desktop lets the field stay blank to use a key Lemonade already has; the phone says to add that one on your PC. | The PC uses Lemonade's key only for itself, so it never follows an address a phone chose. |
| Connectors | When a server's saved settings differ from the catalog, the advice says to back up custom settings on your PC. | The phone cannot open the PC's settings file. |
| Settings | There is no "Phones and tablets" row under Connectors. Pairing has its own screen. | The phone is the device being paired, so its pairing flow lives where a phone user starts it. |
| Settings | Undo history is a disclosure inside Privacy (days and MB limits), not its own row under Safety and privacy. | The phone has no separate undo pane, so its limits live with the privacy settings. |
| Settings | Settings › About shows no Beta badge; the desktop keeps it. Memory's BETA badge shows only in a build with the on-phone engine (TestFlight), not in the store build. | The App Store version is 1.0, and Apple doesn't accept apps presented as betas. |
| Settings | About has no What's new link; the desktop has one. | It opens the PC app's releases, not the phone's. The App Store shows the phone's notes. |
| Settings | Where the desktop's About has Report a problem (a new GitHub issue), the phone has Contact support, a mail draft to support@extropolis.ai, and points to Report this answer. | Someone who got the app from a store may have no GitHub account. |
| Drawer | The "needs you / working / waiting" summary is a row of tappable chips: a tap scrolls to the first chat in that state and highlights it for a moment. The desktop shows a plain count line. | A phone's list is long and a thumb can't scan it, so the summary doubles as a way to jump. |
| Drawer | Documents and Skills scroll away with the chat list; only the top bar and the search field stay fixed. | The sidebar is one narrow column, and pinned rows would leave the chat list too little room. |
| Drawer | At large text sizes a chat's title takes the row's full width, and its status mark and ⋯ button sit under it, on the line with the status words where they fit. The desktop keeps them beside the title. | Beside a large title they would leave room for only a word or two. |
| Drawer | No Pages row: the desktop folds Memory, Usage, Scheduled, Connectors, Documents and Skills into one row (AMD #11375); the phone's drawer scrolls them away with the list instead. | Design ruled (2026-12-23) that scrolling away already gives the list its room on a phone. |
| Notifications | The phone has two tests: one shows a banner on this phone only, to check Focus and permission; the other asks your PC to send a banner through the push relay, the path real alerts take. | The first proves the phone's own banners without the PC; the second proves the whole path from the PC, which the desktop's test can't. |
| Layout | The chat drawer is always one column, on every screen size. There is no drag-to-resize sidebar or session-panel edge. | Pointer-only features, and a narrower layout is the point of a phone. |
| Layout | Content never touches the screen's sides: one 16 pt gutter comes from the shared layout primitives. | Edge-to-edge text and buttons are hard to read and tap on a phone. |
| Run mode | The composer's run-mode chip draws the place hue (Local teal, Gateway sky, Cloud violet) on its icon. | The desktop's chip has no place hue; its provider tabs and Run mode cards do. |
| Start screen | GAIA's eyes hide while the keyboard leaves under 420 pt above it (a 320 pt phone), and fold back when it closes. | The greeting and composer need the room more than the eyes do. |
| Layout | Wording says "your PC" where the desktop says "this PC". | GAIA runs on the PC; "this phone" is only the phone itself. |
| Documents | An answer's documents are not folded into a stack that opens (CV-27, DOC-21); a cited document opens in the phone's file sheet. | Design ruled (2026-12-22) that the phone uses its file sheet instead of the desktop's stack. |
| Documents | The library shows files, not a folder's background indexing job with per-file progress. | The index-job routes stay closed to phones until a security review. |
| Permissions | The card for a step that did not run carries the warning icon. | Its amber edge is not the only mark, as on the phone's other warnings. |
| Permissions | An approval card shows what will run in its own box above the answers, wrapped, with a count of its own lines below its edge (never GAIA's labels or buttons). The box takes the card's free height first and shows at least three whole lines; with no room for them the card is a full-screen page. What a hint says ("Read it first" after an early tap, which way to scroll, that the text is loading) takes the place of that count, or of the countdown where there is no count, so nothing moves. The line for what a long file's excerpt leaves out shows once all of it is above the box's bottom edge, and the count includes those lines until then. A ten-minute countdown starts at 9:59, where the desktop's starts at 10:00, because the wider time would wrap its line for one second and move the buttons. On the full-screen page, "Denied automatically when the time runs out" is beside the time under Deny; on one that scrolls it is on the page after the answers, for a shorter fixed bar. Which of the two is chosen as the page opens, and stays. Above the keyboard, a card with no room for that box offers "Hide the keyboard to answer" in place of the answers, under the file's name on one line where there is room for it. Allow waits until the first lines of what runs, its folder, where a path really leads, any folder a lasting answer covers, everyone and everything an email goes to or carries, the start of its text, an event's title and guests, each argument of a tool GAIA doesn't know, and every person, address, host, path and list of files a tool is given (to its end) and the whole of a change to a skill have been in view, clear of the faded edge, and says which way to scroll. For a command or script of 40 lines or fewer it waits for the last line too, as the desktop does, at any time while the card is open; the hint for that is in the warning color. A finger already down when Allow becomes ready doesn't count: lift it and tap again. On the full-screen page the box is tall enough for all of that but the last line, and warnings come after Show details, right above the answers, and have to have been in view too. A tap on a dim Allow scrolls to the first part not seen yet. On that page, nothing pinned covers a button, and a line says to scroll while anything is below. When the whole request fits on the screen and no screen reader is running, Deny is on the page under the other answers; otherwise it is fixed at the bottom with the countdown. Time under the menu, a sheet, another screen, another app or one of the phone's own panels (share sheet, pickers, camera, browser, alerts) doesn't count, and after another app or a panel all of it has to be seen again. A running screen reader needs no scroll. Long runs of blanks are counted (`[␣ ×40]`), and a listed argument of several lines has a bar before each, where the desktop gives it its own row. | A phone has room for one or the other, and an answer must never show without what it answers. |
| Permissions | A request over 500 lines, or 1,000 rows once wrapped to the phone, offers only Deny. The PC can still allow it. | It is too long to read on a phone. |
| Permissions | After Full access, the note sits at the top of the waiting card (PRM-12). | The permission sheet closes, so the card is all that's on screen. |

## Quick start

You need Node 22.13 or newer (what React Native 0.88 declares; the repo-root `.nvmrc` pins 26
for the web UI), Xcode with an iOS simulator (or the Android SDK with an emulator), and
the Python environment that runs GAIA ([`docs/reference/dev.mdx`](../../../../docs/reference/dev.mdx)).
Ruby with Bundler is needed only for the fastlane lanes under [Native builds](#native-builds).

```bash
cd src/gaia/apps/mobile
npm ci
APP_ENV=development npx expo run:ios      # first time: generates ios/ and builds a dev client
# or: APP_ENV=development npx expo run:android
APP_ENV=development npx expo start --dev-client
```

Every Expo command needs `APP_ENV`; see [Native builds](#native-builds).

**Against a backend you start yourself, without pairing.** Start the Agent UI server
(`python -m gaia.ui.server`, port 4200 by default) and give Metro its address:

```bash
EXPO_PUBLIC_GAIA_URL=http://localhost:4200 APP_ENV=development npx expo start --dev-client
```

A development build with `EXPO_PUBLIC_GAIA_URL` set is already connected over plain HTTP, so it
skips the pairing screens. Native production builds ignore the variable; a web export reads it,
and so does a gallery build (below).

**Paired with a real PC.** Leave `EXPO_PUBLIC_GAIA_URL` unset so the app shows the pairing screens
and uses the pinned transport. On the PC, open Settings › Connectors › Phones and tablets and turn on
**Use the GAIA app on phones and tablets**. A simulator has no usable camera: choose **Pair a phone or
tablet** on the PC, use **Copy pairing link**, paste it into the app's paste field, and choose **Allow** on the
PC. The simulator must reach the PC's home-network address, so run both on the same network.

## How it works

- **Routes vs features.** `src/app` holds thin Expo Router routes. Each screen's logic lives in
  `src/features/<name>`. Routes are declared in `src/features/nav/routes.ts`, not in the layout.
- **API and types.** `src/api` has `GaiaClient` (`client.types.ts`, `http.ts`, `sse.ts`) and the
  endpoint table (`constants.ts`). Shared code is not copied: the app imports it from the web
  Agent UI through the `@webui/*` alias (`../webui/src/*`): types (type-only), the translator and
  locale registry, and the web UI's pure helpers (`@webui/utils/*.core`, `@webui/services/*`, a few
  `@webui/components/*` helpers). API shapes come from the generated `webui/src/types/api.gen.ts`.
- **State.** `src/data` is TanStack Query (queries, mutations, the chat stream). `src/state` is
  zustand (the connection, notifications, locale, per-chat stream state). `src/platform` holds
  per-platform code as file trios: `x.types.ts`, `x.ts`, `x.web.ts`. `src/ui` is the component
  library and design tokens.
- **Pairing and the pinned transport.** `src/features/pairing` is the flow
  (`PairingFlow.tsx`, `pinnedPairingService.ts`; `fakePairingService.ts` serves dev builds
  and the gallery). The native module `modules/gaia-transport` (Swift in `ios/`, Kotlin in
  `android/`) opens every request to a paired PC with its certificate pin and keeps the device
  token in the Keychain, or on Android sealed by a non-exportable Keystore key in storage that is
  never backed up, so JavaScript never holds it. The Kotlin unit tests run with
  `./gradlew :gaia-transport:testDebugUnitTest` from a prebuilt `android/`. A pin that no longer matches shows `PinMismatchScreen`. The PC
  must also **Allow** each new phone before it can reach any chat.
- **The app's language.** The picker in Settings › General writes the phone's per-app language,
  so it and the phone's Settings can never disagree: `AppleLanguages` in the app's own domain on
  iOS, the per-app language on Android 13+ (`modules/gaia-app-language`; Kotlin tests
  `./gradlew :gaia-app-language:testDebugUnitTest`). Below Android 13 the app keeps the pick
  itself (`src/state/locale.ts`). Neither path touches the phone's own language.
- **The demo.** `src/features/demo`: `AppSession.tsx` swaps the client and the query cache and remounts
  the app; `appState.ts` clears or puts back every store; `demoClient.ts` answers from memory and says
  "This needs your PC" for anything it has no sample for. A new zustand store must be listed in
  `appState.ts` (or in the test as the phone's own), and anything saved goes through
  `state/appStorage.ts`, not AsyncStorage: `demoIsolation.test.ts` fails otherwise, and on any new
  file that reaches the network itself.
  The samples are in `sample/`, in all five languages. The pill comes from `HeaderTag` (`src/ui/layout`): shared
  headers and sheets draw it, and a screen with its own header must place `<HeaderTag />` in it, or
  `demoEverywhere.native.test.tsx` fails. That test also taps every control on every page: each must change
  something you can see, and a refusal must say what it needs. `/dev/demo?to=<path>` opens the demo in the gallery.
- **An iPad's window controls.** iPadOS draws its window controls over the top corner of the app, an iPhone-only
  build included. `modules/gaia-window-controls` (iOS 27.1 and up) reports where, and a full-height page's top
  bar starts past them: use `HeaderRow` for its row, or `ClearOfControls` around anything else in that corner.
  iPadOS 26.0 to 27.0 doesn't report them, so there their place comes from the window's corner insets, else from where
  27.2 draws them, which leaves a gap when the app fills the screen without them. Any iPad gets that usual place until
  its window is measured, and an iPhone or a Mac never does. To try that on a newer simulator,
  launch a Debug build with `-GaiaOlderWindowControls corners`, or `fixed` for no corner insets either.
  Sheets don't need it. In the web gallery, `&controls=21,11,41,22` stands in for them.
- **Google sign-in from the phone.** Google's sign-in returns to a loopback address, so a paired
  phone catches it itself: `modules/gaia-oauth-loopback` (Swift `NWListener`, Kotlin
  `ServerSocket`) listens on the phone's `127.0.0.1` for one `GET /callback`, the browser runs in
  `ASWebAuthenticationSession` or a Custom Tab (`expo-web-browser`), and the PC, which keeps the
  PKCE verifier and the account, exchanges the code (`src/features/connectors/browserSignIn.ts`).
  Without a paired PC, Google stays a connect on the PC. Kotlin tests
  `./gradlew :gaia-oauth-loopback:testDebugUnitTest`.
- **Route classes.** The PC's route guards define who may call what. `src/api/routeAccess.gen.ts`
  is generated from them (`python -m gaia.ui.export_route_access` from the repo root) and
  classifies each route as `pc`, `device`, `remote` and so on; do not edit it. `routeAccess.ts`
  exposes `isDeviceRefused` and `useDeviceRefused`, which screens use to hide a PC-only action and
  show the `mobileApp.pcOnly.*` note instead.
- **Running chats.** `state/chatRuns.ts` merges the PC's list of running chats (`GET /api/chat/active`,
  polled by `AppPolls.tsx`) with the turns this phone follows. `ChatAlertFeed.tsx` reads only that,
  so a chat in both raises one alert.
- **Multiple PCs and away routes.** `pairedPcs.ts` and `PairedPcsScreen.tsx` keep several paired PCs.
  `routeKeeper.ts` picks which of a PC's addresses answers first: home addresses on Wi-Fi, then
  Tailscale and relay addresses from `/api/devices/me/routes`. Address rules are in
  `homeNetwork.ts`, with a Swift twin in `HomeNetwork.swift`.
  Whenever the PC in use changes, `useDropPcDataOnChange` drops everything the last one sent; add
  any new per-PC store to it.

## Strings, Arabic and design rules

New copy goes in the web Agent UI's catalogs, under a `mobileApp.` key, in every file of
`../webui/src/i18n/locales/` (`en`, `ar`, `de`, `es-419` and `pt-BR`) in the same change. Never edit
a desktop key for the phone. Copy speaks from the phone: say "your PC", not "this PC". Use `useT`
(`src/i18n/useT.ts`). Arabic shows the English in brackets as the desktop does, so compact controls
(chips, tabs, badges) and text-field placeholders use `t.bare(key)`, and their accessibility label
keeps the full `t(key)`. Layout is right-to-left in Arabic, so use logical properties and keep
server-sent English text in an `ltr` container.

Design conventions:

- Content never touches the screen sides: use `paddingX="gutter"` (`space.gutter`, 16 pt). `Screen`
  pads its own footer.
- Every standalone action is a real `Button` with a border or fill, pressed and disabled states and
  a target of at least 44 pt. Plain text taps are for links inside running text and breadcrumbs.
- No colored side rails on cards, notices or banners; show severity with an icon and a tint or a
  hairline border.
- Indent only what a disclosure reveals; content at the same level aligns to the gutter.
- Nothing pops in or out. `Presence` fades or slides a thing in and out; use it by default. Use `Collapse` when
  content in the middle of a page leaves and what is around it must slide into its place.
- Use the tokens in `src/ui/tokens` (generated from the web UI's CSS by `npm run gen:tokens`), never
  new hex values.
- Check screenshots in dark mode as well as light, in English and Arabic.

## Testing

```bash
npm run typecheck
npm run lint
npm test                                  # jest: ios, android and web projects
npm run check:tokens                      # design tokens match the generated file
APP_ENV=development npm run export:web    # expo export --platform web
```

- **Jest** runs each test under the `ios`, `android` and `web` presets (`jest.config.js`). Tests
  that need native components are named `*.native.test.tsx`. Run jest without `APP_ENV` set, as CI
  does: a test that imports a module reading the app config must mock `expo-constants`.
- **Don't put tests under `src/app/`.** Expo Router bundles everything there. Scene and route
  tests live beside their feature.
- **Dev scenes.** `src/app/dev/*` is a gallery of screens on fake data, reached at `/dev/<name>`
  with a query parameter naming the scene: most pages read `?state=`, a few (`file-preview`,
  `files`, `memory-gallery`) read `?scene=`, and some show every scene on one page; check the
  page. It is available in development builds and in a native build or web export built with
  `EXPO_PUBLIC_DEV_GALLERY=1`. Declare each new dev page in `src/features/nav/routes.ts`;
  `routes.test.ts` fails for one that is missing.
  On a native dev client the `/dev/*` gallery sits behind the pairing gate unless Metro runs with
  `EXPO_PUBLIC_GAIA_URL` set, as in the dev command at the top of this file.
- **A gallery APK** checks the scenes on a device with no Metro and no PC:

  ```bash
  EXPO_PUBLIC_DEV_GALLERY=1 EXPO_PUBLIC_GAIA_URL=http://127.0.0.1:9 dk-android build <worktree> release
  ```

  Only a build whose config is `APP_ENV=development` (the `ai.amd.gaia.mobile.dev` scheme, read
  from the config built into the app) takes `EXPO_PUBLIC_GAIA_URL` and opens `/dev/*` past the
  setup check. A production build ignores both, flag or not. The address only gets the app past
  pairing: it is loopback, inside the development build's cleartext list, nothing listens on port
  9, and a release build's unpinned fetch refuses every request anyway.
- **End to end.** `e2e/` runs Playwright against the web export and a real Agent UI backend with
  a scripted fake LLM (`gaia.testing.dev_backend`), in headless Chromium:
  `GAIA_E2E_PYTHON=<venv>/bin/python GAIA_VISUAL_CHROMIUM=<chromium> npm run test:e2e-web`.
  It does not cover pairing.
- **Pairing changes need the real start path.** Check any pairing change against a backend started
  the normal way (`python -m gaia.ui.server`, with phone access on), not only the test harness. The
  harness once hid a real listener bug.

## Native builds

The app runs as a development build (`expo-dev-client`), not in Expo Go. Every native module it
uses is installed up front, so JS changes reach a built app over Metro; only a change that moves
the native fingerprint needs a new build.

- **`APP_ENV` is required** by every Expo command (`start`, `export`, `prebuild`, `install`,
  `expo-doctor`). `@expo/fingerprint` doesn't fail without it: it silently hashes without the
  config, so set it there too. `development` builds `ai.amd.gaia.mobile.dev` and `production`
  builds `ai.amd.gaia.mobile`; the URL scheme is the same id and stays fixed. Only
  development builds also register the Expo dev client's link, `exp+gaia-mobile`. To build for your own
  Apple team, set `GAIA_IOS_BUNDLE_ID` (production) and `GAIA_IOS_BUNDLE_ID_DEV` (development) to
  your App IDs; they change the iOS bundle id only, and fastlane checks the generated project
  against them.
- **iPad.** Builds support the iPad unless `GAIA_IOS_TABLET=0`, which makes an iPhone-only build
  (unset, empty or `1` keeps the iPad).
- **`ios/` and `android/` are generated** by `npx expo prebuild` from `app.config.ts` and
  `plugins/`, and never committed.
- **Plain HTTP is for development only, and stays local:** iOS allows the local network, Android
  only `10.0.2.2` (the emulator's alias for this computer), `127.0.0.1` and `localhost`. On the
  Android emulator, reach Metro at `10.0.2.2`, or at `localhost` through `adb reverse`; a LAN
  address is refused. A production phone build never sends plain HTTP: it reaches a PC only by
  pairing, over TLS pinned to the PC's certificate, and ignores `EXPO_PUBLIC_GAIA_URL`. On iOS,
  App Transport Security's local-network exception is in development builds only; production
  allows no plain HTTP at all.
- **Away from home**, a paired phone reaches its PC at whichever of the PC's addresses answers
  first over the pinned connection: home addresses first on Wi-Fi, then its Tailscale
  (`100.64.0.0/10`) and relay addresses, which the PC reports at `/api/devices/me/routes`. A pairing
  code may name home addresses only. `EXPO_PUBLIC_GAIA_RELAY_DOMAIN` builds in the relay's domain;
  unset, the app refuses every relay address.
- **Push notifications are off unless `GAIA_PUSH_RELAY_URL` is set** (the https push relay this
  build registers with). Without it the build has no push entitlement, notification extension,
  notification permission or messaging service. With it:
  - iOS gets push, a Notification Service Extension (`<bundle id>.NotificationService`, which
    needs its own provisioning profile) and a Keychain group shared with it.
    `GAIA_APS_ENVIRONMENT` (`development` or `production`) follows `APP_ENV` when unset; `none`
    leaves iOS push out.
  - Android gets push only from a Firebase project: set `GAIA_FCM_SENDER_ID` and
    `GAIA_GOOGLE_SERVICES_FILE` (the path to its `google-services.json`) together.
    `GAIA_ANDROID_APP_ID` (production) and `GAIA_ANDROID_APP_ID_DEV` (development) change the
    Android package.
  - The notification text is generated at prebuild from the webui catalogs (`plugins/push/`). The
    payload's encryption is documented in `src/features/push/pushCrypto.ts`.
- **The offline engine is off unless `GAIA_OFFLINE_ENGINE=1`** (iOS only, experimental): it links
  two on-phone model engines, a TensorFold checkout named by `GAIA_OFFLINE_ENGINE_DIR` and llama.cpp's
  xcframework named by `GAIA_OFFLINE_LLAMA_DIR`, and adds the increased-memory-limit entitlement. Without it the build is unchanged. See
  [`optional-modules/gaia-offline-engine/README.md`](optional-modules/gaia-offline-engine/README.md).
- **Android C++ compiles** run at most `GAIA_BUILD_JOBS` (default 4) at a time in each module.
- **Privacy manifests (iOS):** Apple requires one for SDWebImage and one for Hermes, and neither
  prebuilt framework has it. `package.json` builds `expo-image` and SDWebImage from source
  (`expo.autolinking.ios.buildFromSource`), so SDWebImage's own manifest comes along.
  `plugins/withPrivacyManifests.js` puts `plugins/privacyManifests/hermes/PrivacyInfo.xcprivacy` in
  the Hermes framework before it is signed. The build fails if either is missing from the app, or
  if a new Hermes uses an API its manifest doesn't declare.
- **iOS builds with fastlane:** `bundle exec fastlane ios check` (an unsigned simulator build),
  `ios device` and `ios sideload` (a signed build on your own iPhone). Every account value comes
  from environment variables; see [`fastlane/README.md`](fastlane/README.md).
- **The fingerprint a build must match:**
  `APP_ENV=development npx @expo/fingerprint fingerprint:generate . --platform ios` (or
  `android`). npm scripts and `.gitignore` don't count (`fingerprint.config.js`).

## Troubleshooting

- **"APP_ENV must be "development" or "production"".** Set `APP_ENV` on the command, for example
  `APP_ENV=development npx expo start`. `app.config.ts` refuses to load without it.
- **"Can't reach" and an amber warning sign.** The PC answers phones only on the network its IPv4 default route uses
  (not Docker, WSL or VPN networks), and phone access must be on. Put the phone or simulator on
  that network, then show a new pairing code. Away from home, turn on Tailscale on the phone.
- **A cleartext request is refused.** Plain HTTP works only in a development build, and on Android
  only to `10.0.2.2`, `localhost` and `127.0.0.1`. Use the pairing flow, or
  `EXPO_PUBLIC_GAIA_URL` in development.
- **Pairing screens don't appear in a dev build.** `EXPO_PUBLIC_GAIA_URL` is set; unset it to use
  pairing.
- **The installed dev client ignores a new native module or plugin.** The native fingerprint
  changed. Compare it as above and rebuild with `npx expo run:ios`; Metro can't deliver native
  changes.
- **"This build of the GAIA app can't pair with a PC".** The build predates the native transport
  (`modules/gaia-transport`) on its platform; rebuild the dev client.
