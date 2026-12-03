-- Back-office : réassignation des équipes et gestion des administrateurs de club.
--
-- 1. Un club garde toujours au moins un administrateur : un déclencheur refuse de retirer ou
--    rétrograder le dernier, quel que soit le chemin (back-office, appli, suppression de compte,
--    SQL). Seule la suppression du club lui-même efface son dernier administrateur.
-- 2. Le super admin peut changer le rôle d'un membre du club (promouvoir en administrateur,
--    rétrograder, retirer du club) sans passer par un lien d'invitation.
-- 3. Le super admin peut changer le propriétaire d'une équipe (teams.admin_id), seul blocage
--    restant à la suppression d'un compte : le nouveau propriétaire doit déjà gérer l'équipe.
-- 4. Les fonctions de lecture du back-office exposent ce qu'il faut pour ces actions.

-- ---------------------------------------------------------------------
-- 1. Jamais de club sans administrateur
-- ---------------------------------------------------------------------
-- Déclencheur AFTER : il voit l'état final de l'instruction, même si elle touche plusieurs lignes.
-- Quand le club vient d'être supprimé (cascade), il n'existe plus : on laisse faire.
create or replace function public.keep_one_club_admin()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_club_name text;
begin
  if old.role <> 'admin' then
    return null;
  end if;
  if tg_op = 'UPDATE' and new.role = 'admin' and new.club_id = old.club_id then
    return null;
  end if;

  select name into v_club_name from public.clubs where id = old.club_id;
  if v_club_name is null then
    return null;
  end if;

  if not exists (select 1 from public.club_members where club_id = old.club_id and role = 'admin') then
    raise exception 'Le club % doit garder au moins un administrateur : nommes-en un autre d''abord', v_club_name;
  end if;
  return null;
end;
$function$;

revoke execute on function public.keep_one_club_admin() from public, anon, authenticated;

drop trigger if exists keep_one_club_admin on public.club_members;
create trigger keep_one_club_admin
  after update or delete on public.club_members
  for each row execute function public.keep_one_club_admin();

-- ---------------------------------------------------------------------
-- 2. Rôle d'un membre du club (p_role null = retirer du club)
-- ---------------------------------------------------------------------
create or replace function public.backoffice_set_club_member_role(p_club_id uuid, p_user_id uuid, p_role text)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if not public.is_super_admin() then
    raise exception 'Accès refusé : réservé au super admin';
  end if;
  if p_role is not null and p_role not in ('admin', 'dirigeant', 'coach') then
    raise exception 'Rôle inconnu : %', p_role;
  end if;
  if not exists (select 1 from public.club_members where club_id = p_club_id and user_id = p_user_id) then
    raise exception 'Cette personne n''est pas membre du club';
  end if;

  if p_role is null then
    delete from public.club_members where club_id = p_club_id and user_id = p_user_id;
  else
    update public.club_members set role = p_role where club_id = p_club_id and user_id = p_user_id;
  end if;
end;
$function$;

revoke execute on function public.backoffice_set_club_member_role(uuid, uuid, text) from public, anon;
grant execute on function public.backoffice_set_club_member_role(uuid, uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Nouveau propriétaire d'une équipe
-- ---------------------------------------------------------------------
-- Candidats : administrateurs et dirigeants du club de l'équipe, coachs et dirigeants de l'équipe.
create or replace function public.backoffice_reassign_team(p_team_id uuid, p_user_id uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_club_id uuid;
begin
  if not public.is_super_admin() then
    raise exception 'Accès refusé : réservé au super admin';
  end if;

  select club_id into v_club_id from public.teams where id = p_team_id;
  if not found then
    raise exception 'Équipe introuvable';
  end if;

  if not (
    exists (select 1 from public.team_members
            where team_id = p_team_id and user_id = p_user_id and role in ('coach', 'dirigeant'))
    or (v_club_id is not null and exists (
            select 1 from public.club_members
            where club_id = v_club_id and user_id = p_user_id and role in ('admin', 'dirigeant')))
  ) then
    raise exception 'Le nouveau propriétaire doit être administrateur ou dirigeant du club, ou coach ou dirigeant de l''équipe';
  end if;

  update public.teams set admin_id = p_user_id where id = p_team_id;
end;
$function$;

revoke execute on function public.backoffice_reassign_team(uuid, uuid) from public, anon;
grant execute on function public.backoffice_reassign_team(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Suppression de compte : messages clairs pour les deux blocages
-- ---------------------------------------------------------------------
create or replace function public.delete_user_as_admin(target_user_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  nb_equipes integer;
  v_clubs text;
begin
  if not exists (select 1 from public.admins where user_id = auth.uid()) then
    raise exception 'Accès refusé : réservé aux administrateurs';
  end if;
  if target_user_id = auth.uid() then
    raise exception 'Tu ne peux pas supprimer ton propre compte';
  end if;

  select count(*) into nb_equipes from public.teams where admin_id = target_user_id;
  if nb_equipes > 0 then
    raise exception 'Cet utilisateur est propriétaire de % équipe(s) : réassigne-les avant de supprimer son compte', nb_equipes;
  end if;

  select string_agg(c.name, ', ' order by c.name) into v_clubs
  from public.club_members cm join public.clubs c on c.id = cm.club_id
  where cm.user_id = target_user_id and cm.role = 'admin'
    and not exists (select 1 from public.club_members o
                    where o.club_id = cm.club_id and o.role = 'admin' and o.user_id <> target_user_id);
  if v_clubs is not null then
    raise exception 'Cet utilisateur est le seul administrateur de : % — nomme un autre administrateur avant de supprimer son compte', v_clubs;
  end if;

  delete from public.mesures where user_id = target_user_id;
  delete from public.seances where user_id = target_user_id;
  delete from public.profils where user_id = target_user_id;
  delete from public.admins  where user_id = target_user_id;
  delete from auth.users     where id = target_user_id;
end;
$function$;

revoke execute on function public.delete_user_as_admin(uuid) from public, anon;
grant execute on function public.delete_user_as_admin(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 4a. Comptes : identifiants des clubs et équipes, équipes dont la personne est propriétaire
-- ---------------------------------------------------------------------
-- Le type de retour change (nouvelle colonne) : il faut supprimer la fonction avant de la recréer.
drop function if exists public.backoffice_users();

create function public.backoffice_users()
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
    greatest(
      (select max(m.date) from public.mesures m where m.user_id = u.id),
      (select max(s.date) from public.seances s where s.user_id = u.id),
      (select max(tmsg.created_at)::date from public.team_messages tmsg where tmsg.user_id = u.id)
    )
  from auth.users u
  left join public.profils p on p.user_id = u.id
  where public.is_super_admin()
  order by u.created_at desc;
$function$;

revoke execute on function public.backoffice_users() from public, anon;
grant execute on function public.backoffice_users() to authenticated;

-- ---------------------------------------------------------------------
-- 4b. Clubs : membres du club avec leur rôle (pour promouvoir, rétrograder, retirer)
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
