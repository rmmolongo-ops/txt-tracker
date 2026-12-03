import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { C } from '../../lib/constants'
import { Section, Badge, Chip, formatDate, searchInputStyle, Loading, ErrorBox } from './ui'

// Clubs : ouverture d'un nouveau club (nom + responsable) et suivi de son lien administrateur.
// Le lien est à usage unique et valable 24 h : on l'envoie soi-même au responsable, qui crée
// son compte (ou se connecte) et devient administrateur du club.

export const inviteUrl = (code) => `${window.location.origin}/?club_invite=${code}`

export const inviteMessage = (club, code) =>
  `Bonjour ${club.responsable || ''},\n\nVoici ton lien pour ouvrir l'espace du club ${club.name} sur TxT Tracker. ` +
  `Il te permet de créer ton compte administrateur du club, puis d'ajouter tes équipes et d'inviter tes coachs.\n\n` +
  `${inviteUrl(code)}\n\nAttention : ce lien ne fonctionne qu'une fois et expire dans 24 heures.`

// État du lien administrateur d'un club, du plus avancé au moins avancé.
export const inviteStatus = (club, now = new Date()) => {
  if (club.admins?.length) return 'admin'
  const inv = club.invitation
  if (!inv) return 'aucun'
  if (inv.used_at) return 'utilise'
  if (inv.code && new Date(inv.expires_at) > now) return 'attente'
  return 'expire'
}

// Fonction (et non constante) : les couleurs de C changent avec le thème.
const statusInfo = (status) => ({
  admin: { label: 'Administrateur inscrit', color: C.green },
  utilise: { label: 'Lien utilisé', color: C.green },
  attente: { label: 'Invitation en attente', color: C.gold },
  expire: { label: 'Lien expiré', color: C.red },
  aucun: { label: 'Aucun lien administrateur', color: C.red },
}[status])

const inputStyle = { ...searchInputStyle, minWidth: 0, width: '100%', boxSizing: 'border-box' }
const btn = (primary) => ({
  padding: '8px 14px', borderRadius: 8, fontSize: 13, fontWeight: 500, cursor: 'pointer', whiteSpace: 'nowrap',
  border: '1px solid ' + (primary ? C.accent : C.border), background: primary ? C.accent : 'transparent', color: primary ? '#fff' : C.text,
})

function InviteLink({ club, code }) {
  const [copied, setCopied] = useState(null)
  const copy = async (what, text) => {
    try { await navigator.clipboard.writeText(text); setCopied(what) } catch (e) { setCopied('erreur') }
  }
  return (
    <div style={{ background: C.surface, border: '1px solid ' + C.border, borderRadius: 10, padding: 12, display: 'grid', gap: 8 }}>
      <label style={{ fontSize: 12, color: C.muted }} htmlFor={'lien-' + club.id}>
        Lien administrateur pour {club.responsable || 'le responsable'} — usage unique, valable 24 h
      </label>
      <input id={'lien-' + club.id} readOnly value={inviteUrl(code)} onFocus={e => e.target.select()} className="mono" style={{ ...inputStyle, fontSize: 12 }} />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <button style={btn(true)} onClick={() => copy('message', inviteMessage(club, code))}>Copier le message</button>
        <button style={btn(false)} onClick={() => copy('lien', inviteUrl(code))}>Copier le lien</button>
        {copied && (
          <span role="status" style={{ fontSize: 12, color: copied === 'erreur' ? C.red : C.green }}>
            {copied === 'erreur' ? 'Copie impossible : sélectionne le lien à la main' : copied === 'message' ? 'Message copié' : 'Lien copié'}
          </span>
        )}
      </div>
    </div>
  )
}

// Démarrage d'un club, étape par étape, d'après ce que la base sait déjà de lui.
export const onboardingSteps = (club) => {
  const teams = club.teams || []
  return [
    { id: 'admin', label: 'Administrateur inscrit', done: (club.admins || []).length > 0 },
    { id: 'equipe', label: 'Première équipe créée', done: teams.length > 0 },
    { id: 'coach', label: 'Un coach ou dirigeant', done: teams.some(t => (t.staff || []).length > 0) },
    { id: 'joueurs', label: 'Des joueurs', done: teams.some(t => (t.joueurs || 0) + (t.sans_compte || 0) > 0) },
    { id: 'activite', label: 'Actif ces 30 jours', done: teams.some(t => (t.evenements_30j || 0) + (t.mesures_30j || 0) > 0) },
  ]
}
export const isOnboarded = (club) => onboardingSteps(club).every(s => s.done)

