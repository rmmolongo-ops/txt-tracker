-- RGPD et traçabilité du back-office.
--
-- 1. Demandes de suppression : un statut (en attente, refusée). Le super admin peut refuser une
--    demande avec un motif, que l'utilisateur voit dans son profil (avec son droit de saisir la
--    CNIL) ; il peut alors faire une nouvelle demande. L'échéance légale (1 mois après la
--    demande) est calculée par l'appli à partir de requested_at.
-- 2. Registre RGPD : trace minimale de chaque demande traitée (email, dates, issue, motif), qui
--    survit à la suppression du compte pour prouver le traitement. Conservée 3 ans.
-- 3. Journal des actions du super admin : clubs, rôles de club, équipes (propriétaire, club,
--    suppression), liens administrateur, suppressions de comptes, décisions RGPD, signalements
--    traités, effacement des erreurs. Les entrées sont écrites par la base elle-même (fonctions
--    et déclencheurs), jamais par l'appli : elles ne peuvent être ni inventées ni modifiées.
--    Conservé 3 ans.

-- ---------------------------------------------------------------------
-- Outils internes (aucun droit d'appel depuis l'appli)
-- ---------------------------------------------------------------------
create or replace function public.nom_personne(p_user_id uuid)
 returns text
 language sql
 stable
 security definer
 set search_path to 'public'
as $function$
  select coalesce(nullif(trim(coalesce(p.prenom, '') || ' ' || coalesce(p.nom, '')), ''), u.email::text, '(compte supprimé)')
  from (select p_user_id as id) x
  left join auth.users u on u.id = x.id
  left join public.profils p on p.user_id = x.id;
$function$;

