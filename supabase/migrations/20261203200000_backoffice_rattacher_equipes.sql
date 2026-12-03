-- Back-office : rattacher une équipe sans club à un club, ou déplacer une équipe d'un club à un autre.
--
-- Les admins et dirigeants du nouveau club gèrent alors l'équipe ; ceux de l'ancien club n'y ont
-- plus accès. Le staff et les joueurs de l'équipe gardent leur accès (par l'équipe) et ne deviennent
-- pas membres du club. Les liens staff encore valides pour cette équipe suivent l'équipe : sans cela,
-- ils seraient refusés (« Invitation incohérente ») car rattachés à l'ancien club.

create or replace function public.backoffice_move_team(p_team_id uuid, p_club_id uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_current uuid;
begin
  if not public.is_super_admin() then
    raise exception 'Accès refusé : réservé au super admin';
  end if;

  select club_id into v_current from public.teams where id = p_team_id for update;
  if not found then
    raise exception 'Équipe introuvable';
  end if;
  if p_club_id is null or not exists (select 1 from public.clubs where id = p_club_id) then
    raise exception 'Club introuvable';
  end if;
  if v_current = p_club_id then
    raise exception 'L''équipe fait déjà partie de ce club';
  end if;

  update public.teams set club_id = p_club_id where id = p_team_id;

  update public.club_invites set club_id = p_club_id
  where team_id = p_team_id and used_at is null and expires_at > now();
end;
$function$;

revoke execute on function public.backoffice_move_team(uuid, uuid) from public, anon;
grant execute on function public.backoffice_move_team(uuid, uuid) to authenticated;
