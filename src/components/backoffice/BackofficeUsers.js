import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { C, ROLE_CONFIG } from '../../lib/constants'
import { Section, Chip, Badge, formatDate, searchInputStyle, Loading, ErrorBox } from './ui'
import Turnstile from '../Turnstile'
import { deletionDeadline, daysLeft, isPending } from '../../lib/rgpd'

const FILTERS = [
  { id: 'tous', label: 'Tous', test: () => true },
  { id: 'suppression', label: 'Suppression demandée', test: u => isPending(u.deletionRequest) },
  { id: 'non_confirmes', label: 'Email non confirmé', test: u => !u.email_confirmed_at },
  { id: 'sans_equipe', label: 'Sans équipe', test: u => u.equipes.length === 0 },
  { id: 'multi_clubs', label: 'Plusieurs clubs', test: u => new Set(u.equipes.map(e => e.club)).size > 1 },
  { id: 'staff', label: 'Staff', test: u => u.equipes.some(e => ['coach', 'dirigeant'].includes(e.role)) || u.clubs.length > 0 },
]

const CLUB_ROLES = { admin: 'Administrateur', dirigeant: 'Dirigeant', coach: 'Coach' }

const displayName = u => `${u.prenom || ''} ${u.nom || ''}`.trim() || '(sans nom)'

// Qui peut reprendre une équipe : administrateurs et dirigeants de son club, coachs et dirigeants
// de l'équipe (la base applique la même règle).
export const ownerCandidates = (users, team, currentOwnerId) => users.filter(u =>
  u.user_id !== currentOwnerId && (
    (u.equipes || []).some(e => e.team_id === team.team_id && ['coach', 'dirigeant'].includes(e.role)) ||
    (team.club_id && (u.clubs || []).some(c => c.club_id === team.club_id && ['admin', 'dirigeant'].includes(c.role)))
  ))

// Clubs dont la personne est le seul administrateur.
export const soleAdminClubs = (users, user) => (user.clubs || [])
  .filter(c => c.role === 'admin')
  .filter(c => !users.some(o => o.user_id !== user.user_id && (o.clubs || []).some(x => x.club_id === c.club_id && x.role === 'admin')))

// Échéance d'une demande en attente : rouge en retard ou le jour même, orange à 7 jours ou moins.
export function DeadlineBadge({ request, now = new Date() }) {
  const deadline = deletionDeadline(request.requested_at)
  const left = daysLeft(deadline, now)
  const color = left <= 0 ? C.red : left <= 7 ? C.gold : C.muted
  const text = left < 0 ? `En retard de ${-left} j` : left === 0 ? "Échéance aujourd'hui" : `Réponse avant le ${formatDate(deadline)} (J-${left})`
  return <Badge color={color}>{text}</Badge>
}

function RefuseDeletion({ user, onRefuse, onCancel }) {
  const [motif, setMotif] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const ok = motif.trim().length >= 10
  const submit = async () => {
    setBusy(true); setError(null)
    const message = await onRefuse(user, motif.trim())
    setBusy(false)
    if (message) setError(message)
  }
  return (
    <div role="group" aria-label="Refuser la demande de suppression" style={{ marginTop: 12, background: C.surface, border: '1px solid ' + C.border, borderRadius: 10, padding: 12, display: 'grid', gap: 8 }}>
      <label style={{ fontSize: 13, lineHeight: 1.5 }}>
        Motif du refus — <strong>la personne le verra dans son profil</strong>, avec la mention de son droit de saisir la CNIL.
        <textarea value={motif} onChange={e => setMotif(e.target.value)} maxLength={1000} rows={3}
          placeholder="Ex : tes données de facturation doivent être conservées 10 ans (obligation comptable)…"
          style={{ display: 'block', width: '100%', marginTop: 6, background: C.card, border: '1px solid ' + C.border, borderRadius: 8, padding: '8px 10px', color: C.text, fontSize: 13, fontFamily: 'inherit', boxSizing: 'border-box', resize: 'vertical' }} />
      </label>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button onClick={onCancel} style={{ padding: '7px 12px', borderRadius: 8, border: '1px solid ' + C.border, background: 'transparent', color: C.muted, fontSize: 13, cursor: 'pointer' }}>Annuler</button>
        <button onClick={submit} disabled={!ok || busy}
          style={{ padding: '7px 12px', borderRadius: 8, border: 'none', background: C.accent, color: '#fff', fontWeight: 600, fontSize: 13, cursor: 'pointer' }}>{busy ? 'Enregistrement…' : 'Confirmer le refus'}</button>
        {!ok && <span style={{ fontSize: 12, color: C.muted }}>10 caractères minimum</span>}
      </div>
      {error && <ErrorBox message={error} />}
    </div>
  )
}

