# DeskSaver (proof of concept)

A small web app for booking hot desks and offices across three buildings.

- Sign in with email and password (Microsoft sign-in comes later, see [docs/ROLLOUT.md](docs/ROLLOUT.md)).
- Pick one or more days (today and up to 2 days ahead) and a time: full day, morning, afternoon or custom hours.
- See a clickable map of Building A, B and C. Colours show what is free, booked, yours or unavailable. Hover or click to see who booked it.
- Filter by equipment (dual monitors, docking station, standing desk, window seat, quiet zone, video conferencing, whiteboard).
- Book a desk or office. Double bookings are blocked, and a person can't hold two spaces at the same time.
- **Favourites:** star a desk and it appears in the side panel for quick booking.
- **Check-in:** people check in when they arrive (opens 30 minutes before the start). If nobody checks in within 60 minutes of the start, the space is released for someone else.
- **Who's in** lists everyone booked on a day, with search and check-in status.
- **My bookings** lists your upcoming bookings so you can check in or cancel.
- **Admins** can book further ahead, book for someone else, override (cancel) clashing bookings, cancel anyone's booking, and add users.
- **Admin page:** block a desk or office for a date range (maintenance, visitor, fixed seat), manage users, and see an activity log of every booking, cancellation and override.
- **Reports** (admins): average and peak occupancy, daily and weekday trends, occupancy by building and desk/office, booking lengths, most and least used spaces, most days in the office, no-show rate and repeat no-shows, cancellations. Export the bookings for any date range to CSV (opens in Excel).

The sample data has 100 desks and 30 offices, 120 demo people and six weeks of made-up booking history so the reports have something to show.

## Run it on your computer

1. Install Node.js 18 or newer from <https://nodejs.org> (the LTS version is fine). It's the only thing you need: the app has no other dependencies.
2. Open a terminal (on Windows: PowerShell) in this folder and run:

   ```
   node server.js
   ```

3. Open <http://localhost:3000> in your browser.

Demo accounts (password `Demo123!` for all):

| Email | Role |
| --- | --- |
| admin@example.com | Admin |
| staff@example.com | Staff |
| aoife.murphy@example.com, ciaran.kelly@example.com, … | Staff (see the Users tab as admin) |

To start over with fresh demo data, stop the app (Ctrl+C) and run `node server.js --reset`. **If you ran the first version, do this once** to get the new demo people and booking history.
To use a different port: `$env:PORT=8080; node server.js` in PowerShell, or `PORT=8080 node server.js` on Mac/Linux.

### Let colleagues try it on your office network

While the app runs, others on the same network can open `http://<your-computer-name-or-IP>:3000`.
Windows may ask to allow Node.js through the firewall the first time. This is fine for a short demo, but see the roll-out guide before real use.

## How it's built

| File | What it does |
| --- | --- |
| `server.js` | The web server and all booking rules (at the top, in `RULES`). |
| `spaces.js` | The buildings, desks and offices, and their positions on the map. |
| `public/` | The web page (`index.html`, `app.js`, `styles.css`). |
| `data/db.json` | Created on first run. Holds users and bookings. |

### Changing the rules

Edit `RULES` at the top of `server.js`: opening hours, what morning/afternoon mean, how many days ahead people can book, the custom-time step, and the check-in rules (turn check-in off with `required: false`).

Equipment names are in `FEATURES` at the top of `spaces.js`.

### Using real floor plans

The maps are generated placeholders. To use real ones:

1. Put each floor plan image in `public/floorplans/` (for example `building-a.png`).
2. Create `layout.json` in this folder. Easiest way: run the app once, open <http://localhost:3000/api/spaces> while signed in, save that as `layout.json`, then edit it.
3. Set each building's `"floorPlan"` to the image path (for example `"/floorplans/building-a.png"`), and adjust each desk's `x`, `y`, `w`, `h` to sit on top of the plan. Coordinates are in a 1000 × 620 box unless you change the building's `width` and `height`.
4. Restart the app.

## Limits of this proof of concept

- Bookings are stored in a single JSON file, which is fine for a demo but not for 1,400 people. The roll-out guide covers moving to a proper database.
- Sign-in uses its own passwords and sessions are lost when the app restarts (people just sign in again).
- No email or Teams notifications yet.
- Everyone can see who booked each space (as you asked). If that needs to be limited later, it's a small change.

See [docs/ROLLOUT.md](docs/ROLLOUT.md) for how to make it available to the whole company.
