#!/bin/bash
# Turns the monitor off or on.  Usage: screen.sh off | screen.sh on
# Used by cron (see README). Works on Raspberry Pi OS Bookworm (Wayland / labwc or wayfire).
export XDG_RUNTIME_DIR=/run/user/$(id -u)
export WAYLAND_DISPLAY=${WAYLAND_DISPLAY:-wayland-0}
OUT=$(wlr-randr | awk '/^[A-Z]/{print $1; exit}')
if [ "$1" = "off" ]; then wlr-randr --output "$OUT" --off
else wlr-randr --output "$OUT" --on; fi