// Ce que le super admin peut faire pour débloquer l'étape suivante.
const NEXT_HINT = {
  admin: 'Le responsable doit ouvrir son lien administrateur.',
  equipe: "L'administrateur doit créer sa première équipe (onglet Admin de l'appli).",
  coach: 'Il faut inviter au moins un coach ou dirigeant dans une équipe.',
  joueurs: "Il faut inviter des joueurs (lien d'équipe) ou en ajouter sans compte.",
  activite: "Aucun événement ni mesure depuis 30 jours : un coup de fil peut aider.",
}

// Lu par les lecteurs d'écran, invisible à l'œil.
const visuallyHidden = { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' }

function Onboarding({ club }) {
  const steps = onboardingSteps(club)
  const doneCount = steps.filter(s => s.done).length
  const next = steps.find(s => !s.done)
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <ol aria-label={'Démarrage du club ' + club.name} style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {steps.map(s => (
          <li key={s.id} style={{ fontSize: 12, padding: '4px 9px', borderRadius: 999, border: '1px solid ' + (s.done ? C.green + '70' : C.border), background: s.done ? C.green + '18' : 'transparent', color: s.done ? C.text : C.muted }}>
            <span aria-hidden="true">{s.done ? '✓ ' : '○ '}</span>{s.label}<span style={visuallyHidden}>{s.done ? ' : fait' : ' : à faire'}</span>
          </li>
        ))}
      </ol>
      <div style={{ fontSize: 12, color: C.muted }}>
        <span className="mono" style={{ color: C.text, fontWeight: 600 }}>{doneCount}/{steps.length}</span> étapes
        {next ? <> · Prochaine étape : <span style={{ color: C.text }}>{NEXT_HINT[next.id]}</span></> : <> · Club lancé</>}
      </div>
    </div>
  )
}

