# Local Herdr App Setup Notes

Personal preferences for editing this Herdr App configuration. Never edit files under
`~/.config/herdr-app/` directly — all personal files are tracked in `~/.dotfiles/home/.config/herdr-app/`
and deployed via GNU Stow (`make install`).

## Layout and Workflow

- Keep `cockpit-usage` (`layouts/cockpit-usage.json`) as the sole personal layout; do not add extra
  personal layouts.
- Validate UI changes locally in an isolated window via `HERDR_APP_HOME=/tmp/<preview>` before
  merging. Copy edited mods as real directories into the preview home (macOS FSEvents does not
  hot-reload edits behind directory symlinks) and verify with `herdr-app check`, `herdr-app status`,
  and `herdr-app shot`.

## Visual and UX Preferences

- Keep the window quiet and minimal: no sounds (`settings.json`), no visible toast popups
  (`silent-toast`), and no redundant headers, machine switchers, or footers for actions already
  bound to shortcuts (e.g., Settings via `Cmd+,`).
- Prefer calm, glanceable indicators over raw numbers on screen; surface exact figures on hover
  (`.tooltip(...)`) and reserve visual emphasis for attention states.
- Unify sidebar metric blocks visually while keeping mods decoupled: shared `px(10)` outer padding,
  inset `px(6) py(4) rounded(6)` hover card (no full-bleed hover on the outer container), and `5px`
  dots and pill bars. Keep quota bars on remaining-headroom polarity (full = quota left) and system
  gauges (`system-pulse`: CPU, MEM, SSD) on usage polarity (empty = idle/free, filling =
  load/utilization).
- Reuse the sober palette through `theme()`: neutral theme greys (`t.foreground`, `t.muted`,
  `t.dim`, `t.working`, `t.done`, `t.idle`) for all normal, active, ready, and healthy states (never
  blue fallbacks like `#3b82f6`, green, or amber), and reserve the single vivid attention red
  (`t.blocked`, contrast-verified for WCAG AA ≥ 4.5:1 across solid surfaces) strictly for
  needs-attention ("waiting on you"), alert, and error states (distinguishing alerts from errors by
  icon or text rather than a second vivid hue).
- Support both the expanded sidebar and the 44px folded rail, and derive all colors from `theme()`
  so Stark and Catppuccin themes stay consistent.

## Runtime and macOS

- Optimize for the local Apple Silicon Mac: prefer lightweight native probes (`sysctl`,
  `memory_pressure`, `df -P -k "$HOME"` on APFS Data — never `/` alone) over heavy polling or
  external binaries.
- Pause timers when `window()?.visible === false` and guard side effects with `checking()`.
- Preserve native macOS Option accent input (`option_as_alt: "off"` in `settings.json`).
