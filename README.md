# Next Set

**Try it: [next-set-app.onrender.com](https://next-set-app.onrender.com)** with your own Hevy account ([privacy](https://next-set-app.onrender.com/privacy)). It runs on a free server, so the first load can take about a minute.

Suggests your next weights and reps in [Hevy](https://www.hevyapp.com), shows the sets each suggestion comes from and what they cannot tell, and changes a routine only when you approve.

Independent project, not made or endorsed by Hevy. Not medical advice.

## Run it on your own account

Needs Node 23.6 or newer and a Hevy API key. No packages to install.

```bash
cp .env.example .env   # then paste your key after HEVY_API_KEY=
npm start              # http://localhost:4180
```

`npm test` runs everything against made-up data.

## Let other people sign in

Create an app at [developers.hevy.com/apps](https://developers.hevy.com/apps) with the scopes `read-workout`, `modify-routine` and `read-exercise` and the redirect URI `http://localhost:4180/callback/hevy`. Put its ID and secret in `.env` as `HEVY_CLIENT_ID` and `HEVY_CLIENT_SECRET`, restart, and open `http://localhost:4180`.

Each person sees only their own account. **Disconnect** deletes their sign-in. Set `HEVY_OWNER` to your Hevy username so your wearable readings are shown to you only.

## The rules

Based on each exercise's last session and the rep range in your routine.

| Situation | Suggestion |
|---|---|
| Every set at the top of the range | One weight step up, restart at the bottom of the range |
| Inside the range | Same weight, one more rep |
| Below the range once / twice running | Repeat / one step down |
| Far above the range (4+ reps) | A bigger jump, capped at about 20%, marked low confidence |
| RPE 9.5 or higher, one set only, "I feel rough", or 22+ days ago | No increase |
| 61+ days ago | About 10% lighter |

A "step" is the next weight you have actually logged for that exercise, or 2.5 kg (5 lb) if there is none. Switch between kg and lb at the top of a routine.

Each suggestion says how good its evidence is: **strong** (3+ sessions in 90 days, the last within 14 days, RPE logged), **some** (2+ sessions, the last within 21 days) or **thin**, with the reason. Thin suggestions start unticked unless they ask for no more than your routine already does.

When you approve a change, the exercise's note gets a line such as `Aim: 6 reps`, because Hevy shows a set's rep range instead of its rep target. The rest of the note is kept.

## Is the routine out of date?

Each routine page counts the weights that are more than 15% away from what you last lifted, and marks them in the list. **Update my routine** opens a separate page for changing the routine itself, with a tick for each change and an undo.

## Track record

The update page, and each exercise's details, replay the rules over your past sessions, using only what was logged up to that day, and count how often every set reached the suggested reps when you used the suggested weight.

What it cannot say: you chose those weights yourself, probably on days you felt ready, so the figure can flatter the advice, and it does not show that the advice caused the result. Below 5 past cases no rate is given.

## Today's session

Each routine page sizes today's session three ways. You switch between them instantly and save one as a separate **Next Set today** routine, which you start from your phone or watch. It starts from what you last lifted rather than the weights in the routine, and thin evidence never raises a weight. Your original routine is not changed, and the same "today" routine is overwritten each time.

| Day | What changes |
|---|---|
| Full | Nothing is removed |
| Lighter | One working set fewer per exercise, no increases |
| Minimum | The two exercises that work the most muscles, no supersets, no increases, stop around RPE 7 |

You can pick the day yourself. A wearable only sets the starting choice:

| Source | Full / lighter / minimum | Set up |
|---|---|---|
| Whoop | Recovery 67+ / 34-66 / below 34 | Fill in `WHOOP_*` in `.env`, then `npm run connect -- whoop` |
| Oura | Readiness 70+ / 60-69 / below 60 (our thresholds) | Fill in `OURA_*` in `.env`, then `npm run connect -- oura` |
| Apple Watch | 0 / 1 / 2+ of HRV, resting heart rate and sleep clearly worse than your last 28 days (our rule) | Set `APPLE_HEALTH_DIR` to a folder of files |

### Easing back in

After 22 or more days without lifting, a fourth choice appears and is where the page starts: the next 3 workouts are lighter and step back up to normal. **Been ill or away?** starts the same thing by hand after a shorter break. Pick 2, 3 or 4 workouts, or **Train as usual** to stop.

| Workout (of 3) | Weight | Working sets |
|---|---|---|
| 1 | 80% of what you used before the break | 50%, rounded up |
| 2 | 87% | 67% |
| 3 | 93% | 83% |

- After more than 60 days it starts at 70%. The percentages are our rule of thumb, not worked out from your log.
- Drop sets are left out. Exercises with no weight, assisted exercises and ones you have never logged only get fewer sets.
- It counts workouts, not days, and runs do not count. The break and the workouts since come from your Hevy log, so nothing is stored on the server. A choice you make is kept in a cookie.
- Easing-in workouts are recognised by their title (`... · easing in 1 of 3`) and never read as getting weaker: afterwards the suggestions go by your last normal workout. Renaming the workout in Hevy makes it count as a normal one.

The idea comes from a [GymMane feature request](https://github.com/InlitX/GymMane/issues/636). No GymMane code is used.

### Wearable readings

Only today's or yesterday's reading counts. Wearable readings stay in memory for up to 10 minutes and are not written to disk; sign-in tokens are kept in a local file.

### Apple Watch files

Apple has no web API for Health data, so Next Set reads files from a folder:

- **History:** in the iPhone Health app, tap your picture, then **Export All Health Data**. Unzip it and put `export.xml` in the folder.
- **Each day:** a file named like `2027-01-10.json` containing `{"hrv_ms": 48, "resting_hr": 55, "sleep_hours": 7.2}`. An iOS Shortcut saving to iCloud Drive can write it. No ready-made Shortcut is included yet.

### Before you share this with anyone else

- **Whoop:** its API terms require written approval before any announcement that mentions WHOOP.
- **Oura:** its [API agreement](https://cloud.ouraring.com/legal/api-agreement) requires written consent before announcements that mention Oura, deletion of a user's data within 72 hours of a request, and breach notice within 24 hours. Unapproved apps are limited to 10 users.

## Data

There is no database. Each person's Hevy sign-in is encrypted and kept in a cookie in their own browser; the server holds it in memory while they use it. After an update, the page itself carries the earlier version of the routine, so **Undo** works until that page is closed. `data/` holds wearable sign-in tokens only and is not committed to git.

## Not built yet

Wearable sign-in from the web page, running after each workout (webhook).

## Putting it online

`render.yaml` runs it on [Render](https://render.com)'s free plan. In Render choose New, then Blueprint, pick this repository, and fill in `HEVY_CLIENT_ID`, `HEVY_CLIENT_SECRET` and `CONTACT` (how people can reach you, shown on the privacy page). Then add `https://<your address>/callback/hevy` to the app's redirect URIs at developers.hevy.com.

- The free plan sleeps after 15 minutes without visitors. The next visit takes about a minute, and people stay signed in.
- The server refuses to start in public unless Hevy sign-in, `CONTACT` and `HOSTING` are set, so it can never run open with your own API key.
- Rotating the Hevy client secret signs everyone out.