function EditClub({ club, onSave, onCancel }) {
  const [name, setName] = useState(club.name)
  const [responsable, setResponsable] = useState(club.responsable || '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const unchanged = name.trim() === club.name && responsable.trim() === (club.responsable || '')
  const save = async (e) => {
    e.preventDefault()
    if (!name.trim() || !responsable.trim() || unchanged) return
    setSaving(true); setError(null)
    const message = await onSave(club.id, { name: name.trim(), responsable: responsable.trim() })
    setSaving(false)
    if (message) setError(message); else onCancel()
  }
  return (
    <form onSubmit={save} aria-label={'Modifier le club ' + club.name} style={{ background: C.surface, borderRadius: 10, padding: 12, display: 'grid', gap: 10 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
        <label style={{ display: 'grid', gap: 4, fontSize: 12, color: C.muted }}>
          Nom du club
          <input value={name} onChange={e => setName(e.target.value)} maxLength={80} style={{ ...inputStyle, background: C.card }} />
        </label>
        <label style={{ display: 'grid', gap: 4, fontSize: 12, color: C.muted }}>
          Nom et prénom du responsable
          <input value={responsable} onChange={e => setResponsable(e.target.value)} maxLength={120} style={{ ...inputStyle, background: C.card }} />
        </label>
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" style={btn(false)} onClick={onCancel}>Annuler</button>
        <button type="submit" style={btn(true)} disabled={saving || unchanged || !name.trim() || !responsable.trim()}>{saving ? 'Enregistrement…' : 'Enregistrer'}</button>
      </div>
      {error && <ErrorBox message={error} />}
    </form>
  )
}

// Membres du club : nommer un administrateur, rétrograder, retirer. La base refuse de retirer
// le dernier administrateur ; on l'indique avant même d'essayer.
const CLUB_ROLE_LABELS = { admin: 'Administrateur', dirigeant: 'Dirigeant', coach: 'Coach' }

export function ClubMembers({ club, onSetRole }) {
  const members = club.membres || []
  const adminCount = members.filter(m => m.role === 'admin').length
  const [busy, setBusy] = useState(null)
  const [confirmRemove, setConfirmRemove] = useState(null)
  const [error, setError] = useState(null)

  const change = async (m, role) => {
    setBusy(m.user_id); setError(null)
    const message = await onSetRole(club.id, m.user_id, role)
    setBusy(null); setConfirmRemove(null)
    if (message) setError(message)
  }

  const small = { ...btn(false), padding: '5px 10px', fontSize: 12 }
  return (
    <details style={{ fontSize: 13 }}>
      <summary style={{ cursor: 'pointer', color: C.muted }}>Membres du club ({members.length})</summary>
      <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
        {members.length === 0 && <div style={{ color: C.muted }}>Aucun membre pour l'instant : le responsable doit d'abord ouvrir son lien administrateur.</div>}
        {members.map(m => {
          const lastAdmin = m.role === 'admin' && adminCount <= 1
          return (
            <div key={m.user_id} style={{ background: C.surface, borderRadius: 8, padding: '8px 10px', display: 'grid', gap: 6 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <span style={{ fontWeight: 500 }}>{m.nom}</span>
                <Badge color={m.role === 'admin' ? C.accent : C.muted}>{CLUB_ROLE_LABELS[m.role] || m.role}</Badge>
                <div style={{ flex: 1 }} />
                {m.role !== 'admin' && (
                  <button style={small} disabled={busy === m.user_id} onClick={() => change(m, 'admin')}>Nommer administrateur</button>
                )}
                {m.role === 'admin' && (
                  <button style={small} disabled={busy === m.user_id || lastAdmin} onClick={() => change(m, 'dirigeant')}>Passer dirigeant</button>
                )}
                <button style={{ ...small, color: C.red, borderColor: C.red + '60' }} disabled={busy === m.user_id || lastAdmin}
                  onClick={() => setConfirmRemove(m.user_id)}>Retirer du club</button>
              </div>
              {lastAdmin && <div style={{ fontSize: 12, color: C.muted }}>Seul administrateur du club : nomme d'abord un autre administrateur pour pouvoir le rétrograder ou le retirer.</div>}
              {confirmRemove === m.user_id && (
                <div role="group" aria-label={'Retirer ' + m.nom + ' du club'} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 12 }}>
                  Retirer {m.nom} du club ? Ses équipes et son compte ne changent pas.
                  <button style={small} onClick={() => setConfirmRemove(null)}>Annuler</button>
                  <button style={{ ...small, background: C.red, borderColor: C.red, color: '#fff' }} disabled={busy === m.user_id} onClick={() => change(m, null)}>Retirer</button>
                </div>
              )}
            </div>
          )
        })}
        {error && <ErrorBox message={error} />}
      </div>
    </details>
  )
}

// Rattacher une équipe à un club, ou la déplacer : on confirme, car les admins et dirigeants du
// nouveau club en prennent la gestion (et ceux de l'ancien la perdent).
export function TeamMove({ team, clubs, currentClub, onMove }) {
  const [target, setTarget] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const options = clubs.filter(c => c.id !== currentClub?.id)
  const targetClub = clubs.find(c => c.id === target)
  const verb = currentClub ? 'Déplacer' : 'Rattacher'

  const submit = async () => {
    setBusy(true); setError(null)
    const message = await onMove(team.id, target)
    setBusy(false)
    if (message) { setError(message); setConfirming(false) }
  }

  const small = { ...btn(false), padding: '5px 10px', fontSize: 12 }
  const id = 'club-equipe-' + team.id
  return (
    <div style={{ background: C.surface, borderRadius: 8, padding: '8px 10px', display: 'grid', gap: 6, fontSize: 13 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <span aria-hidden="true" style={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%', background: team.color || C.muted }} />
        <label htmlFor={id} style={{ fontWeight: 500 }}>{team.name}</label>
        <span style={{ color: C.muted, fontSize: 12 }}>
          {team.joueurs || 0} joueur{team.joueurs > 1 ? 's' : ''}
          {team.sans_compte ? ' + ' + team.sans_compte + ' sans compte' : ''}
          {' · '}{(team.staff || []).length ? team.staff.map(x => x.nom).join(', ') : 'aucun coach'}
        </span>
        <div style={{ flex: 1 }} />
        {options.length === 0 ? (
          <span style={{ fontSize: 12, color: C.muted }}>Aucun autre club</span>
        ) : (
          <>
            <select id={id} value={target} onChange={e => { setTarget(e.target.value); setConfirming(false) }}
              style={{ background: C.card, border: '1px solid ' + C.border, borderRadius: 8, padding: '5px 8px', color: C.text, fontSize: 12 }}>
              <option value="">{currentClub ? 'Changer de club…' : 'Choisir un club…'}</option>
              {options.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <button style={small} disabled={!target || busy} onClick={() => setConfirming(true)}>{verb}</button>
          </>
        )}
      </div>
      {confirming && targetClub && (
        <div role="group" aria-label={verb + ' ' + team.name} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 12 }}>
          <span>
            {verb} « {team.name} » vers {targetClub.name} ? Les administrateurs et dirigeants de {targetClub.name} pourront gérer l'équipe
            {currentClub ? ', ceux de ' + currentClub.name + ' n\'y auront plus accès' : ''}. Le staff et les joueurs gardent leur accès.
          </span>
          <button style={small} onClick={() => setConfirming(false)}>Annuler</button>
          <button style={{ ...small, background: C.accent, borderColor: C.accent, color: '#fff' }} disabled={busy} onClick={submit}>{busy ? '…' : 'Confirmer'}</button>
        </div>
      )}
      {error && <ErrorBox message={error} />}
    </div>
  )
}

function ClubRow({ club, clubs, onRenew, onDelete, onSave, onSetRole, onMoveTeam }) {
  const status = inviteStatus(club)
  const { label, color } = statusInfo(status)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [editing, setEditing] = useState(false)
  const [teamsOpen, setTeamsOpen] = useState(false)
  const inv = club.invitation
  // Supprimer un club détacherait ses équipes : réservé aux clubs vides (créés par erreur, jamais ouverts…).
  const canDelete = club.teams.length === 0

  const run = async (action) => {
    setBusy(true); setError(null)
    const message = await action(club.id)
    if (message) setError(message)
    setBusy(false)
  }
  const renew = () => run(onRenew)

  return (
    <div style={{ background: C.card, border: '1px solid ' + C.border, borderRadius: 14, padding: 16, display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
            <div style={{ fontWeight: 600, fontSize: 16 }}>{club.name}</div>
            {!editing && (
              <button onClick={() => setEditing(true)} aria-label={'Modifier le club ' + club.name}
                style={{ background: 'none', border: 'none', color: C.accentGlow, fontSize: 12, cursor: 'pointer', padding: 0 }}>Modifier</button>
            )}
          </div>
          <div style={{ fontSize: 13, color: C.muted, marginTop: 2 }}>
            Responsable : {club.responsable || <span style={{ color: C.gold }}>non renseigné</span>}
            {club.created_at && <> · créé le {formatDate(club.created_at)}</>}
            {' · '}{club.teams.length} équipe{club.teams.length !== 1 ? 's' : ''}
          </div>
        </div>
        <Badge color={color}>{label}</Badge>
      </div>

      {editing && <EditClub club={club} onSave={onSave} onCancel={() => setEditing(false)} />}

      <Onboarding club={club} />

      <div style={{ fontSize: 13, color: C.muted }}>
        {status === 'admin' && <>Administrateur{club.admins.length > 1 ? 's' : ''} : <span style={{ color: C.text }}>{club.admins.join(', ')}</span></>}
        {status === 'utilise' && <>Lien utilisé le {formatDate(inv.used_at, true)}{inv.used_by ? ' par ' + inv.used_by : ''}.</>}
        {status === 'attente' && <>Lien généré le {formatDate(inv.created_at, true)}, expire le {formatDate(inv.expires_at, true)}.</>}
        {status === 'expire' && <>Le lien du {formatDate(inv.created_at, true)} n'a pas été utilisé à temps : génère-en un nouveau.</>}
        {status === 'aucun' && <>Aucun administrateur et aucun lien : génère un lien pour le responsable.</>}
      </div>

      {status === 'attente' && <InviteLink club={club} code={inv.code} />}

      <ClubMembers club={club} onSetRole={onSetRole} />

      {club.teams.length > 0 && (
        <details style={{ fontSize: 13 }} onToggle={e => setTeamsOpen(e.currentTarget.open)}>
          <summary style={{ cursor: 'pointer', color: C.muted }}>Équipes du club ({club.teams.length})</summary>
          {/* Contenu rendu seulement une fois déplié : les listes de clubs ne pèsent pas sur la page. */}
          {teamsOpen && (
            <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
              {club.teams.map(t => <TeamMove key={t.id} team={t} clubs={clubs} currentClub={club} onMove={onMoveTeam} />)}
            </div>
          )}
        </details>
      )}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <button style={btn(status === 'expire' || status === 'aucun')} disabled={busy} onClick={renew}>
          {busy ? 'Génération…' : status === 'admin' || status === 'utilise' ? 'Inviter un autre administrateur' : 'Générer un nouveau lien'}
        </button>
        {status === 'attente' && <span style={{ fontSize: 12, color: C.muted }}>Le lien actuel cessera de fonctionner.</span>}
        {canDelete && !confirmDelete && (
          <button style={{ ...btn(false), marginLeft: 'auto', color: C.red, borderColor: C.red + '60' }} disabled={busy} onClick={() => setConfirmDelete(true)}>Supprimer le club</button>
        )}
      </div>
      {confirmDelete && (
        <div role="group" aria-label={'Supprimer le club ' + club.name} style={{ background: C.red + '12', border: '1px solid ' + C.red + '50', borderRadius: 10, padding: 12, display: 'grid', gap: 10 }}>
          <div style={{ fontSize: 13 }}>
            Supprimer définitivement « {club.name} » ? Ses administrateurs et ses liens d'invitation sont retirés. Cette action est irréversible.
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button style={btn(false)} disabled={busy} onClick={() => setConfirmDelete(false)}>Annuler</button>
            <button style={{ ...btn(true), background: C.red, borderColor: C.red }} disabled={busy} onClick={() => run(onDelete)}>Supprimer définitivement</button>
          </div>
        </div>
      )}
      {error && <ErrorBox message={error} />}
    </div>
  )
}

export default function BackofficeClubs() {
  const [clubs, setClubs] = useState(null)
  const [orphans, setOrphans] = useState([]) // équipes sans club
  const [loadError, setLoadError] = useState(null)
  const [name, setName] = useState('')
  const [responsable, setResponsable] = useState('')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState(null)
  const [created, setCreated] = useState(null) // { club, code } : dernier club ouvert, pour afficher son lien
  const [query, setQuery] = useState('')
  const [stage, setStage] = useState('tous') // tous | demarrage | lances

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('backoffice_clubs')
    if (error) { setLoadError(error.message); return }
    setClubs((data || []).filter(c => c.id))
    setOrphans((data || []).find(c => !c.id)?.teams || [])
  }, [])

  useEffect(() => { load() }, [load])

  const create = async (e) => {
    e.preventDefault()
    if (!name.trim() || !responsable.trim()) return
    setCreating(true); setCreateError(null)
    const { data, error } = await supabase.rpc('backoffice_create_club', { p_name: name.trim(), p_responsable: responsable.trim() })
    setCreating(false)
    if (error) { setCreateError(error.message); return }
    setCreated({ club: { id: data.club_id, name: name.trim(), responsable: responsable.trim() }, code: data.code })
    setName(''); setResponsable('')
    load()
  }

  const renew = async (clubId) => {
    const { error } = await supabase.rpc('backoffice_renew_club_admin_invite', { p_club_id: clubId })
    if (error) return error.message
    if (created?.club.id === clubId) setCreated(null) // l'ancien lien affiché en haut n'est plus valable
    await load()
    return null
  }

  const remove = async (clubId) => {
    const { data, error } = await supabase.from('clubs').delete().eq('id', clubId).select('id')
    if (error) return error.message
    if (!data?.length) return 'Suppression refusée'
    if (created?.club.id === clubId) setCreated(null)
    setClubs(prev => prev.filter(c => c.id !== clubId))
    return null
  }

  const setRole = async (clubId, userId, role) => {
    const { error } = await supabase.rpc('backoffice_set_club_member_role', { p_club_id: clubId, p_user_id: userId, p_role: role })
    if (error) return error.message
    await load()
    return null
  }

  const moveTeam = async (teamId, clubId) => {
    const { error } = await supabase.rpc('backoffice_move_team', { p_team_id: teamId, p_club_id: clubId })
    if (error) return error.message
    await load()
    return null
  }

  const save = async (clubId, changes) => {
    const duplicate = clubs.some(c => c.id !== clubId && c.name.toLowerCase() === changes.name.toLowerCase())
    if (duplicate) return 'Un club porte déjà ce nom : ' + changes.name
    const { data, error } = await supabase.from('clubs').update(changes).eq('id', clubId).select('id')
    if (error) return error.code === '23505' ? 'Un club porte déjà ce nom : ' + changes.name : error.message
    if (!data?.length) return 'Modification refusée'
    setClubs(prev => prev.map(c => c.id === clubId ? { ...c, ...changes } : c).sort((a, b) => a.name.localeCompare(b.name)))
    return null
  }

  if (loadError) return <ErrorBox message={loadError} />
  if (!clubs) return <Loading />

  const q = query.trim().toLowerCase()
  const starting = clubs.filter(c => !isOnboarded(c))
  const visible = clubs
    .filter(c => stage === 'tous' || (stage === 'demarrage' ? !isOnboarded(c) : isOnboarded(c)))
    .filter(c => !q || c.name.toLowerCase().includes(q) || (c.responsable || '').toLowerCase().includes(q))

  return (
    <div>
      <Section title="Nouveau club">
        <form onSubmit={create} aria-label="Nouveau club" style={{ background: C.card, border: '1px solid ' + C.border, borderRadius: 14, padding: 16, display: 'grid', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
            <label style={{ display: 'grid', gap: 6, fontSize: 13, color: C.muted }}>
              Nom du club
              <input value={name} onChange={e => setName(e.target.value)} maxLength={80} placeholder="Ex : FO Plaisir" style={inputStyle} />
            </label>
            <label style={{ display: 'grid', gap: 6, fontSize: 13, color: C.muted }}>
              Nom et prénom du responsable
              <input value={responsable} onChange={e => setResponsable(e.target.value)} maxLength={120} placeholder="Ex : Jean Dupont" style={inputStyle} />
            </label>
          </div>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            <button type="submit" style={btn(true)} disabled={creating || !name.trim() || !responsable.trim()}>
              {creating ? 'Création…' : 'Créer le club et son lien administrateur'}
            </button>
            <span style={{ fontSize: 12, color: C.muted }}>Le responsable deviendra administrateur du club en ouvrant le lien.</span>
          </div>
          {createError && <ErrorBox message={createError} />}
        </form>
        {created && (
          <div style={{ marginTop: 12, display: 'grid', gap: 8 }}>
            <div role="status" style={{ fontSize: 14, color: C.green }}>Club « {created.club.name} » créé. Envoie ce lien à {created.club.responsable} :</div>
            <InviteLink club={created.club} code={created.code} />
          </div>
        )}
      </Section>

      {orphans.length > 0 && (
        <Section title={`Équipes sans club (${orphans.length})`}>
          <div style={{ fontSize: 12, color: C.muted, marginBottom: 8 }}>
            Ces équipes ne dépendent d'aucun club : seul leur staff peut les gérer. Rattache-les au club concerné.
          </div>
          <div style={{ display: 'grid', gap: 6, background: C.card, border: '1px solid ' + C.border, borderRadius: 14, padding: 12 }}>
            {clubs.length === 0 && <div style={{ fontSize: 13, color: C.muted }}>Crée d'abord un club ci-dessus.</div>}
            {orphans.map(t => <TeamMove key={t.id} team={t} clubs={clubs} currentClub={null} onMove={moveTeam} />)}
          </div>
        </Section>
      )}

      <Section title={`Clubs (${clubs.length})`}
        actions={<input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Rechercher un club ou un responsable…" aria-label="Rechercher un club ou un responsable" style={{ ...searchInputStyle, flex: '0 1 320px' }} />}>
        {clubs.length > 0 && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
            <Chip active={stage === 'tous'} onClick={() => setStage('tous')}>Tous ({clubs.length})</Chip>
            <Chip active={stage === 'demarrage'} onClick={() => setStage('demarrage')}>En démarrage ({starting.length})</Chip>
            <Chip active={stage === 'lances'} onClick={() => setStage('lances')}>Lancés ({clubs.length - starting.length})</Chip>
          </div>
        )}
        {visible.length === 0 && <div style={{ color: C.muted, fontSize: 14 }}>{clubs.length ? 'Aucun résultat.' : 'Aucun club pour le moment.'}</div>}
        <div style={{ display: 'grid', gap: 12 }}>
          {visible.map(club => <ClubRow key={club.id} club={club} clubs={clubs} onRenew={renew} onDelete={remove} onSave={save} onSetRole={setRole} onMoveTeam={moveTeam} />)}
        </div>
      </Section>
    </div>
  )
}
