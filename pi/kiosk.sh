#!/bin/bash
# Opens the calendar full screen in Chromium. Started by the desktop at login.
# Wait until the server answers
until curl -s -o /dev/null http://localhost:8080; do sleep 2; done
chromium-browser --kiosk --noerrdialogs --disable-infobars --disable-session-crashed-bubble \
  --check-for-update-interval=31536000 --overscroll-history-navigation=0 \
  --disable-pinch http://localhost:8080 2>/dev/null || \
chromium --kiosk --noerrdialogs --disable-infobars --disable-session-crashed-bubble \
  --check-for-update-interval=31536000 --overscroll-history-navigation=0 \
  --disable-pinch http://localhost:8080
