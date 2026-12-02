import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { C } from '../../lib/constants'
import { Section, Badge, formatDate, searchInputStyle, Loading, ErrorBox } from './ui'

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

function ClubRow({ club, onRenew, onDelete }) {
  const status = inviteStatus(club)
  const { label, color } = statusInfo(status)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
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
          <div style={{ fontWeight: 600, fontSize: 16 }}>{club.name}</div>
          <div style={{ fontSize: 13, color: C.muted, marginTop: 2 }}>
            Responsable : {club.responsable || <span style={{ color: C.gold }}>non renseigné</span>}
            {club.created_at && <> · créé le {formatDate(club.created_at)}</>}
            {' · '}{club.teams.length} équipe{club.teams.length !== 1 ? 's' : ''}
          </div>
        </div>
        <Badge color={color}>{label}</Badge>
      </div>

      <div style={{ fontSize: 13, color: C.muted }}>
        {status === 'admin' && <>Administrateur{club.admins.length > 1 ? 's' : ''} : <span style={{ color: C.text }}>{club.admins.join(', ')}</span></>}
        {status === 'utilise' && <>Lien utilisé le {formatDate(inv.used_at, true)}{inv.used_by ? ' par ' + inv.used_by : ''}.</>}
        {status === 'attente' && <>Lien généré le {formatDate(inv.created_at, true)}, expire le {formatDate(inv.expires_at, true)}.</>}
        {status === 'expire' && <>Le lien du {formatDate(inv.created_at, true)} n'a pas été utilisé à temps : génère-en un nouveau.</>}
        {status === 'aucun' && <>Aucun administrateur et aucun lien : génère un lien pour le responsable.</>}
      </div>

      {status === 'attente' && <InviteLink club={club} code={inv.code} />}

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
  const [loadError, setLoadError] = useState(null)
  const [name, setName] = useState('')
  const [responsable, setResponsable] = useState('')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState(null)
  const [created, setCreated] = useState(null) // { club, code } : dernier club ouvert, pour afficher son lien
  const [query, setQuery] = useState('')

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('backoffice_clubs')
    if (error) { setLoadError(error.message); return }
    setClubs((data || []).filter(c => c.id))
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

  if (loadError) return <ErrorBox message={loadError} />
  if (!clubs) return <Loading />

  const q = query.trim().toLowerCase()
  const visible = clubs.filter(c => !q || c.name.toLowerCase().includes(q) || (c.responsable || '').toLowerCase().includes(q))
  const toFollow = clubs.filter(c => ['attente', 'expire', 'aucun'].includes(inviteStatus(c))).length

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

      <Section title={`Clubs (${clubs.length})${toFollow ? ` · ${toFollow} à suivre` : ''}`}
        actions={<input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Rechercher un club ou un responsable…" aria-label="Rechercher un club ou un responsable" style={{ ...searchInputStyle, flex: '0 1 320px' }} />}>
        {visible.length === 0 && <div style={{ color: C.muted, fontSize: 14 }}>{clubs.length ? 'Aucun résultat.' : 'Aucun club pour le moment.'}</div>}
        <div style={{ display: 'grid', gap: 12 }}>
          {visible.map(club => <ClubRow key={club.id} club={club} onRenew={renew} onDelete={remove} />)}
        </div>
      </Section>
    </div>
  )
}
