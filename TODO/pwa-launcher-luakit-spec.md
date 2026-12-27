# Spec: LuaKit support for `pwa-launcher`

## Goal
Adapt the existing POSIX `sh` script `pwa-launcher` so it creates site-specific-browser launchers that run in LuaKit, with favicons as icons. Target: Void Linux, musl libc, LuaKit 2.4.0.

## Constraints
- Modify the existing script; keep its options and `#!/bin/sh` (no bashisms).
- `--browser <cmd>` still works for Firefox and Chromium. LuaKit is the default when installed.
- Dependencies: `curl`, `jq`, ImageMagick (`magick` or `convert`), `luakit`, `xdg-utils`. Check for them and report what is missing.
- Never overwrite a config file the script did not generate.
- Check LuaKit APIs against the installed source (`/etc/xdg/luakit`, `/usr/share/luakit/lib`, or the upstream `2.4.0` tag) before using them.

## Launcher
- `APP_ID`: sanitized host name, as now. Add the prefix `pwa-` for window class and profile.
- `Exec=luakit -U -p pwa-APP_ID --name=pwa-APP_ID --class=pwa-APP_ID "URL"`
- `StartupWMClass=pwa-APP_ID`, `Categories=Network;`
- Escape the URL and title correctly for `.desktop` files (including `%` as `%%`).

## LuaKit configuration
- Shared behavior: `~/.config/luakit/pwa-common.lua`.
- Per app: `~/.config/luakit/pwa-APP_ID/userconf.lua`, setting title, icon path and allowed hosts, then loading the shared file.
- Add a repeatable `--allow <host>` option for login (SSO) hosts.

Shared behavior:
1. Hide the status bar, except in `command` and `search` modes (`window.methods.update_sbar_visibility`).
2. Window title is the page title, falling back to the app title (`window.methods.update_win_title`). Set `w.win.icon`.
3. Make `passthrough` the default mode by wrapping `window.methods.set_mode`, and remove its `<Escape>` bind so the site receives Esc.
4. Add Firefox-style binds in `passthrough`: Ctrl-L, Ctrl-F, Ctrl-T, Ctrl-W, Ctrl-Shift-T, Ctrl-R, Ctrl-Shift-R, F5, Alt-Left/Right, Ctrl-Tab, Ctrl-Shift-Tab, zoom in/out/reset, F11, F12 (inspector).
5. Send external links to `xdg-open`:
   - Handle `new-window-decision`, and `navigation-request` when the reason is `link-clicked` or the view has not yet committed a page.
   - Include `mailto:` and `tel:`. Leave `about:`, `data:` and `blob:` alone.
   - Close the empty tab left behind, but never the last tab.
   - Quote the URL safely when spawning.
   - Do not block redirects or script navigation in an existing page (this would risk breaking login and embedded frames).

## Icons
- Order: `--icon`, manifest icons (largest suitable), HTML `apple-touch-icon` or `icon` links (handle minified HTML and either quote style), `/favicon.ico`.
- Resolve relative URLs against the manifest or final page URL, including `//host` and subdirectory paths.
- Use `curl -f`. Check that the download is an image.
- Keep SVG as `.svg`. Convert others to PNG, picking the largest frame of an `.ico`.
- If everything fails, use a generic theme icon rather than an empty file.

## Existing bugs to fix
- Icon and application directories are only created with `--desktop`.
- The script exits with status 1 on success without `--desktop`.
- `~/Desktop` may not exist.

## Security
Titles, URLs and icon paths from websites are untrusted. Sanitize or escape them before writing Lua or `.desktop` files.

## Acceptance tests
- `shellcheck` passes, and the generated Lua passes a syntax check.
- With a local test site: manifest icon, HTML icon, `/favicon.ico` only, and no icon.
- Manual: internal links stay; external links, `target="_blank"` and `window.open()` open in the default browser; login works; two apps run separately.
- Report anything that could not be tested.
