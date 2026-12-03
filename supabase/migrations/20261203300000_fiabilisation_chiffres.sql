-- Back-office : des chiffres justes.
--
-- 1. « Actif » compte aussi le travail du staff : un coach qui ne fait que gérer le calendrier,
--    ses joueurs sans compte ou ses séances types n'était jamais compté. Une personne est active
--    un jour donné si elle a ce jour-là : saisi une mesure ou une séance, envoyé un message,
--    créé un événement, ajouté un joueur sans compte, validé une séance, créé ou modifié une
--    séance type. La fonction activite_comptes() en fait la liste, partagée par les statistiques
--    et la fiche des comptes.
-- 2. Dernière activité d'une équipe : compte aussi les mesures de ses joueurs sans compte (près
--    de 40 % des mesures), les séances rattachées à l'équipe et les messages de son chat.
-- 3. Deux clubs ne peuvent plus porter le même nom aux majuscules près, quel que soit le chemin.

-- ---------------------------------------------------------------------
-- 1. Activité par personne et par jour
-- ---------------------------------------------------------------------
-- Réservée aux fonctions du back-office (aucun droit d'appel direct depuis l'appli).
create or replace function public.activite_comptes()
 returns table (user_id uuid, jour date)
 language sql
 stable
 security definer
 set search_path to 'public'
as $function$
  select user_id, date from public.mesures where user_id is not null
  union select user_id, date from public.seances where user_id is not null
  union select validated_by, date from public.seances where validated_by is not null
  union select user_id, created_at::date from public.team_messages where user_id is not null
  union select created_by, created_at::date from public.team_daily_sessions where created_by is not null
  union select created_by, created_at::date from public.managed_players where created_by is not null
  union select created_by, coalesce(updated_at, created_at)::date from public.seance_templates where created_by is not null;
$function$;

revoke execute on function public.activite_comptes() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Statistiques : actifs sur 30 jours et par semaine selon la nouvelle définition
-- ---------------------------------------------------------------------
create or replace function public.backoffice_stats(p_weeks integer default 12)
 returns jsonb
 language sql
 stable
 security definer
 set search_path to 'public'
as $function$
  with semaines as (
    select gs::date as debut
    from generate_series(
      date_trunc('week', current_date) - ((least(greatest(coalesce(p_weeks, 12), 4), 52) - 1) || ' weeks')::interval,
      date_trunc('week', current_date),
      interval '1 week'
    ) gs
  ),
  activite as (
    select user_id, jour from public.activite_comptes()
    where jour > current_date - 7 * 53
  )
  select jsonb_build_object(
    'totaux', jsonb_build_object(
      'comptes', (select count(*) from auth.users),
      'non_confirmes', (select count(*) from auth.users where email_confirmed_at is null),
      'actifs_30j', (select count(distinct user_id) from activite where jour > current_date - 30),
      'clubs', (select count(*) from public.clubs),
      'equipes', (select count(*) from public.teams),
      'sans_compte', (select count(*) from public.managed_players),
      'mesures', (select count(*) from public.mesures),
      'evenements', (select count(*) from public.team_daily_sessions),
      'erreurs_7j', (select count(*) from public.client_errors where created_at > now() - interval '7 days')
    ),
    'semaines', (
      select jsonb_agg(jsonb_build_object(
        'debut', s.debut,
        'inscriptions', (select count(*) from auth.users u where u.created_at >= s.debut and u.created_at < s.debut + 7),
        'actifs', (select count(distinct a.user_id) from activite a where a.jour >= s.debut and a.jour < s.debut + 7),
        'mesures', (select count(*) from public.mesures where date >= s.debut and date < s.debut + 7),
        'seances', (select count(*) from public.seances where date >= s.debut and date < s.debut + 7),
        'evenements', (select count(*) from public.team_daily_sessions where date >= s.debut and date < s.debut + 7),
        'messages', (select count(*) from public.team_messages where created_at >= s.debut and created_at < s.debut + 7)
      ) order by s.debut)
      from semaines s
    )
  )
  where public.is_super_admin();
$function$;

revoke execute on function public.backoffice_stats(integer) from public, anon;
grant execute on function public.backoffice_stats(integer) to authenticated;

-- ---------------------------------------------------------------------
-- Comptes : dernière activité selon la même définition (signature inchangée)
-- ---------------------------------------------------------------------
create or replace function public.backoffice_users()
 returns table (
   user_id uuid, email text, created_at timestamptz, email_confirmed_at timestamptz, last_sign_in_at timestamptz,
   provider text, prenom text, nom text, photo_url text, is_super_admin boolean,
   equipes jsonb, clubs jsonb, equipes_proprietaire jsonb, nb_mesures bigint, derniere_activite date
 )
 language sql
 stable
 security definer
 set search_path to 'public'
