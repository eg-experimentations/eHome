# eHome | Mac development handoff

Prepared 8 December 2026, Perth. Application baseline [78a59a8 on main](https://github.com/eg-experimentations/eHome/commit/78a59a8948b1202f830eb6edbfb5efd8b695a5ac). The handoff itself is a later documentation commit. Work from the current checkout on the Mac.

**First milestone:** build the existing app in the iOS Simulator, reproduce the approved mobile experience, then connect one authenticated, read-only household history screen on iOS. The Raspberry Pi hosts the controller. The Mac builds the app. Neither the simulator nor an iPhone needs a Firestore service credential.

## First session on the Mac

From the existing clone, check for local edits before updating. The commands below use macOS shell syntax.

~~~sh
git status -sb
git remote get-url origin
git pull --ff-only
git log -1 --oneline
python3 --version
node --version
xcodebuild -version
xcrun simctl list devices available
~~~

Use Python 3.11+ for the controller suite. The app uses Expo SDK 54, React Native 0.81 and React 19.1. The locked React Native package requires Node 20.19.4 or newer. Install full Xcode and an iOS Simulator runtime, and finish Xcode's first-launch setup. Keep the npm lockfile for the first build.

~~~sh
# From repository root
python3 -B -m unittest -q
cd mobile
npm ci
npm run ios
~~~

The first iOS build generates the native project and resolves CocoaPods. From `mobile/`, use `open ios/*.xcworkspace` to continue in Xcode. Choose an installed simulator and run the app scheme. If `xcrun simctl` shows no usable device, check Xcode Settings for installed runtimes. If the build fails, capture the first native build or Pods error and the Xcode, Node and simulator versions. A passing web export verifies a different target. [Expo local build guide](https://docs.expo.dev/guides/local-app-development/)

For a quick comparison against the approved browser layout, run `npm run web` from `mobile/`. For the static preview used on Windows:

~~~sh
npm run export:web
python3 -m http.server 4173 --bind 127.0.0.1 --directory dist
~~~

Open [localhost preview](http://127.0.0.1:4173/). Port 4173 on the Mac serves the Mac's build. A physical iPhone's loopback address points to the phone.

## What each entry point does today

| Entry point | Data and controls |
|---|---|
| Native app via Xcode, or ordinary web preview | Synthetic Perth data. Overview, energy graphs, room settings, manual heat/cool switch, shared-looking reports and ROI can be reviewed offline. Demo preferences persist on that installation. |
| Local Python bridge | Run `python3 preview.py` from `mobile/` after a web export. With `HA_URL` and `HA_TOKEN` set in that process's environment, `http://127.0.0.1:4174/?controller=1` reads the decision sensor. Use `?history=shared` for archive reads, or combine both query parameters. The bridge binds to loopback. |
| Signed-in Home Assistant sidebar panel | Uses the resident's HA browser session. Energy, Reports and room activity can read the shared archive. Rooms reads mapped climates, can change comfort bands and can start/stop the main aircon with state readback. Other demo features, including Overview household mode, still need live integration. |
| Standalone iOS against a real home | Pending. Shared history and controller status currently check for web, and live Rooms expects an iframe hosted by the HA panel. Native resident sign-in, remote URL handling and secure session storage are outstanding. |

**Confirmed on Windows:** 65 Python tests passed again during handoff. Earlier runs verified browser navigation, chart scrubbing, room edits, simulated command readback, ROI calculations and Firestore emulator uploads, retries, report reads and cache refresh. The Windows browser/emulator harnesses, raw Synergy CSV, weather archives and generated PDF are outside the clone. The Python regression tests, synthetic examples and monthly ROI benchmark are tracked. Physical hardware commissioning, native Xcode builds and TestFlight distribution still need verification on their target systems.

## Source map

| Work area | Start here |
|---|---|
| Expo navigation, preferences, Overview, Rooms and Reports | [App.js](mobile/App.js), [demo fixtures and day totals](mobile/demo.js), [palette](mobile/palette.js) |
| House, energy trends, AC timeline and graphs | [EnergyView.js](mobile/EnergyView.js), [EnergyPage.js](mobile/EnergyPage.js), [Activity.js](mobile/Activity.js), [Visuals.js](mobile/Visuals.js) |
| Manual commands, band edits and authenticated panel transport | [RoomControls.js](mobile/RoomControls.js), [ehome-panel.js](mobile/ehome-panel.js), [controller services and polling](custom_components/perth_adviser/__init__.py) |
| Shared reports, cumulative spend and ROI | [SharedHistory.js](mobile/SharedHistory.js), [RoiReport.js](mobile/RoiReport.js), [monthly study figures](mobile/cost-benchmark.json), [Firestore component](custom_components/ehome_history) |
| Scheduling, constraints, telemetry and actuation | [controller package](custom_components/perth_adviser), [settings.json](settings.json), [mapping.json](mapping.json), [commissioning guide](README.md#set-up-on-home-assistant-container) |
| App identity and build paths | [app.json](mobile/app.json), [app.config.js](mobile/app.config.js), [package.json](mobile/package.json), [mobile README](mobile/README.md) |

## Household behaviour to preserve

- All scheduling and report dates use Australia/Perth. Cheap grid charging is planned within 09:00–15:00. Routine plans finish by 14:55. A credible worsening forecast can use the final five minutes. 15:00 is the firm cutoff. Implausible SOC jumps suppress charging advice. **AlphaESS charging is advisory.** Automatic battery writes would be a separate integration.
- During 15:00–21:00, the controller weighs run versus pause every 15 minutes against occupied-room comfort, grid imports and remaining battery. Grid-assisted aircon is allowed. The seven-hour daily automatic budget spans heating and cooling and is replanned through midnight. The commissioning defaults include 15-minute minimum on/off intervals, a 120-minute manual hold and a 1.5 kWh reserve on 12 kWh usable capacity.
- An excluded room stays excluded. A controller-closed eligible zone can reopen when needed. In summer, cooling in the configured main zone respects the resident's thermostat setting. The default and custom demo modes share saved eligibility; Custom opens the editor. Holiday pauses demo comfort planning. A fixed winter 21:00 stop and an extra morning battery reserve were explored in simulations.
- Treat tariff, battery and thermal numbers in settings.json as commissioning assumptions. Verify the installed equipment, measured power signs and actual household plan before enabling physical automation.

## Pi, Firestore and remote access

The selected architecture uses Home Assistant for commands and resident identity. The Pi uploads household observations to Firestore. Residents read dated reports through an authenticated HA endpoint. Pending uploads survive outages via a SQLite queue. The app can display the last successful archive check and identify stale data.

1. Confirm the actual HA host, installation type, configuration directory and external URL. Map the Advantage Air master and zone climates, eligible/open states, optional occupancy and contact sensors, AlphaESS metrics, hourly weather and PV forecasts. The installed entity IDs and household credentials do not travel with this checkout.
2. Use the root README for component destinations and YAML. For first read-only commissioning, set `automatic_aircon` to `false` in the **installed** settings; the shipped value is `true`. Compare `sensor.perth_household_advice`, temperature, SOC, grid sign and PV against the household devices. Manual panel controls can still issue explicit commands when invoked.
3. The verified Firebase project is `e-home-fecbe`, project number `195844081999`, using the `(default)` Standard Native database. The configured household key in the installation example is `perth`. Give the HA process Google Application Default Credentials with the necessary Firestore access. A developer's Firebase CLI login on Windows or macOS does not configure the Pi. Keep tokens and credential files outside Git, the mobile bundle and HA's web directory.
4. From `mobile/`, build the sidebar version with `EHOME_HA_PANEL=1 npm run export:web -- --output-dir dist-ha`. Install the **contents** of `dist-ha/` and `ehome-panel.js` under `/config/www/ehome/`. Enable the archive and panel using the [shared history setup](README.md#shared-household-history).
5. Check actual records under `households/perth/observations`. The endpoint is `GET /api/ehome/history/YYYY-MM-DD`; ROI additionally uses `?totals=1`. Match one Perth day's imports, exports, coverage and costs across two resident accounts. Direct grid billing uses positive imports, negative exports and interval-time tariffs. Gaps longer than six minutes are excluded.
6. Confirm the household's managed HA remote connection separately from Firestore. Test with an iPhone on cellular. For manual actions the current panel uses `climate.set_hvac_mode` for the mapped master and `perth_adviser.set_room_band` for a room. A command succeeds in the UI after state readback. Preserve pending, denied, offline and unconfirmed outcomes in the native client.

## Approved UI and reporting

Keep the borderless dark layout, the single-house isometric, house-coloured metric palette and bottom navigation. Overview's house opens Energy. Household mode belongs on Overview. The Overview table has Household, Battery and Grid columns with six kWh totals. Energy supports dragging across graph points. Rooms uses shaded selections and places the manual switch below the list. History & plan uses a full-width AC activity dropdown for all rooms or one room. Reports is a directory with individual cost, incident and ROI pages.

ROI compares recorded net energy cost with the study's seasonal daily benchmark. The benchmark comes from the April 2025–March 2026 midday-charging model with overnight grid backup. The 30¢/kWh fixed rate applies to the **previous household**; the controller model uses time-of-use rates. The modelled annual saving is A$1,138.71, including both tariff and setup differences. Cumulative recorded cost includes partial days. Variance in AUD and percent compares the same fully covered days on both sides. Setup cost is entered by the resident and stored on that installation. Daily supply charges are excluded.

## Next implementation milestones

1. **Simulator parity.** Check all five tabs on a small and a large iPhone. Scrub Energy, change a room range, toggle simulated AC, switch the activity dropdown, and compare daily and cumulative ROI on full and partial days. Verify the settings survive an app restart. Check the manual switch, numeric keyboard, accessibility labels and bottom safe area on iOS.
2. **One native read end to end.** Add a connection screen, Home Assistant's resident authorisation flow, callback URL handling, system-secure token storage and refresh/sign-out. Refactor the history reader so native iOS can call the same authenticated endpoint as the panel. Show one actual archived Perth date on cellular before extending to all screens. [Home Assistant authentication](https://developers.home-assistant.io/docs/auth_api/)
3. **Native commands and shared preferences.** Port the existing panel room-command semantics. Then implement household-wide Holiday, eligibility and main-zone preferences on the controller. Today those selections in the demo use AsyncStorage. Verify a second resident sees the confirmed settings, including after restart or a failed command.
4. **Live dashboard and planning.** Replace the remaining fixture-backed Overview, room-temperature curves and proposed AC cycles with observed or planned controller data. Keep their provenance visible. The real shared activity trend depends on mapped zone activity; missing data must remain a gap.
5. **iPhone release.** The display name is `eHome`, Expo slug is `current-household` and current iOS bundle ID is `com.egexperimentations.currenthousehold`. Confirm the permanent ID and Apple team with the owner before registration. Test a signed physical-device build, remote authentication and an approved hardware start/stop, then prepare TestFlight. Signing credentials and App Store Connect access are separate from GitHub and Firebase.

## Prompt for the first Mac Codex chat

> Read MAC_HANDOFF.md in this clone. Start with simulator parity. Check the checkout, run the Python tests, install the locked mobile dependencies and launch eHome in the iOS Simulator. Report the simulator/device and tool versions, what passed, and any reproducible iOS issues. Preserve the approved design and existing household policies. Live commissioning is a separate step once the Home Assistant installation details are available.
