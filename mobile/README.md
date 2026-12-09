# eHome · household app preview

Open http://127.0.0.1:4173 on the Windows machine running the preview. The demo opens on 8 December at 13:40 Perth time and advances one simulated minute every 15 seconds. Use Pause demo clock on Overview to freeze a reading.

The five screens use locally generated fixtures. Household mode, eligible rooms, preferred main zone and acknowledged incidents persist in this browser or app installation. Holiday pauses the simulated comfort plan. Default follows the saved room selection. Custom opens the editor for that same selection. Both respect exclusions. Daily history includes seven selectable demo days. The history charts share a time cursor; observed runs and proposed cooling appear on the room temperature timeline. This prototype has no equipment connections, remote accounts or cloud history.

Energy shows solar, home, battery, grid, state of charge and aggregate EV readings. Drag the trend to inspect a sample. The date picker also shows the six previous demo days.

Reports lists seven days of synthetic household energy costs and incident records. Open a date to see import charges by tariff band, export credit and energy totals. Today accumulates only to the demo clock. Change the preferred main zone under Rooms. The demo plan uses it when eligible, and selecting Holiday pauses the plan.

## Edit or restart locally

From this directory, run `npm ci` after a fresh checkout. Use `npm run web` for Expo development with Fast Refresh. For the static review URL, run `npm run export:web`, then `python -m http.server 4173 --bind 127.0.0.1 --directory dist`. If the review server is already running, rebuild and refresh the browser.

Edit App.js for navigation, screens and controls, Visuals.js for the energy illustration and charts, and demo.js for synthetic readings. The Expo project shares its screen code with iOS. A native build requires macOS and Xcode. The demo does not require Firebase or Home Assistant credentials.


## Planned aircon energy history

Add an **Aircon energy** panel in History with a live kW readout, a stacked source-power chart, and daily, weekly and monthly kWh and AUD totals. Plot grid, battery discharge and direct solar together. Show runtime, peak grid kW, peak-period import kWh, grid share, occupancy and indoor temperature against the comfort band. Compare the selected period with the previous equivalent period and optionally filter for similar outdoor temperatures and the same room schedule.

- Sample a dedicated HVAC circuit meter alongside time-aligned AlphaESS import/export, battery charge/discharge, PV and whole-house load on the Pi. Tag samples with Perth tariff period, HVAC mode, eligible/active zones and the effective tariff version. Record the tariff-boundary and on/off times. Without circuit metering, show rated power times observed runtime as an estimate and expose coverage.
- Source attribution on a shared AC bus is an estimate. Allocate the measured HVAC load proportionally across the sources serving household demand, after accounting for export and battery charging using inverter routing measurements when available. Cap allocations at HVAC load and retain an unknown portion when routing or timestamps cannot be reconciled. Integrate kW over actual interval duration to obtain kWh. Avoid bridging telemetry gaps.
- Price direct grid kWh at the interval import rate. Maintain a separate stored-energy cost ledger for grid and solar charging with losses; solar cost can be shown as foregone export credit. Apply the weighted stored cost to discharged AC kWh. Display estimated battery cost, direct grid spend and avoided grid purchase separately; exclude avoided purchases from the bill total. Label unknown opening inventory and estimated values.
- Buffer intervals on the Pi and upload idempotently through an authenticated outbound connection to the shared household store. Key by household, device and UTC interval start. Expose downsampled power and daily aggregates to signed-in household members; use Perth local dates for day boundaries. Verify source kWh plus unknown equals HVAC kWh and reconcile estimated direct grid cost against total metered imports before displaying comparisons.


For the read-only Home Assistant integration preview, run python preview.py in this directory and open http://127.0.0.1:4174/?controller=1. Supply HA_URL (the trusted installation base URL) and HA_TOKEN via the server environment. Only the Python process uses the token. Overview reads the latest decision from sensor.perth_household_advice on opening and every 30 seconds while visible. The displayed update time comes from Home Assistant. Energy, rooms, history, logs and comfort controls still use the demo. Use the Reports directory to open the daily cost or incident log.

For the shared archive use the Home Assistant panel or the configured preview with ?history=shared. Energy and Reports read household observations. In History & plan, the full-width AC activity dropdown selects all room timelines or one room. See the repository README for Firestore and panel setup. Use a server-only database with direct mobile/web Firestore access denied. The panel authenticates through Home Assistant.

Rooms contains a manual start/stop switch below the room list. Choose Heat or Cool before starting. In the Home Assistant panel the switch controls the mapped main unit with the current zone configuration, and waits for equipment state readback. A manual change triggers the controller's configured tablet override hold. Select a room to edit its minimum and maximum comfort temperatures in Celsius; this updates the controller band and persists through restart. Update both the panel files and the perth_adviser component for live control. The standalone native and localhost previews simulate these actions and keep settings on that installation.

Reports → ROI uses the monthly model from the Perth household flat-rate comparison (April 2025–March 2026, 7.5 kWp midday-charging scenario with overnight grid backup). cost-benchmark.json holds the modelled monthly energy charges in AUD after export credit. The previous household uses 30¢/kWh; the controller scenario uses time-of-use tariffs. A month’s controller budget divided by its calendar days gives a seasonal daily benchmark. Completed Perth days with full grid coverage show actual net cost minus benchmark in dollars and percent. First-year ROI is (modelled annual savings − one-off setup cost) / setup cost. The optional setup cost stays on the app installation.
Cumulative expenditure covers the first archive date through the selected Perth date. Total recorded cost includes all measured intervals. The chart and variance compare actual and modelled expenditure on the same completed, fully covered days, using the benchmark for each calendar month. The demo has seven dates. Home Assistant caches the daily cost summaries in its local SQLite database and refreshes affected dates after Firestore uploads.

For household iOS releases, set `EXPO_PUBLIC_EHOME_LINK_URL` to the Home Assistant Link HTTPS origin in `mobile/.env.local` before archiving. Expo embeds the address in the app. Builds without this setting use the local Pi address.
