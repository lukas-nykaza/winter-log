-- v4: new point values, run + cross-training cap, real season dates.
-- Run this once in Supabase → SQL Editor, after v3_teams.sql.
--
-- Points per day done (capped at the goal):
--   Days run +3, Cross-training +3, Workout +2, Lifting +2, Core/Drills/Strides +1
-- Weekly mileage goal reached: +5 (no penalty for missing it)
-- Every missed day: −1, except Lifting (no penalty)
-- Days run + Cross-training goals together can't be more than 7.

-- Season: Mon Dec 14 2026 → Sun Jan 3 2027.
update public.settings set season_start = '2026-12-14', season_end = '2027-01-03' where id = 1;

-- Clear test data from before the season.
delete from public.logs;
delete from public.miles;
delete from public.goals;

-- Run + cross-training together at most 7 days a week.
alter table public.goals drop constraint if exists goals_run_xt_max;
alter table public.goals add constraint goals_run_xt_max check (run + xt <= 7);

create or replace function public.week_score(
  p_person text, p_week date, p_today date, out earned int, out missed int)
language plpgsql stable security definer set search_path = public as $$
declare
  g      public.goals;
  wk_end date    := p_week + 6;
  over   boolean := p_today > p_week + 6;
  k      text;
  n      int;
  pts    int;
  pen    int;
  cnt    int;
  gaps   int;
  total_miles numeric;
begin
  earned := 0; missed := 0;
  if p_week > p_today then return; end if;
  g := public.goals_for(p_person, p_week);
  if g.person_id is null then return; end if;

  foreach k in array array['core','run','drills','strides','lifting','xt','workout'] loop
    n := case k when 'core' then g.core when 'run' then g.run when 'drills' then g.drills
                when 'strides' then g.strides when 'lifting' then g.lifting when 'xt' then g.xt
                else g.workouts end;
    continue when coalesce(n, 0) <= 0;
    pts := case k when 'run' then 3 when 'xt' then 3 when 'workout' then 2 when 'lifting' then 2 else 1 end;
    pen := case k when 'lifting' then 0 else 1 end;

    select count(*) into cnt from public.logs l
      where l.person_id = p_person and l.item = k and l.day between p_week and wk_end;
    earned := earned + least(cnt, n) * pts;

    if n >= 7 and k <> 'workout' then
      -- Every-day goals lose a point at midnight for each day missed.
      select count(*) into gaps
        from generate_series(p_week::timestamp, least(wk_end, p_today - 1)::timestamp, interval '1 day') as s(d)
        where not exists (select 1 from public.logs l
                          where l.person_id = p_person and l.item = k and l.day = s.d::date);
      missed := missed + gaps * pen;
    elsif over then
      missed := missed + (n - least(cnt, n)) * pen;
    end if;
  end loop;

  if coalesce(g.mileage, 0) > 0 then
    select coalesce(sum(m.miles), 0) into total_miles from public.miles m
      where m.person_id = p_person and m.day between p_week and wk_end;
    if total_miles >= g.mileage then earned := earned + 5; end if;  -- no penalty for missing it
  end if;
end $$;

revoke all on function public.week_score(text, date, date) from public, anon, authenticated;

-- set_goals: same as before, plus a clear error when run + xt > 7.
create or replace function public.set_goals(
  p_person text, p_pin text, p_week date,
  p_core int, p_run int, p_drills int, p_strides int, p_lifting int, p_xt int,
  p_workouts int, p_mileage numeric)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare
  st text;
  t  date := public.local_today();
begin
  st := public.check_pin_internal(p_person, p_pin);
  if st <> 'ok' then return st; end if;
  if extract(isodow from p_week) <> 1 then return 'bad_week'; end if;
  if p_week < (select season_start from public.settings where id = 1) then return 'bad_week'; end if;
  if p_week + 6 < t then return 'week_over'; end if;
  if p_week > public.monday_of(t) + 7 then return 'too_early'; end if;
  if coalesce(p_run, 0) + coalesce(p_xt, 0) > 7 then return 'run_xt_max'; end if;

  insert into public.goals (person_id, week_start, core, run, drills, strides, lifting, xt, workouts, mileage, updated_at)
  values (p_person, p_week, p_core, p_run, p_drills, p_strides, p_lifting, p_xt, p_workouts, round(p_mileage, 1), now())
  on conflict (person_id, week_start) do update set
    core = excluded.core, run = excluded.run, drills = excluded.drills, strides = excluded.strides,
    lifting = excluded.lifting, xt = excluded.xt, workouts = excluded.workouts,
    mileage = excluded.mileage, updated_at = now();
  return 'ok';
exception when check_violation then
  return 'bad_goals';
end $$;

revoke all on function public.set_goals(text, text, date, int, int, int, int, int, int, int, numeric) from public;
grant execute on function public.set_goals(text, text, date, int, int, int, int, int, int, int, numeric) to anon, authenticated;