function ReassignTeam({ team, candidates, onReassign }) {
  const [target, setTarget] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const submit = async () => {
    setBusy(true); setError(null)
    const message = await onReassign(team.team_id, target)
    setBusy(false)
    if (message) setError(message)
  }
  const id = 'proprio-' + team.team_id
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
        <label htmlFor={id} style={{ minWidth: 160 }}>{team.team} <span style={{ color: C.muted }}>({team.club || 'sans club'})</span></label>
        {candidates.length === 0 ? (
          <span style={{ fontSize: 12, color: C.gold }}>Aucun repreneur possible : invite d'abord un coach dans l'équipe ou un administrateur dans le club.</span>
        ) : (
          <>
            <select id={id} value={target} onChange={e => setTarget(e.target.value)}
              style={{ background: C.surface, border: '1px solid ' + C.border, borderRadius: 8, padding: '6px 8px', color: C.text, fontSize: 13 }}>
              <option value="">Choisir le nouveau propriétaire…</option>
              {candidates.map(c => <option key={c.user_id} value={c.user_id}>{displayName(c)} · {c.email}</option>)}
            </select>
            <button onClick={submit} disabled={!target || busy}
              style={{ padding: '6px 12px', borderRadius: 8, border: '1px solid ' + C.accent, background: C.accent, color: '#fff', fontSize: 13, cursor: 'pointer' }}>{busy ? 'Réassignation…' : 'Réassigner'}</button>
          </>
        )}
      </div>
      {error && <ErrorBox message={error} />}
    </div>
  )
}