as $function$
  with derniere as (
    select a.user_id, max(a.jour) as jour from public.activite_comptes() a group by a.user_id
  )
  select
    u.id, u.email::text, u.created_at, u.email_confirmed_at, u.last_sign_in_at,
    coalesce(u.raw_app_meta_data->>'provider', 'email'),
    p.prenom, p.nom, p.photo_url,
    exists (select 1 from public.admins a where a.user_id = u.id),
    coalesce((
      select jsonb_agg(jsonb_build_object('team_id', t.id, 'team', t.name, 'club_id', t.club_id, 'club', c.name, 'role', tm.role) order by c.name, t.name)
      from public.team_members tm join public.teams t on t.id = tm.team_id left join public.clubs c on c.id = t.club_id
      where tm.user_id = u.id
    ), '[]'::jsonb),
    coalesce((
      select jsonb_agg(jsonb_build_object('club_id', c.id, 'club', c.name, 'role', cm.role) order by c.name)
      from public.club_members cm join public.clubs c on c.id = cm.club_id
      where cm.user_id = u.id
    ), '[]'::jsonb),
    coalesce((
      select jsonb_agg(jsonb_build_object('team_id', t.id, 'team', t.name, 'club_id', t.club_id, 'club', c.name) order by c.name, t.name)
      from public.teams t left join public.clubs c on c.id = t.club_id
      where t.admin_id = u.id
    ), '[]'::jsonb),
    (select count(*) from public.mesures m where m.user_id = u.id),
    d.jour
  from auth.users u
  left join public.profils p on p.user_id = u.id
  left join derniere d on d.user_id = u.id
  where public.is_super_admin()
  order by u.created_at desc;
$function$;

revoke execute on function public.backoffice_users() from public, anon;
grant execute on function public.backoffice_users() to authenticated;

-- ---------------------------------------------------------------------
-- 2. Clubs : dernière activité d'équipe complète
-- ---------------------------------------------------------------------
create or replace function public.backoffice_clubs()
 returns jsonb
 language sql
 stable
 security definer
 set search_path to 'public'
as $function$
  with personne as (
    select u.id, coalesce(nullif(trim(coalesce(p.prenom, '') || ' ' || coalesce(p.nom, '')), ''), u.email::text) as nom
    from auth.users u left join public.profils p on p.user_id = u.id
  ),
  equipe as (
    select t.id, t.club_id, jsonb_build_object(
      'id', t.id, 'name', t.name, 'color', t.color,
      'joueurs', (select count(*) from public.team_members tm where tm.team_id = t.id and tm.role in ('joueur', 'capitaine', 'invite')),
      'sans_compte', (select count(*) from public.managed_players mp where mp.team_id = t.id),
      'staff', coalesce((
        select jsonb_agg(jsonb_build_object('nom', pe.nom, 'role', tm.role) order by tm.role, pe.nom)
        from public.team_members tm join personne pe on pe.id = tm.user_id
        where tm.team_id = t.id and tm.role in ('coach', 'dirigeant')
      ), '[]'::jsonb),
      'mesures_30j', (
        select count(*) from public.mesures m
        where m.date > current_date - 30
          and (m.user_id in (select tm.user_id from public.team_members tm where tm.team_id = t.id)
               or m.managed_player_id in (select mp.id from public.managed_players mp where mp.team_id = t.id))
      ),
      'evenements_30j', (select count(*) from public.team_daily_sessions d where d.team_id = t.id and d.date > current_date - 30 and d.date <= current_date),
      'derniere_activite', greatest(
        (select max(d.date) from public.team_daily_sessions d where d.team_id = t.id and d.date <= current_date),
        (select max(m.date) from public.mesures m
          where m.date <= current_date
            and (m.user_id in (select tm.user_id from public.team_members tm where tm.team_id = t.id)
                 or m.managed_player_id in (select mp.id from public.managed_players mp where mp.team_id = t.id))),
        (select max(s.date) from public.seances s where s.team_id = t.id and s.date <= current_date),
        (select max(msg.created_at)::date from public.team_messages msg where msg.team_id = t.id)
      )
    ) as data
    from public.teams t
  )
  select coalesce(jsonb_agg(club order by club->>'name'), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'id', c.id, 'name', c.name, 'responsable', c.responsable, 'created_at', c.created_at,
      'admins', coalesce((
        select jsonb_agg(pe.nom order by pe.nom)
        from public.club_members cm join personne pe on pe.id = cm.user_id
        where cm.club_id = c.id and cm.role = 'admin'
      ), '[]'::jsonb),
      'membres', coalesce((
        select jsonb_agg(jsonb_build_object('user_id', cm.user_id, 'nom', pe.nom, 'role', cm.role)
                         order by case cm.role when 'admin' then 0 when 'dirigeant' then 1 else 2 end, pe.nom)
        from public.club_members cm join personne pe on pe.id = cm.user_id
        where cm.club_id = c.id
      ), '[]'::jsonb),
      'invitation', (
        select jsonb_build_object(
          'code', case when ci.used_at is null and ci.expires_at > now() then ci.code end,
          'created_at', ci.created_at, 'expires_at', ci.expires_at, 'used_at', ci.used_at,
          'used_by', (select pe.nom from personne pe where pe.id = ci.used_by)
        )
        from public.club_invites ci
        where ci.club_id = c.id and ci.role = 'admin' and ci.team_id is null
        order by ci.created_at desc
        limit 1
      ),
      'teams', coalesce((select jsonb_agg(e.data order by e.data->>'name') from equipe e where e.club_id = c.id), '[]'::jsonb)
    ) as club
    from public.clubs c
    union all
    select jsonb_build_object('id', null, 'name', 'Sans club', 'responsable', null, 'admins', '[]'::jsonb, 'membres', '[]'::jsonb, 'invitation', null,
      'teams', jsonb_agg(e.data order by e.data->>'name'))
    from equipe e where e.club_id is null
    having count(*) > 0
  ) x
  where public.is_super_admin();
$function$;

revoke execute on function public.backoffice_clubs() from public, anon;
grant execute on function public.backoffice_clubs() to authenticated;

-- ---------------------------------------------------------------------
-- 3. Nom de club unique, sans tenir compte des majuscules
-- ---------------------------------------------------------------------
create unique index if not exists clubs_name_lower_key on public.clubs (lower(name));
