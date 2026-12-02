-- Création des clubs depuis le back-office (super admin uniquement).
-- Un club = un nom + le nom et prénom de son responsable (pour le suivi de l'ouverture).
-- À la création, un lien « administrateur du club » (usage unique, 24 h) est généré dans la
-- même transaction ; le back-office suit ensuite son état (en attente, utilisé, expiré) et
-- permet d'en générer un nouveau, ce qui invalide le précédent.

alter table public.clubs add column if not exists responsable text;
alter table public.clubs drop constraint if exists clubs_responsable_length;
alter table public.clubs add constraint clubs_responsable_length
  check (responsable is null or char_length(responsable) <= 120);

-- ---------------------------------------------------------------------
-- Création : club + premier lien administrateur, en une seule opération
-- ---------------------------------------------------------------------
create or replace function public.backoffice_create_club(p_name text, p_responsable text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_responsable text := btrim(coalesce(p_responsable, ''));
  v_club_id uuid;
  v_code text;
begin
  if not public.is_super_admin() then
    raise exception 'Accès refusé : réservé au super admin';
  end if;
  if v_name = '' then
    raise exception 'Le nom du club est obligatoire';
  end if;
  if char_length(v_name) > 80 then
    raise exception 'Le nom du club est trop long (80 caractères maximum)';
  end if;
  if v_responsable = '' then
    raise exception 'Indique le nom et le prénom du responsable du club';
  end if;
  if char_length(v_responsable) > 120 then
    raise exception 'Le nom du responsable est trop long (120 caractères maximum)';
  end if;
  if exists (select 1 from public.clubs where lower(name) = lower(v_name)) then
    raise exception 'Un club porte déjà ce nom : %', v_name;
  end if;

  insert into public.clubs (name, responsable) values (v_name, v_responsable) returning id into v_club_id;
  v_code := public.create_club_invite(v_club_id, 'admin', null);

  return jsonb_build_object('club_id', v_club_id, 'code', v_code);
end;
$function$;

revoke execute on function public.backoffice_create_club(text, text) from public, anon;
grant execute on function public.backoffice_create_club(text, text) to authenticated;

-- ---------------------------------------------------------------------
-- Nouveau lien administrateur : les liens administrateur encore valides du club expirent
-- ---------------------------------------------------------------------
create or replace function public.backoffice_renew_club_admin_invite(p_club_id uuid)
 returns text
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if not public.is_super_admin() then
    raise exception 'Accès refusé : réservé au super admin';
  end if;
  if not exists (select 1 from public.clubs where id = p_club_id) then
    raise exception 'Club introuvable';
  end if;

  update public.club_invites set expires_at = now()
  where club_id = p_club_id and role = 'admin' and team_id is null
    and used_at is null and expires_at > now();

  return public.create_club_invite(p_club_id, 'admin', null);
end;
$function$;

revoke execute on function public.backoffice_renew_club_admin_invite(uuid) from public, anon;
grant execute on function public.backoffice_renew_club_admin_invite(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Vue globale : ajoute le responsable, la date de création et le dernier lien administrateur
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
        (select max(m.date) from public.mesures m where m.user_id in (select tm.user_id from public.team_members tm where tm.team_id = t.id))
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
    select jsonb_build_object('id', null, 'name', 'Sans club', 'responsable', null, 'admins', '[]'::jsonb, 'invitation', null,
      'teams', jsonb_agg(e.data order by e.data->>'name'))
    from equipe e where e.club_id is null
    having count(*) > 0
  ) x
  where public.is_super_admin();
$function$;

revoke execute on function public.backoffice_clubs() from public, anon;
grant execute on function public.backoffice_clubs() to authenticated;
