# Winter Training Log

A phone-friendly log and leaderboard for winter break training.
Static site (GitHub Pages) + Supabase database. No build step.

## Files
| File | What it is |
|---|---|
| `config.js` | Your Supabase URL + key. |
| `supabase/setup.sql` | Database setup + people/PINs. Run once in Supabase. |
| `supabase/v2_goals.sql` | Weekly goals, mileage, privacy, scoring. Run after setup.sql. |
| `supabase/v3_teams.sql` | Teams. Run after v2_goals.sql. |
| `supabase/v4_scoring.sql` | Point values, season dates (Dec 14 – Jan 3). Run after v3. |
| `index.html`, `app.js`, `style.css` | The app. |

## Setup

### 1. Supabase (~5 min)
1. Sign up at [supabase.com](https://supabase.com) → **New project** (free plan, any name, nearest region, save the DB password somewhere).
2. Open `supabase/setup.sql`, edit the names + starting PINs at the bottom.
3. In Supabase: **SQL Editor → New query**, paste the whole file, **Run**. It should say "Success".
4. **Project Settings → API** (or **API Keys**): copy the **Project URL** and the **anon** (or **publishable**) key into `config.js`.
   Never use the `service_role` / secret key; that one must stay private.

### 2. GitHub Pages (~5 min)
1. Create a new **public** repo on GitHub (e.g. `winter-log`).
2. Upload `index.html`, `app.js`, `style.css`, `config.js`, `manifest.json`, `icon.svg`, `icon-180.png`.
3. Repo **Settings → Pages** → Source: **Deploy from a branch**, branch `main`, folder `/ (root)` → Save.
4. After about a minute the site is at `https://<your-username>.github.io/winter-log/`.
   Leaderboard direct link: add `#board` to the end.

On iPhone: open in Safari → Share → **Add to Home Screen**.

## How it works
- Each person sets their own **weekly goals** (Mon–Sun), copied from their plan: Core, Run, Form drills, Strides, Lifting, Cross-training, Workouts (days per week) and weekly mileage. Goals can be edited until the week ends. If someone skips setting goals, last week's carry over.
- Goals and logs are **private**. The leaderboard shows only names, this week's score and the total.
- Season start, end (open-ended by default) and time zone live in the `settings` table in Supabase.

## Scoring (done in the database)
- Points per day done, capped at the goal: Days run +3, Cross-training +3, Workout +2, Lifting +2, Core / Form drills / Strides +1.
- Weekly mileage goal reached: +5.
- Each missed day is −1, except Lifting (no penalty). Missing the mileage goal costs nothing.
- A goal of 7 days: each missed day counts right after midnight.
- A goal under 7 (and workouts): the shortfall counts when the week ends.
- Days run + Cross-training goals together can't be more than 7.
- Logging miles for a day also checks off Days run for that day.

## Common changes

**Teams** (scored like an XC meet: everyone on a team is placed by points, a team's score is the sum of its top 5 places, lowest wins; people with no team aren't placed):
```sql
update teams set name = 'Wolves' where id = 'team1';                 -- rename
insert into teams (id, name, sort) values ('team3', 'Team 3', 3);    -- add a team
update people set team_id = 'team3' where id = 'runner5';            -- move someone
```

**End the season:** `update settings set season_end = '2027-01-10';`

**Rename someone / add someone / reset a PIN:** in the Supabase SQL Editor:
```sql
update people set name = 'Jake' where id = 'runner2';

insert into people (id, name, sort) values ('runner6', 'New Person', 6);
insert into pins (person_id, pin_hash) values ('runner6', extensions.crypt('6666', extensions.gen_salt('bf')));

update pins set pin_hash = extensions.crypt('1234', extensions.gen_salt('bf')),
  failed_attempts = 0, locked_until = null where person_id = 'runner2';
```

## Security notes
- Anyone with the link can see names and scores only.
- Logging requires the person's PIN, checked inside the database. 5 wrong PINs locks that person out for 10 minutes.
- PINs are stored hashed. People can change their own PIN by tapping their name in the top right.
