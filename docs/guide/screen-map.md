# Screen map

The screen map shows which screens your app visited during a capture, how it moved between them, and which endpoints each screen called. It needs no change in the app beyond the screen view analytics it already sends.

Open the **Screen map** view (Cmd/Ctrl+9), start a capture and use the app. Visited screens are solid, screens known only from source code are dashed, and selecting a screen lists its calls. Dashed arrows are transitions that exist in the source but were not seen. A pair of screens visited both ways is one arrow with two heads.

## How screens are detected

A *signal* request reports screen views. By default it is Amplitude's `POST api2.amplitude.com/2/httpapi`: every item of `events` whose `event_type` is `screen_viewed` names a screen in `event_properties.title`, at the epoch milliseconds in `time`. Any other analytics endpoint with a JSON body works by changing the [`[screenmap]`](/config/#screen-map) keys.

- A request belongs to the screen of the last signal whose time is not after the request start. Requests before the first signal are left out
- A visit is a change of screen name; a transition is each pair of consecutive different screens
- Paths drop the query string. A segment becomes `{id}` when it is all digits, a UUID, or has at least three digits making up half of it or more

## Screenshots

When a signal arrives while a device capture is running, Beholder takes a screenshot of that device with `adb exec-out screencap -p` and shows it in the screen's node. It keeps only the latest one per app and screen, shrunk to 360 px wide, in the `screenmap/screens` folder of its app data. Analytics send screen views in batches, so a screenshot can show the next screen when you move fast; visiting the screen again replaces it.

The signal rule and `app` used for screenshots are read when Beholder starts: restart it after editing `[screenmap]`.

## Declared screens

Set `project` to your React Native project folder to add the screens that were not visited. Beholder only reads it:

- Screens come from `<X.Screen name=...>` declarations, with string literals and `const` or `enum` members resolved through imports and `tsconfig.json` paths. The navigator is the name of the declaring file
- Transitions come from `navigate(...)`, `push(...)` and `replace(...)` calls that target a declared screen. A call belongs to the screen whose component file contains it, or else to the only screen component in the nearest folder above it. Calls in folders shared by several screens are skipped
- Names that cannot be resolved are skipped

## Saving

**Save map** writes a `<name>.screenmap.json` file. Saving over an existing map merges both: screens, calls, statuses and transitions are combined and counts keep the highest value, so saving the same session twice changes nothing.

The file holds screen names, navigator names, methods, normalized paths, status codes and counts. It never holds bodies, headers, hosts or query strings. Path segments that identify someone without matching the `{id}` rule, such as a user name, stay in the path, so review the file before sharing it.

Screenshots are never inside the file. Saving also writes them next to it, in a `<name>.screens` folder with one `<hex of the screen name>.png` per screen. They show whatever was on screen, real data included: keep that folder out of version control.

## Limits

- The map covers the last `ring_requests` requests (`[agent]` section, 5000 by default), counted since Beholder started. Clearing the request list does not clear it
- Signal bodies larger than the capture limit of 256 KB, or sent compressed, are skipped
- Screen view times come from the device clock and request times from this computer, so a large clock difference moves calls to the wrong screen

## Agents

The agent bridge serves the same map at `GET /screenmap` and the MCP tool `beholder_screenmap` returns it.
