-- Heure de début (facultative) des événements du calendrier : entraînements et matchs.
-- Heure « murale » du club (type time, sans fuseau) : 18:30 reste 18:30 pour tout le monde.
alter table public.team_daily_sessions add column if not exists start_time time;
