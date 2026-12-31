# Bogey Golf

A golf GPS app for Arrowhead Golf Course in Douglassville, PA: Blue 9 and Red & White 18.
It is a web app that installs to the iPhone Home Screen. The phone only gives GPS to `https` pages, so it has to be hosted before it can be used on the course.

## Try it on the PC

```powershell
python -m http.server 8123 --bind 127.0.0.1 --directory "C:\Golf App\app"
```

Then open http://localhost:8123. Without GPS on the course, it measures from the tee.

## Run the tests

```powershell
node --test tests/logic.test.mjs tests/data.test.mjs
```

## What is where

- `app/` is the whole app. This folder is what gets hosted.
  - `logic.js` distances, "plays like", stats, putt reads. `scene.js` map, 3D, heat maps. `app.js` screens and saving.
  - `sw.js` keeps the app on the phone for use with no signal. **Raise `VERSION` in it after any change**, or phones keep the old copy.
- `tools/` rebuilds the course files in `app/data/`. Order: `fetch_mosaic.py` (summer and winter photos), `find_greens.py`, `fetch_lidar.py`, `lidar_grids.py` (needs `laspy[lazrs]`), `build_data.py`, `paint_course.py` (the clean look). `make_icon.py` draws the icon.
  - Hand measurements for shaded greens and all bunkers are in `greens_fixed.py`.

## Data

- Photo: USDA NAIP 2022, from PASDA. Terrain and trees: USGS 3DEP LiDAR 2024. Both are public domain.
- Pars, yardages and handicaps: published scorecards, matching the club's 6,062 and 2,505 yard totals. Hole order: the club's layout drawings and GolfLink.

## Known limits

- Red & White 4 and 6 tees measure 19 and 15 yards short of the card. In a round, use More > Fix tee position when standing there.
- Tees come from an outside map, not a survey. Slopes show the 2024 ground.
- In the Clean look, fairway edges are estimated from open ground along each hole. Greens and bunkers are traced or measured.
- Shade hides Blue 5's green in every photo, so its outline is the least certain.
