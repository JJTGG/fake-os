# Fake OS Desktop

A small, installable desktop environment built with vanilla HTML, CSS, and JavaScript — no frameworks or libraries.

**Current implementation:** an installable web desktop. A native operating system is a future direction, not what this repository currently implements.

[Live project](https://jjtgg.github.io/fake-os/) · [Source](https://github.com/JJTGG/fake-os)

![Fake OS Desktop public interface](docs/portfolio/fake-os-public-2026-12-29.jpg)

*Actual public deployment, captured 29 December 2026. The screenshot is not a mockup.*



## What it does

Fake OS is a browser-based desktop, not a kernel-level operating system. It can be installed as a web app and its app shell works offline after the first visit.

- Desktop icons, searchable Start menu, taskbar, live clock, and draggable windows
- Window focus, minimize, restore, and close controls
- Offline app shell through a service worker

## Apps

- **Notes** — text editor with autosave via `localStorage`
- **Calculator** — basic arithmetic with real operator precedence (no `eval()`)
- **Files** — local workspace with folders, editable text files, import, download, and delete
- **Settings** — toggles for dark mode, 24-hour clock, and window dragging, all persisted via `localStorage`

Files and folders are stored in IndexedDB in the current browser profile. They do not sync to other devices and can be removed if the browser's site data is cleared. Imported files stay inside the browser until downloaded again.

## Architecture

```mermaid
flowchart LR
 A[Desktop shell] --> B[Window manager and apps]
 B --> C[Local storage settings and notes]
 B --> D[IndexedDB file workspace]
 E[Service worker] --> A
```

The [GitHub Pages build and deployment](https://github.com/JJTGG/fake-os/actions/runs/49115199695) succeeded on the audited main revision. The public desktop opened, the calculator window launched, and the interface reported offline readiness. Actual offline behavior was not retested during this documentation update.

## Built as a self-challenge

This project started out of boredom — a "build a tiny OS UI" challenge with no upfront planning. The UI was built incrementally, one decision at a time.

It grew from a one-evening boredom project into an installable, offline-capable browser desktop with persistent local files.

## Tech

Vanilla HTML, CSS, and JavaScript. No build tools or dependencies.

## Running locally

From the repository directory, run:

```sh
python3 -m http.server 8000
```

Then open http://localhost:8000. A local web server is required for service workers and install support; opening `index.html` directly does not enable those features. On supported browsers, use the browser's install option to add the desktop to your device.

## Experimental kernel

The separate desktop hobby-kernel experiment lives in [`kernel-os/`](kernel-os/README.md). It boots in QEMU and is independent of this browser desktop.

## License

[MIT](LICENSE).
