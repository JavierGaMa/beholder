# Configuration

Beholder uses a single `config.toml` — Ghostty-style. Edit it in any editor, save, and the app applies changes **live**. No restarts.

```
~/Library/Application Support/dev.beholder.app/config.toml
```

Open it from **Settings → config.toml → Reveal**.

## Reference

```toml
# Beholder UI configuration
# Edit and save - changes apply live.

theme = "paper"            # paper | contrast | obsidian | carbon | eclipse
accent = "lime"             # lime | cyan | amber | violet
ui-font-size = 13           # px, general UI text
mono-font-size = 12         # px, requests and payloads
row-height = 34             # px, request list rows
mono-font-family = ""       # e.g. "JetBrains Mono"

[colors]                    # optional overrides, empty = theme value
# bg = "#000000"
# surface = "#0d0d0d"
# surface-2 = "#1d1d1b"
# line = "#3b3b37"
# text = "#ffffff"
# muted = "#a3a29b"
# accent = "#c6fd00"
# ok = "#89d185"
# warn = "#ffcc00"
# danger = "#f44747"
```

## Local routes

```toml
[routes]
files = []                  # absolute paths of route files
```

The **Routes** view can edit this list for you with **Connect services**, **Choose file…** and **Remove**. See [Local routes](/guide/routes) for the connect flow and the route file format.

## Screen map

```toml
[screenmap]
app = ""                    # name of the saved map, empty = focused app
# project = "/path/to/app"  # React Native project read for declared screens
hosts = []                  # hosts whose calls are mapped, empty = every host
signal_host = "api2.amplitude.com"
signal_path = "/2/httpapi"
events = "events"           # dotted path to the array of events
type_field = "event_type"
type_value = "screen_viewed"
name_field = "event_properties.title"
time_field = "time"         # epoch milliseconds
```

The section is optional. See [Screen map](/guide/screen-map).

## Themes

| Theme | Feel |
| --- | --- |
| **paper** (default) | Light warm paper — dark text, darkened accents for readable contrast |
| contrast | Pure black, white text, warm gray borders, neon lime accent. Inspired by [Nicer High Contrast](https://github.com/rafmsou/nicer-high-contrast). |
| obsidian | Near-black neutral |
| carbon | Warm dark |
| eclipse | Deep blue-black |

## Fonts

`mono-font-family` applies everywhere monospace is used — request rows, headers, payloads. Any font installed on your Mac works by name, for example `"JetBrains Mono"`, `"Fira Code"`, or `"SF Mono"`.

## Color overrides

Values under `[colors]` beat the active theme for that token. Remove a key (or leave it unset) to fall back to the theme.

## Other settings

Some behavioral settings live in Settings and persist locally:

- **Body capture limit** (MB) — bodies larger than this are truncated in the inspector; traffic is never blocked
- **Slow request threshold** (ms) — drives row highlighting, the `slow` filter, and timing bars