revoke execute on function public.nom_personne(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Journal des actions du super admin
-- ---------------------------------------------------------------------
create table if not exists public.admin_journal (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  actor_id uuid references auth.users(id) on delete set null,
  actor_email text,
  action text not null,
  cible text not null default '',
  details jsonb not null default '{}'::jsonb
);

create index if not exists admin_journal_created_at_idx on public.admin_journal (created_at desc);
create index if not exists admin_journal_actor_id_idx on public.admin_journal (actor_id);

alter table public.admin_journal enable row level security;

drop policy if exists super_admin_read_journal on public.admin_journal;
create policy super_admin_read_journal on public.admin_journal as PERMISSIVE for SELECT to authenticated
  using (public.is_super_admin());

create or replace function public.journaliser(p_action text, p_cible text, p_details jsonb default '{}'::jsonb)
 returns void
 language sql
 security definer
 set search_path to 'public'
as $function$
  insert into public.admin_journal (actor_id, actor_email, action, cible, details)
  values (auth.uid(), (select email::text from auth.users where id = auth.uid()), p_action, coalesce(p_cible, ''), coalesce(p_details, '{}'::jsonb));
$function$;

revoke execute on function public.journaliser(text, text, jsonb) from public, anon, authenticated;

-- Clubs : création, modification, suppression
create or replace function public.journal_clubs()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if not public.is_super_admin() then return null; end if;
  if tg_op = 'INSERT' then
    perform public.journaliser('club_cree', new.name, jsonb_build_object('responsable', new.responsable));
  elsif tg_op = 'UPDATE' then
    if new.name is distinct from old.name or new.responsable is distinct from old.responsable then
      perform public.journaliser('club_modifie', new.name, jsonb_build_object(
        'avant', jsonb_build_object('nom', old.name, 'responsable', old.responsable),
        'apres', jsonb_build_object('nom', new.name, 'responsable', new.responsable)));
    end if;
  else
    perform public.journaliser('club_supprime', old.name, '{}'::jsonb);
  end if;
  return null;
end;
$function$;

-- Membres de club : ajout, changement de rôle, retrait (pas les retraits en cascade d'un club ou
-- d'un compte supprimé : ceux-là sont déjà journalisés par leur propre entrée)
create or replace function public.journal_club_members()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_club text;
begin
  if not public.is_super_admin() then return null; end if;
  select name into v_club from public.clubs
  where id = case when tg_op = 'DELETE' then old.club_id else new.club_id end;
  if v_club is null then return null; end if;
  if tg_op = 'DELETE' and not exists (select 1 from auth.users where id = old.user_id) then return null; end if;

  if tg_op = 'INSERT' then
    perform public.journaliser('membre_club_ajoute', public.nom_personne(new.user_id) || ' — ' || v_club, jsonb_build_object('role', new.role));
  elsif tg_op = 'UPDATE' then
    if new.role is distinct from old.role then
      perform public.journaliser('role_club_modifie', public.nom_personne(new.user_id) || ' — ' || v_club, jsonb_build_object('avant', old.role, 'apres', new.role));
    end if;
  else
    perform public.journaliser('membre_club_retire', public.nom_personne(old.user_id) || ' — ' || v_club, jsonb_build_object('role', old.role));
  end if;
  return null;
end;
$function$;

-- Équipes : nouveau propriétaire, changement de club, suppression
create or replace function public.journal_teams()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if not public.is_super_admin() then return null; end if;
  if tg_op = 'DELETE' then
    perform public.journaliser('equipe_supprimee', old.name, jsonb_build_object('club', (select name from public.clubs where id = old.club_id)));
    return null;
  end if;
  if new.admin_id is distinct from old.admin_id then
    perform public.journaliser('equipe_reassignee', new.name, jsonb_build_object(
      'avant', case when old.admin_id is null then null else public.nom_personne(old.admin_id) end,
      'apres', case when new.admin_id is null then null else public.nom_personne(new.admin_id) end));
  end if;
  if new.club_id is distinct from old.club_id then
    perform public.journaliser('equipe_deplacee', new.name, jsonb_build_object(
      'avant', (select name from public.clubs where id = old.club_id),
      'apres', (select name from public.clubs where id = new.club_id)));
  end if;
  return null;
end;
$function$;

-- Liens administrateur de club générés
create or replace function public.journal_club_invites()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if not public.is_super_admin() then return null; end if;
  if new.role = 'admin' and new.team_id is null then
    perform public.journaliser('lien_admin_genere', (select name from public.clubs where id = new.club_id), jsonb_build_object('expire_le', new.expires_at));
  end if;
  return null;
end;
$function$;

-- Signalements traités
create or replace function public.journal_message_reports()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if not public.is_super_admin() then return null; end if;
  if old.status = 'ouvert' and new.status = 'traite' then
    perform public.journaliser('signalement_traite', 'Message de ' || coalesce(nullif(new.author_name, ''), 'auteur inconnu'),
      jsonb_build_object('decision', new.resolution, 'equipe', (select name from public.teams where id = new.team_id)));
  end if;
  return null;
end;
$function$;

-- Erreurs effacées : une seule entrée par effacement, même groupé (la purge nocturne, lancée par
-- le planificateur et non par le super admin, n'est pas journalisée)
create or replace function public.journal_client_errors()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  n integer;
begin
  if not public.is_super_admin() then return null; end if;
  select count(*) into n from anciennes;
  if n > 0 then
    perform public.journaliser('erreurs_effacees', n || ' erreur' || case when n > 1 then 's' else '' end, '{}'::jsonb);
  end if;
  return null;
end;
$function$;

revoke execute on function public.journal_clubs() from public, anon, authenticated;
revoke execute on function public.journal_club_members() from public, anon, authenticated;
revoke execute on function public.journal_teams() from public, anon, authenticated;
revoke execute on function public.journal_club_invites() from public, anon, authenticated;
revoke execute on function public.journal_message_reports() from public, anon, authenticated;
revoke execute on function public.journal_client_errors() from public, anon, authenticated;

drop trigger if exists journal_clubs on public.clubs;
create trigger journal_clubs after insert or update or delete on public.clubs
  for each row execute function public.journal_clubs();

drop trigger if exists journal_club_members on public.club_members;
create trigger journal_club_members after insert or update or delete on public.club_members
  for each row execute function public.journal_club_members();

drop trigger if exists journal_teams on public.teams;
create trigger journal_teams after update or delete on public.teams
  for each row execute function public.journal_teams();

drop trigger if exists journal_club_invites on public.club_invites;
create trigger journal_club_invites after insert on public.club_invites
  for each row execute function public.journal_club_invites();

drop trigger if exists journal_message_reports on public.message_reports;
create trigger journal_message_reports after update on public.message_reports
  for each row execute function public.journal_message_reports();

drop trigger if exists journal_client_errors on public.client_errors;
create trigger journal_client_errors after delete on public.client_errors
  referencing old table as anciennes
  for each statement execute function public.journal_client_errors();

-- ---------------------------------------------------------------------
-- 1. Statut des demandes de suppression
-- ---------------------------------------------------------------------
alter table public.account_deletion_requests
  add column if not exists status text not null default 'en_attente',
  add column if not exists decided_at timestamptz,
  add column if not exists decision_reason text;

alter table public.account_deletion_requests drop constraint if exists account_deletion_requests_status_check;
alter table public.account_deletion_requests add constraint account_deletion_requests_status_check
  check (status in ('en_attente', 'refusee'));
alter table public.account_deletion_requests drop constraint if exists account_deletion_requests_decision_check;
alter table public.account_deletion_requests add constraint account_deletion_requests_decision_check
  check (
    (status = 'en_attente' and decided_at is null and decision_reason is null)
    or (status = 'refusee' and decided_at is not null and char_length(btrim(coalesce(decision_reason, ''))) between 10 and 1000)
  );

-- L'utilisateur ne dépose qu'une demande en attente ; il peut supprimer la sienne (annuler une
-- demande en attente, ou effacer un refus pour en déposer une nouvelle). Il ne peut rien modifier.
drop policy if exists create_own_deletion_request on public.account_deletion_requests;
create policy create_own_deletion_request on public.account_deletion_requests as PERMISSIVE for INSERT to authenticated
  with check (user_id = (select auth.uid()) and status = 'en_attente' and decided_at is null and decision_reason is null);

-- ---------------------------------------------------------------------
-- 2. Registre RGPD
-- ---------------------------------------------------------------------
create table if not exists public.rgpd_registre (
  id bigint generated always as identity primary key,
  email text not null,
  demande_le timestamptz not null,
  traite_le timestamptz not null default now(),
  issue text not null check (issue in ('compte_supprime', 'refusee')),
  motif text,
  traite_par text
);

create index if not exists rgpd_registre_traite_le_idx on public.rgpd_registre (traite_le desc);

alter table public.rgpd_registre enable row level security;

drop policy if exists super_admin_read_registre on public.rgpd_registre;
create policy super_admin_read_registre on public.rgpd_registre as PERMISSIVE for SELECT to authenticated
  using (public.is_super_admin());

-- Refus motivé d'une demande en attente
create or replace function public.backoffice_refuse_deletion(p_user_id uuid, p_motif text)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_motif text := btrim(coalesce(p_motif, ''));
  v_req record;
  v_email text;
begin
  if not public.is_super_admin() then
    raise exception 'Accès refusé : réservé au super admin';
  end if;
  if char_length(v_motif) < 10 then
    raise exception 'Indique le motif du refus (10 caractères minimum) : la personne le verra';
  end if;
  if char_length(v_motif) > 1000 then
    raise exception 'Motif trop long (1000 caractères maximum)';
  end if;

  select * into v_req from public.account_deletion_requests where user_id = p_user_id for update;
  if not found or v_req.status <> 'en_attente' then
    raise exception 'Aucune demande de suppression en attente pour ce compte';
  end if;
  select email::text into v_email from auth.users where id = p_user_id;

  update public.account_deletion_requests
    set status = 'refusee', decided_at = now(), decision_reason = v_motif
    where user_id = p_user_id;

  insert into public.rgpd_registre (email, demande_le, issue, motif, traite_par)
  values (v_email, v_req.requested_at, 'refusee', v_motif, (select email::text from auth.users where id = auth.uid()));

  perform public.journaliser('suppression_refusee', v_email, jsonb_build_object('motif', v_motif, 'demande_le', v_req.requested_at));
end;
$function$;

revoke execute on function public.backoffice_refuse_deletion(uuid, text) from public, anon;
grant execute on function public.backoffice_refuse_deletion(uuid, text) to authenticated;

-- Suppression de compte : registre (si une demande était en attente) et journal
create or replace function public.delete_user_as_admin(target_user_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  nb_equipes integer;
  v_clubs text;
  v_email text;
  v_req record;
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

  select email::text into v_email from auth.users where id = target_user_id;
  select * into v_req from public.account_deletion_requests where user_id = target_user_id;

  delete from public.mesures where user_id = target_user_id;
  delete from public.seances where user_id = target_user_id;
  delete from public.profils where user_id = target_user_id;
  delete from public.admins  where user_id = target_user_id;
  delete from auth.users     where id = target_user_id;

  if v_req.user_id is not null and v_req.status = 'en_attente' then
    insert into public.rgpd_registre (email, demande_le, issue, traite_par)
    values (v_email, v_req.requested_at, 'compte_supprime', (select email::text from auth.users where id = auth.uid()));
  end if;
  perform public.journaliser('compte_supprime', coalesce(v_email, target_user_id::text),
    jsonb_build_object('a_la_demande', v_req.user_id is not null and v_req.status = 'en_attente'));
end;
$function$;

revoke execute on function public.delete_user_as_admin(uuid) from public, anon;
grant execute on function public.delete_user_as_admin(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Conservation : 3 ans pour le registre RGPD et le journal
-- ---------------------------------------------------------------------
create or replace function public.purge_registre_et_journal(p_years integer default 3)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  n1 integer;
  n2 integer;
begin
  delete from public.rgpd_registre where traite_le < now() - make_interval(years => greatest(p_years, 1));
  get diagnostics n1 = row_count;
  delete from public.admin_journal where created_at < now() - make_interval(years => greatest(p_years, 1));
  get diagnostics n2 = row_count;
  return n1 + n2;
end;
$function$;

revoke execute on function public.purge_registre_et_journal(integer) from public, anon, authenticated;

-- Tous les jours à 3 h 30 (UTC). Re-planifier avec le même nom remplace la tâche existante.
select cron.schedule('purge-registre-et-journal', '30 3 * * *', $$select public.purge_registre_et_journal(3)$$);
