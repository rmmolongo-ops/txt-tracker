import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { C } from '../../lib/constants'
import { Section, Chip, Badge, formatDate, searchInputStyle, Loading, ErrorBox } from './ui'

// Journal : actions du super admin (écrites par la base elle-même, non modifiables) et registre
// RGPD des demandes de suppression traitées. Les deux sont effacés automatiquement après 3 ans.

const LIMIT = 500
const CLUB_ROLES = { admin: 'administrateur', dirigeant: 'dirigeant', coach: 'coach' }
const role = (r) => CLUB_ROLES[r] || r || '—'

// Libellé, catégorie et résumé lisible des détails de chaque action.
export const ACTIONS = {
  club_cree: { label: 'Club créé', cat: 'clubs', details: d => d.responsable ? 'Responsable : ' + d.responsable : '' },
  club_modifie: {
    label: 'Club modifié', cat: 'clubs',
    details: d => [
      d.avant?.nom !== d.apres?.nom && `nom : ${d.avant?.nom} → ${d.apres?.nom}`,
      d.avant?.responsable !== d.apres?.responsable && `responsable : ${d.avant?.responsable || '—'} → ${d.apres?.responsable || '—'}`,
    ].filter(Boolean).join(' · '),
  },
  club_supprime: { label: 'Club supprimé', cat: 'clubs' },
  lien_admin_genere: { label: 'Lien administrateur généré', cat: 'clubs', details: d => d.expire_le ? 'expire le ' + formatDate(d.expire_le, true) : '' },
  membre_club_ajoute: { label: 'Membre ajouté au club', cat: 'clubs', details: d => 'rôle : ' + role(d.role) },
  role_club_modifie: { label: 'Rôle de club modifié', cat: 'clubs', details: d => `${role(d.avant)} → ${role(d.apres)}` },
  membre_club_retire: { label: 'Membre retiré du club', cat: 'clubs', details: d => 'était ' + role(d.role) },
  equipe_reassignee: { label: 'Équipe réassignée', cat: 'equipes', details: d => `propriétaire : ${d.avant || '—'} → ${d.apres || '—'}` },
  equipe_deplacee: { label: 'Équipe changée de club', cat: 'equipes', details: d => `${d.avant || 'sans club'} → ${d.apres || 'sans club'}` },
  equipe_supprimee: { label: 'Équipe supprimée', cat: 'equipes', details: d => d.club ? 'club : ' + d.club : '' },
  compte_supprime: { label: 'Compte supprimé', cat: 'comptes', details: d => d.a_la_demande ? 'à la demande de la personne' : "à l'initiative de l'administration" },
  suppression_refusee: { label: 'Demande de suppression refusée', cat: 'comptes', details: d => 'motif : ' + (d.motif || '—') },
  signalement_traite: {
    label: 'Signalement traité', cat: 'moderation',
    details: d => [d.equipe && 'équipe ' + d.equipe, d.decision === 'message_supprime' ? 'message supprimé' : d.decision === 'conserve' ? 'message conservé' : null].filter(Boolean).join(' · '),
  },
  erreurs_effacees: { label: 'Erreurs effacées', cat: 'erreurs' },
}

const CATEGORIES = [
  { id: 'toutes', label: 'Toutes' },
  { id: 'clubs', label: 'Clubs' },
  { id: 'equipes', label: 'Équipes' },
  { id: 'comptes', label: 'Comptes et RGPD' },
  { id: 'moderation', label: 'Modération' },
  { id: 'erreurs', label: 'Erreurs' },
]

export const describe = (entry) => {
  const a = ACTIONS[entry.action]
  return {
    label: a?.label || entry.action,
    cat: a?.cat || 'autres',
    details: a?.details ? a.details(entry.details || {}) : '',
  }
}

