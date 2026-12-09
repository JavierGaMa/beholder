# Screen map

The screen map records how you moved through your app: which screens it showed, which element you tapped to get from one to the next, and which elements you have not tapped yet. It is stored per app and grows capture by capture, so you can map an app a little at a time. It needs no change in the app beyond the screen view analytics it already sends.

Open the **Screen map** view (Cmd/Ctrl+9), start a capture on a device and use the app.

## What it records

- **Screens** come from a *signal*: the analytics request that reports screen views
- **Taps** are read from the device with `adb`. Each tap is resolved to the element under the finger, using the element's `testID` when it has one
- **Transitions** link two screens. When you tapped something right before the new screen appeared, the transition keeps that element as the one that led there

A *session* is one capture, from start to stop. Every session adds to the map of its app: counts sum across sessions, and the view lists each session with the screens and taps it added. Taps on elements with no `testID` fall back to the content description, then to the visible text.

## How screens are detected

By default the signal is Amplitude's `POST api2.amplitude.com/2/httpapi`: every item of `events` whose `event_type` is `screen_viewed` names a screen in `event_properties.title`, at the epoch milliseconds in `time`. Any other analytics endpoint with a JSON body works by changing the [`[screenmap]`](/config/#screen-map) keys.

- A visit is a change of screen name; a transition is each pair of consecutive different screens
- A tap belongs to the screen of the last signal before it
- Restarting the app does not create a transition

The signal rule and `app` used for screenshots are read when Beholder starts: restart it after editing `[screenmap]`.

## Apps dashboard

The view opens on a dashboard: one card per mapped app with screenshot thumbnails, its screens, transitions, elements tapped and sessions, and a **Recording now** mark on the app being captured. Below it, **Recent sessions** lists when each capture ran, its app and device, and what it added. A card opens the map of that app, and the map has a way back.

## The map

The header shows plain counts and a **Recording taps** indicator while a capture is live. The filter dims screens you do not need: **All**, **Not visited** or **New this session**.

Arrows follow the direction of travel and carry the tapped element as a label. Dots flow along transitions seen on a device; dashed arrows are transitions that exist in the source but were not seen.

Selecting a screen opens its detail panel:

- The screenshot, with tapped elements outlined
- **Tapped here**: each element, where it led and how many times
- **Not tapped yet**: clickable elements seen on the screen that nobody tapped
- **Steps to reach** the screen, with **Copy**
- **Open N requests made here**, which filters the Requests view to the calls made while that screen was current

## Screenshots

When a signal arrives while a device capture is running, Beholder takes a screenshot of that device with `adb exec-out screencap -p`. It keeps only the latest one per app and screen, shrunk to 360 px wide, in the `screenmap/screens` folder of its app data. Analytics send screen views in batches, so a screenshot can show the next screen when you move fast; visiting the screen again replaces it.

## Declared screens

Set `project` to your React Native project folder to add the screens that were not visited. Beholder only reads it:

- Screens come from `<X.Screen name=...>` declarations, with string literals and `const` or `enum` members resolved through imports and `tsconfig.json` paths. The navigator is the name of the declaring file
- Transitions come from `navigate(...)`, `push(...)` and `replace(...)` calls that target a declared screen. A call belongs to the screen whose component file contains it, or else to the only screen component in the nearest folder above it. Calls in folders shared by several screens are skipped
- Names that cannot be resolved are skipped

## Export and reset

**Export for agent** writes a `<name>.screenmap.json` file for the selected app, plus a `<name>.screens` folder with one `<hex of the screen name>.png` per screen. Exporting over an existing file merges both and keeps the highest counts, so exporting the same session twice changes nothing.

The file holds screen names, navigator names, element ids, session rows, steps and counts. It never holds request bodies, headers, hosts or query strings. Element ids come from your app's `testID`s, content descriptions or visible text, so review the file before sharing it.

The screenshots show whatever was on screen, real data included: keep that folder out of version control.

**Reset map** deletes the stored map and screenshots of the selected app, after a confirmation.

## Requirements and limits

- Taps need a running capture on a device that `adb` can read. Set `taps = false` in `[screenmap]` to turn the tap recorder off
- Reading the screen with `uiautomator dump` takes about two seconds, so a tap made right after a screen change can be missed or resolved against the previous screen
- Swipes are not recorded, only taps
- Android allows one UI automation client at a time. While another tool keeps its helper on the device (Argent does, after driving the app), `uiautomator dump` is killed and no taps are recorded; the map view shows the error. Map by hand first, then hand the exported map to the agent
- Taps on elements with no `testID` fall back to the content description or the text, which can change with the language or the data
- The map is built for portrait orientation
- Signal bodies larger than the capture limit of 256 KB, or sent compressed, are skipped
- Request attribution was removed: the map no longer lists the calls each screen makes. Version 1 map files are not read, so export again to get a version 2 file

If the recorder cannot reach the device, the capture keeps running and the view shows the raw `adb` error.

## Agents

The agent bridge serves the map of an app, with the steps to reach each screen and the absolute folder of its screenshots:

- `GET /screenmap` returns the live app, or the most recently mapped one when no capture runs
- `GET /screenmap?app=<name>` returns that app. An app with no map returns an empty one
- `GET /screenmap/apps` returns `{ "apps": [...], "sessions": [...] }`: the mapped apps, newest first, and the most recent sessions

Over MCP, `beholder_screenmap` takes an optional `app` and returns the same map, and `beholder_screenmaps` lists the mapped apps and sessions. Taps made by another tool, such as Argent, are recorded like any other.