// Comptes : recherche, filtres, détail des équipes et rôles, relance d'email, suppression.
export default function BackofficeUsers({ currentUserId }) {
  const [users, setUsers] = useState(null)
  const [error, setError] = useState(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('tous')
  const [confirmDelete, setConfirmDelete] = useState(null)
  const [busy, setBusy] = useState(null)
  const [notice, setNotice] = useState(null)
  // Le renvoi d'email exige un jeton anti-robot (Supabase Attack Protection). La vérification
  // n'est lancée qu'au clic sur « Relancer l'email », sous le compte concerné, et l'envoi part dès
  // qu'elle est validée ; elle reste invisible quand Cloudflare n'a pas besoin d'intervention.
  const [resendTarget, setResendTarget] = useState(null)
  const [refuseTarget, setRefuseTarget] = useState(null)

  const load = useCallback(async () => {
    const [{ data, error: e }, { data: requests }] = await Promise.all([
      supabase.rpc('backoffice_users'),
      supabase.from('account_deletion_requests').select('user_id, reason, requested_at, status, decided_at, decision_reason'),
    ])
    if (e) { setError(e.message); return }
    const byUser = new Map((requests || []).map(r => [r.user_id, r]))
    setUsers((data || []).map(u => ({ ...u, equipes_proprietaire: u.equipes_proprietaire || [], deletionRequest: byUser.get(u.user_id) || null })))
  }, [])

  useEffect(() => { load() }, [load])

  const refuse = async (u, motif) => {
    const { error: e } = await supabase.rpc('backoffice_refuse_deletion', { p_user_id: u.user_id, p_motif: motif })
    if (e) return e.message
    setRefuseTarget(null)
    setNotice({ text: 'Demande refusée : ' + u.email + ' verra le motif dans son profil.' })
    await load()
    return null
  }

  const reassign = async (teamId, newOwnerId) => {
    const { error: e } = await supabase.rpc('backoffice_reassign_team', { p_team_id: teamId, p_user_id: newOwnerId })
    if (e) return e.message
    const owner = users.find(x => x.user_id === newOwnerId)
    setNotice({ text: 'Équipe réassignée à ' + (owner ? displayName(owner) : 'son nouveau propriétaire') })
    await load()
    return null
  }

  const visible = useMemo(() => {
    if (!users) return []
    const f = FILTERS.find(x => x.id === filter)
    const q = query.trim().toLowerCase()
    return users.filter(f.test).filter(u => !q || [u.email, u.prenom, u.nom, ...u.equipes.map(e => e.team), ...u.equipes.map(e => e.club)].some(v => (v || '').toLowerCase().includes(q)))
  }, [users, filter, query])

  const resend = async (u, captchaToken) => {
    setResendTarget(null)
    setBusy(u.user_id)
    const { error: e } = await supabase.auth.resend({ type: 'signup', email: u.email, options: { emailRedirectTo: window.location.origin, captchaToken } })
    setBusy(null)
    setNotice(e ? { error: true, text: 'Relance impossible : ' + e.message } : { text: 'Email de confirmation renvoyé à ' + u.email })
  }

  const remove = async (u) => {
    setBusy(u.user_id)
    const { error: e } = await supabase.rpc('delete_user_as_admin', { target_user_id: u.user_id })
    setBusy(null)
    setConfirmDelete(null)
    if (e) { setNotice({ error: true, text: 'Suppression impossible : ' + e.message }); return }
    setUsers(prev => prev.filter(x => x.user_id !== u.user_id))
    setNotice({ text: 'Compte supprimé : ' + u.email })
  }

  if (error) return <ErrorBox message={error} />
  if (!users) return <Loading />

  return (
    <Section title={`Comptes (${visible.length}/${users.length})`}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Rechercher un nom, un email, une équipe…" aria-label="Rechercher un compte" style={searchInputStyle} />
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
        {FILTERS.map(f => <Chip key={f.id} active={filter === f.id} onClick={() => setFilter(f.id)}>{f.label} ({users.filter(f.test).length})</Chip>)}
      </div>
      {notice && (
        <div role="status" style={{ background: (notice.error ? C.red : C.green) + '15', border: '1px solid ' + (notice.error ? C.red : C.green) + '50', borderRadius: 10, padding: '10px 14px', fontSize: 13, marginBottom: 12 }}>{notice.text}</div>
      )}

      <div style={{ display: 'grid', gap: 10 }}>
        {visible.map(u => {
          const self = u.user_id === currentUserId
          const multiClub = new Set(u.equipes.map(e => e.club)).size > 1
          const owned = u.equipes_proprietaire
          const soleAdmin = soleAdminClubs(users, u)
          const blocked = owned.length > 0 || soleAdmin.length > 0
          return (
            <div key={u.user_id} style={{ background: C.card, border: '1px solid ' + C.border, borderRadius: 12, padding: '12px 16px' }}>
              <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
                <div style={{ flex: '1 1 260px', minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 15 }}>
                    {displayName(u)} {u.is_super_admin && <Badge color={C.accent}>Super admin</Badge>}
                    {isPending(u.deletionRequest) && <> <Badge color={C.red}>Suppression demandée le {formatDate(u.deletionRequest.requested_at)}</Badge> <DeadlineBadge request={u.deletionRequest} /></>}
                    {u.deletionRequest && !isPending(u.deletionRequest) && <> <Badge>Demande de suppression refusée le {formatDate(u.deletionRequest.decided_at)}</Badge></>}
                  </div>
                  {u.deletionRequest?.reason && <div style={{ fontSize: 13, marginTop: 2 }}><span style={{ color: C.muted }}>Raison : </span>{u.deletionRequest.reason}</div>}
                  {u.deletionRequest?.decision_reason && <div style={{ fontSize: 13, marginTop: 2 }}><span style={{ color: C.muted }}>Motif du refus : </span>{u.deletionRequest.decision_reason}</div>}
                  <div style={{ fontSize: 13, color: C.muted, wordBreak: 'break-all' }}>{u.email}</div>
                  <div style={{ fontSize: 12, color: C.muted, marginTop: 4 }}>
                    Inscrit le {formatDate(u.created_at)} · {u.provider === 'google' ? 'Google' : 'Email'}
                    {' · '}{u.email_confirmed_at ? 'email confirmé' : <span style={{ color: C.gold }}>email non confirmé</span>}
                    {' · '}dernière connexion {formatDate(u.last_sign_in_at)}
                    {' · '}{u.nb_mesures} mesure{u.nb_mesures !== 1 ? 's' : ''}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {!u.email_confirmed_at && (
                    <button onClick={() => { setNotice(null); setResendTarget(u.user_id) }} disabled={busy === u.user_id || resendTarget === u.user_id}
                      style={{ padding: '7px 12px', borderRadius: 8, border: '1px solid ' + C.border, background: 'transparent', color: C.text, fontSize: 13, cursor: 'pointer' }}>{busy === u.user_id ? 'Envoi…' : resendTarget === u.user_id ? 'Vérification…' : "Relancer l'email"}</button>
                  )}
                  {isPending(u.deletionRequest) && refuseTarget !== u.user_id && (
                    <button onClick={() => { setNotice(null); setConfirmDelete(null); setRefuseTarget(u.user_id) }}
                      style={{ padding: '7px 12px', borderRadius: 8, border: '1px solid ' + C.border, background: 'transparent', color: C.text, fontSize: 13, cursor: 'pointer' }}>Refuser la demande</button>
                  )}
                  {!self && !u.is_super_admin && (
                    <button onClick={() => { setRefuseTarget(null); setConfirmDelete(u.user_id) }} disabled={busy === u.user_id}
                      style={{ padding: '7px 12px', borderRadius: 8, border: '1px solid ' + C.red + '60', background: 'transparent', color: C.red, fontSize: 13, cursor: 'pointer' }}>Supprimer</button>
                  )}
                </div>
              </div>

              {refuseTarget === u.user_id && <RefuseDeletion user={u} onRefuse={refuse} onCancel={() => setRefuseTarget(null)} />}

              {resendTarget === u.user_id && (
                <div style={{ marginTop: 10 }}>
                  <Turnstile action="relance" appearance="interaction-only" onToken={token => {
                    if (token) { resend(u, token); return }
                    setResendTarget(null)
                    setNotice({ error: true, text: 'La vérification anti-robot a échoué, réessaie.' })
                  }} />
                </div>
              )}

              {(u.equipes.length > 0 || u.clubs.length > 0) && (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
                  {u.clubs.map((c, i) => <Badge key={'c' + i} color={C.accent}>{c.club} · {CLUB_ROLES[c.role] || c.role} du club</Badge>)}
                  {u.equipes.map((e, i) => <Badge key={'e' + i}>{e.team} ({e.club || 'sans club'}) · {ROLE_CONFIG[e.role]?.label || e.role}</Badge>)}
                  {multiClub && <Badge color={C.gold}>Présent dans plusieurs clubs</Badge>}
                  {soleAdmin.map(c => <Badge key={'s' + c.club_id} color={C.gold}>Seul administrateur de {c.club}</Badge>)}
                </div>
              )}

              {owned.length > 0 && (
                <details style={{ marginTop: 10 }}>
                  <summary style={{ cursor: 'pointer', fontSize: 13, color: C.muted }}>Propriétaire de {owned.length} équipe{owned.length > 1 ? 's' : ''}</summary>
                  <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
                    {owned.map(t => <ReassignTeam key={t.team_id} team={t} candidates={ownerCandidates(users, t, u.user_id)} onReassign={reassign} />)}
                  </div>
                </details>
              )}

              {confirmDelete === u.user_id && (
                <div role="alertdialog" aria-label="Confirmer la suppression" style={{ marginTop: 12, background: C.red + '12', border: '1px solid ' + C.red + '50', borderRadius: 10, padding: 12 }}>
                  {blocked ? (
                    <div style={{ fontSize: 13, lineHeight: 1.5, marginBottom: 10 }}>
                      Impossible de supprimer <strong>{u.email}</strong> pour l'instant :
                      <ul style={{ margin: '6px 0 0', paddingLeft: 20 }}>
                        {owned.length > 0 && <li>réassigne d'abord {owned.length > 1 ? 'ses ' + owned.length + ' équipes' : 'son équipe'} (menu « Propriétaire de… » ci-dessus) ;</li>}
                        {soleAdmin.map(c => <li key={c.club_id}>nomme un autre administrateur du club {c.club} (onglet Clubs, « Membres du club »).</li>)}
                      </ul>
                    </div>
                  ) : (
                    <div style={{ fontSize: 13, lineHeight: 1.5, marginBottom: 10 }}>
                      Supprimer définitivement le compte <strong>{u.email}</strong> ? Son profil, ses mesures et ses séances seront effacés. Cette action est irréversible.
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button onClick={() => setConfirmDelete(null)} style={{ flex: 1, padding: 9, borderRadius: 8, border: '1px solid ' + C.border, background: 'transparent', color: C.muted, fontSize: 13, cursor: 'pointer' }}>Annuler</button>
                    <button onClick={() => remove(u)} disabled={busy === u.user_id || blocked} style={{ flex: 1, padding: 9, borderRadius: 8, border: 'none', background: C.red, color: '#fff', fontWeight: 600, fontSize: 13, cursor: 'pointer' }}>Supprimer définitivement</button>
                  </div>
                </div>
              )}
            </div>
          )
        })}
        {visible.length === 0 && <div style={{ color: C.muted, fontSize: 14 }}>Aucun compte ne correspond.</div>}
      </div>
    </Section>
  )
}