function Actions() {
  const [entries, setEntries] = useState(null)
  const [total, setTotal] = useState(null)
  const [error, setError] = useState(null)
  const [cat, setCat] = useState('toutes')
  const [query, setQuery] = useState('')

  useEffect(() => {
    supabase.from('admin_journal').select('*', { count: 'exact' }).order('created_at', { ascending: false }).limit(LIMIT)
      .then(({ data, count, error: e }) => {
        if (e) { setError(e.message); return }
        setEntries((data || []).map(x => ({ ...x, ...describe(x) })))
        setTotal(count ?? (data || []).length)
      })
  }, [])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (entries || [])
      .filter(e => cat === 'toutes' || e.cat === cat)
      .filter(e => !q || [e.label, e.cible, e.details, e.actor_email].some(v => (v || '').toLowerCase().includes(q)))
  }, [entries, cat, query])

  if (error) return <ErrorBox message={error} />
  if (!entries) return <Loading />

  return (
    <Section title={`Actions du super admin (${total})`}
      actions={<input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Rechercher un club, un email…" aria-label="Rechercher dans le journal" style={{ ...searchInputStyle, flex: '0 1 320px' }} />}>
      <div style={{ fontSize: 12, color: C.muted, marginBottom: 10 }}>
        Écrit par la base à chaque action, impossible à modifier. Effacé automatiquement après 3 ans.
        {total > entries.length && <> Seules les {entries.length} plus récentes sont affichées.</>}
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        {CATEGORIES.map(c => <Chip key={c.id} active={cat === c.id} onClick={() => setCat(c.id)}>
          {c.label} ({c.id === 'toutes' ? entries.length : entries.filter(e => e.cat === c.id).length})
        </Chip>)}
      </div>
      {visible.length === 0 ? (
        <div style={{ background: C.card, border: '1px solid ' + C.border, borderRadius: 12, padding: 20, color: C.muted, fontSize: 14 }}>
          {entries.length ? 'Aucune action ne correspond.' : 'Aucune action enregistrée pour le moment.'}
        </div>
      ) : (
        <div style={{ background: C.card, border: '1px solid ' + C.border, borderRadius: 12 }}>
          {visible.map((e, i) => (
            <div key={e.id} style={{ borderTop: i ? '1px solid ' + C.border : 'none', padding: '10px 14px', display: 'grid', gap: 2, fontSize: 13 }}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'baseline' }}>
                <span style={{ fontWeight: 600 }}>{e.label}</span>
                <span>{e.cible}</span>
                <div style={{ flex: 1 }} />
                <span style={{ fontSize: 12, color: C.muted, whiteSpace: 'nowrap' }}>{formatDate(e.created_at, true)}</span>
              </div>
              <div style={{ fontSize: 12, color: C.muted }}>
                {e.details}{e.details ? ' · ' : ''}par {e.actor_email || 'compte supprimé'}
              </div>
            </div>
          ))}
        </div>
      )}
    </Section>
  )
}

const dayDiff = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000)

function Registre() {
  const [rows, setRows] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    supabase.from('rgpd_registre').select('*').order('traite_le', { ascending: false }).limit(LIMIT)
      .then(({ data, error: e }) => { if (e) setError(e.message); else setRows(data || []) })
  }, [])

  if (error) return <ErrorBox message={error} />
  if (!rows) return <Loading />

  return (
    <Section title={`Registre des demandes de suppression (${rows.length})`}>
      <div style={{ fontSize: 12, color: C.muted, marginBottom: 10, lineHeight: 1.5 }}>
        Preuve du traitement de chaque demande, conservée même après la suppression du compte : email, dates, issue et motif.
        Délai légal : 1 mois. Effacé automatiquement après 3 ans.
      </div>
      {rows.length === 0 ? (
        <div style={{ background: C.card, border: '1px solid ' + C.border, borderRadius: 12, padding: 20, color: C.muted, fontSize: 14 }}>Aucune demande traitée pour le moment.</div>
      ) : (
        <div style={{ overflowX: 'auto', background: C.card, border: '1px solid ' + C.border, borderRadius: 12 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ color: C.muted, textAlign: 'left' }}>
                {['Email', 'Demandé le', 'Traité le', 'Délai', 'Issue', 'Motif', 'Par'].map(h => <th key={h} scope="col" style={{ padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap' }}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map(r => {
                const days = dayDiff(r.demande_le, r.traite_le)
                return (
                  <tr key={r.id} style={{ borderTop: '1px solid ' + C.border }}>
                    <td style={{ padding: '8px 14px', wordBreak: 'break-all' }}>{r.email}</td>
                    <td style={{ padding: '8px 14px', whiteSpace: 'nowrap' }}>{formatDate(r.demande_le)}</td>
                    <td style={{ padding: '8px 14px', whiteSpace: 'nowrap' }}>{formatDate(r.traite_le)}</td>
                    <td className="mono" style={{ padding: '8px 14px', color: days > 31 ? C.red : C.text }}>{days} j</td>
                    <td style={{ padding: '8px 14px' }}><Badge color={r.issue === 'compte_supprime' ? C.green : C.gold}>{r.issue === 'compte_supprime' ? 'Compte supprimé' : 'Refusée'}</Badge></td>
                    <td style={{ padding: '8px 14px', minWidth: 200 }}>{r.motif || '—'}</td>
                    <td style={{ padding: '8px 14px', color: C.muted }}>{r.traite_par || '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  )
}

export default function BackofficeJournal() {
  const [view, setView] = useState('actions')
  return (
    <div>
      <div style={{ display: 'flex', gap: 6, marginBottom: 18 }}>
        <Chip active={view === 'actions'} onClick={() => setView('actions')}>Actions</Chip>
        <Chip active={view === 'registre'} onClick={() => setView('registre')}>Registre RGPD</Chip>
      </div>
      {view === 'actions' ? <Actions /> : <Registre />}
    </div>
  )
}
