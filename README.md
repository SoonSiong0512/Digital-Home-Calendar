# Home Calendar

A wall calendar for the family. It shows a big clock, the weather, the week or month,
your Google calendars, and a chore list. Anyone can tap a day to add an event or
tick off a chore on a touchscreen.

```
home-calendar/
├── app.py              server: reads calendars, saves events & chores
├── config.json         YOUR SETTINGS – start here
├── requirements.txt
├── static/
│   ├── index.html      page layout
│   ├── style.css       colours, fonts, sizes
│   └── app.js          clock, weather, calendar views, touch actions
├── data/               events & chores added on the screen (created automatically)
└── pi/                 Raspberry Pi setup scripts
```

## 1. Try it on your PC first

```bash
cd home-calendar
python3 -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python app.py
```
Open http://localhost:8080.

## 2. Connect your Google Calendar

1. In Google Calendar on a computer, open **Settings**, pick your calendar on the left.
2. Scroll to **Integrate calendar** and copy **Secret address in iCal format**.
3. Paste it into `config.json` under `calendars` → `url`.
4. Set `member` to whose calendar it is. That decides its colour.

Add one entry per calendar. Outlook and iCloud also give `.ics` links and work the same way.
Keep the secret link private: the server never sends it to the page.

Events added from Google show up within `refresh_minutes` (default 10).
Events added on the screen are saved in `data/events.json` and stay on the screen only.

## 3. Settings in config.json

| Setting | What it does |
|---|---|
| `title` | Browser tab name |
| `weather` | Place name and latitude/longitude for the forecast (Open-Meteo, no key needed) |
| `members` | Names and colours used for events and chores |
| `calendars` | iCal links, each tied to a member |
| `night_mode` | Hours when the screen switches to the dark look |
| `week_starts_on` | `"monday"` or `"sunday"` |
| `time_format_24h` | `true` for 14:30, `false` for 2:30 PM |

Restart after changing it (`sudo systemctl restart home-calendar` on the Pi).

## 4. Install on the Raspberry Pi

Use Raspberry Pi OS (64-bit, with desktop, Bookworm). Copy the folder to the Pi, then:

```bash
cd ~/home-calendar
bash pi/install.sh
sudo reboot
```
This installs the packages, starts the server at boot, and opens the calendar full screen.
Set the Pi's time zone (`sudo raspi-config` → Localisation Options) and turn off
screen blanking (Display Options).

### Turn the screen off at night
`crontab -e` and add:
```
0 23 * * * /home/pi/home-calendar/pi/screen.sh off
30 6 * * * /home/pi/home-calendar/pi/screen.sh on
```

### Add events from your phone
Anyone on the home Wi-Fi can open `http://<pi-ip-address>:8080` on their phone and use the
same page. There is no login, so don't expose port 8080 to the internet. Use Tailscale if you
want access from outside the house.

## 5. Customising

- **Colours and fonts:** the variables at the top of `static/style.css` (`--bg`, `--ink`,
  `--accent`, `--font-display`, …). The night colours are in the block below them.
- **Clock size:** `.clock { font-size: … }` in `style.css`.
- **Layout:** `static/index.html`. The left column is `.side`, the calendar is `.main`.
- **New panel** (e.g. sensor readings, a photo, a quote): add a `<section>` in `.side`, then a
  `loadSomething()` function in `app.js` called from `init()` with a `setInterval`.
- **New data from the server:** add a route in `app.py` like `@app.get("/api/whatever")`.
- **Idle reset:** after 2 minutes without a touch the page returns to this week
  (search `120000` in `app.js`).

## Editing with VS Code (from your PC)

Edit the files on the Pi directly from VS Code on your PC, over SSH.

1. On your PC install **VS Code** and the **Remote - SSH** extension.
2. Press `F1` → **Remote-SSH: Connect to Host…** → type `user@calendar.local`
   (or `user@<pi-ip>`), enter the Pi password. The first connection takes a few minutes.
3. **File → Open Folder** → `~/home-calendar`. Accept the recommended extensions.
4. Bottom-right, pick the Python interpreter in `.venv`.

What happens when you save:

| You edit | What to do |
|---|---|
| `static/*.html / .css / .js` | Nothing. The wall screen reloads itself within 3 seconds |
| `config.json` | Nothing. Read again on the next request, and the screen reloads |
| `app.py` | `Ctrl+Shift+P` → **Run Task** → **Restart calendar server** |
| `requirements.txt` | Run Task → **Install Python packages**, then restart |

Other tasks: **Show server log** (for errors), **Screen on / off**, **Back up events and chores**.

To debug Python with breakpoints, press `F5`. It runs a second copy on port 8081
(`http://calendar.local:8081` in your PC browser), so the wall screen isn't interrupted.

Open a page in your PC browser at `http://calendar.local:8080` and press `F12` to debug
JavaScript and try CSS changes live before saving them.

### Keep a history with Git
```bash
cd ~/home-calendar
git init && git add . && git commit -m "Starting point"
```
Commit after each working change; `git diff` shows what you changed and
`git checkout -- <file>` undoes a broken edit. If you push to GitHub, make the repo
**private**: `config.json` holds your secret calendar link.

## Backing up
Everything added on the screen is in `data/events.json` and `data/chores.json`. Copy those two files.
