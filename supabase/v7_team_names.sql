-- v7: team names North / South / West, with each team keeping its map color.
alter table public.teams add column if not exists color text;
update public.teams set name = 'West',  color = 'red'   where id = 'team1';
update public.teams set name = 'North', color = 'blue'  where id = 'team2';
update public.teams set name = 'South', color = 'green' where id = 'team3';
