#!/bin/bash
# One-shot setup on a Raspberry Pi. Run from inside the home-calendar folder:  bash pi/install.sh
set -e
cd "$(dirname "$0")/.."
DIR=$(pwd)
sudo apt update
sudo apt install -y python3-venv fonts-noto-color-emoji fonts-noto-cjk unclutter wlr-randr
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
chmod +x pi/*.sh

# Server at boot
sed "s#/home/pi/home-calendar#$DIR#g; s#User=pi#User=$USER#" pi/home-calendar.service | sudo tee /etc/systemd/system/home-calendar.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now home-calendar

# Browser in kiosk mode at login (labwc on Bookworm; wayfire as fallback)
mkdir -p ~/.config/labwc
grep -q kiosk.sh ~/.config/labwc/autostart 2>/dev/null || echo "$DIR/pi/kiosk.sh &" >> ~/.config/labwc/autostart
if [ -f ~/.config/wayfire.ini ] && ! grep -q kiosk.sh ~/.config/wayfire.ini; then
  printf "\n[autostart]\ncalendar = %s/pi/kiosk.sh\n" "$DIR" >> ~/.config/wayfire.ini
fi

echo
echo "Done. Edit config.json, then: sudo systemctl restart home-calendar"
echo "Reboot to start the full-screen display."
