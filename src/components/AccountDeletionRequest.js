import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { C } from '../lib/constants'
import { deletionDeadline, isPending, CNIL_URL } from '../lib/rgpd'

// Profil : demande de suppression du compte (droit à l'effacement). La demande est traitée par
// l'administration depuis le back-office, au plus tard un mois après ; tant qu'elle ne l'est pas,
// elle peut être annulée. Si elle est refusée, le motif s'affiche ici et une nouvelle demande
// reste possible.

const longDate = (value) => new Date(value).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })
export default function AccountDeletionRequest({ user, showToast }) {
  const [request, setRequest] = useState(undefined)
  const [asking, setAsking] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    supabase.from('account_deletion_requests').select('requested_at, reason, status, decided_at, decision_reason').eq('user_id', user.id).maybeSingle()
      .then(({ data }) => setRequest(data || null))
  }, [user.id])

  const submit = async () => {
    setBusy(true)
    // Après un refus, la nouvelle demande remplace l'ancienne (le refus reste au registre de l'administration).
    if (request && !isPending(request)) {
      const { error: clearError } = await supabase.from('account_deletion_requests').delete().eq('user_id', user.id)
      if (clearError) { setBusy(false); showToast('❌ ' + clearError.message); return }
    }
    const { data, error } = await supabase.from('account_deletion_requests')
      .insert({ user_id: user.id, reason: reason.trim().slice(0, 500) }).select('requested_at, reason, status, decided_at, decision_reason').single()
    setBusy(false)
    if (error) { showToast('❌ ' + error.message); return }
    setRequest(data); setAsking(false); setReason('')
    showToast('Demande de suppression envoyée')
  }

  const cancel = async () => {
    setBusy(true)
    const { error } = await supabase.from('account_deletion_requests').delete().eq('user_id', user.id)
    setBusy(false)
    if (error) { showToast('❌ ' + error.message); return }
    setRequest(null)
    showToast('Demande de suppression annulée')
  }

  if (request === undefined) return null

  return (
    <div style={{ marginTop: 24, paddingTop: 16, borderTop: '1px solid ' + C.border }}>
      <div style={{ fontSize: 13, color: C.muted, marginBottom: 8 }}>Mes données personnelles</div>
      <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.5, marginBottom: 10 }}>
        Comment tes données sont utilisées : <a href="/legal/confidentialite.html" target="_blank" rel="noopener noreferrer" style={{ color: C.accentGlow }}>politique de confidentialité</a>.
      </div>
      {isPending(request) ? (
        <div role="status" style={{ background: C.gold + '15', border: '1px solid ' + C.gold + '50', borderRadius: 10, padding: 12, fontSize: 13, lineHeight: 1.5 }}>
          Suppression demandée le {longDate(request.requested_at)}. Ton compte et tes données seront effacés par l'administration au plus tard le {longDate(deletionDeadline(request.requested_at))}.
          <button onClick={cancel} disabled={busy}
            style={{ display: 'block', marginTop: 8, background: 'none', border: 'none', padding: 0, color: C.accentGlow, fontSize: 13, cursor: 'pointer' }}>Annuler ma demande</button>
        </div>
      ) : request && !asking ? (
        <div role="status" style={{ background: C.surface, border: '1px solid ' + C.border, borderRadius: 10, padding: 12, fontSize: 13, lineHeight: 1.5 }}>
          <div style={{ fontWeight: 600, marginBottom: 4 }}>Ta demande de suppression du {longDate(request.requested_at)} a été refusée le {longDate(request.decided_at)}.</div>
          <div><span style={{ color: C.muted }}>Motif : </span>{request.decision_reason}</div>
          <div style={{ color: C.muted, marginTop: 6 }}>
            Si tu n'es pas d'accord, tu peux introduire une réclamation auprès de la CNIL : <a href={CNIL_URL} target="_blank" rel="noopener noreferrer" style={{ color: C.accentGlow }}>cnil.fr/plaintes</a>.
          </div>
          <button onClick={() => setAsking(true)}
            style={{ display: 'block', marginTop: 8, background: 'none', border: 'none', padding: 0, color: C.accentGlow, fontSize: 13, cursor: 'pointer' }}>Faire une nouvelle demande</button>
        </div>
      ) : asking ? (
        <div role="dialog" aria-label="Demander la suppression du compte" style={{ background: C.red + '10', border: '1px solid ' + C.red + '40', borderRadius: 10, padding: 12 }}>
          <div style={{ fontSize: 13, lineHeight: 1.5, marginBottom: 10 }}>
            Ton profil, tes mesures, tes séances validées et tes messages seront définitivement effacés, et tu quitteras tes équipes. La suppression est faite par l'administration de TxT Tracker, en général sous quelques jours et au plus tard sous un mois.
          </div>
          <textarea value={reason} onChange={e => setReason(e.target.value)} maxLength={500} rows={2} placeholder="Une raison ? (facultatif)" aria-label="Raison de la suppression"
            style={{ width: '100%', background: C.surface, border: '1px solid ' + C.border, borderRadius: 8, padding: '8px 10px', color: C.text, fontSize: 13, outline: 'none', resize: 'vertical', fontFamily: 'inherit', boxSizing: 'border-box', marginBottom: 10 }} />
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={() => setAsking(false)} style={{ flex: 1, padding: 10, borderRadius: 8, border: '1px solid ' + C.border, background: 'transparent', color: C.muted, fontSize: 13, cursor: 'pointer' }}>Annuler</button>
            <button onClick={submit} disabled={busy} style={{ flex: 1, padding: 10, borderRadius: 8, border: 'none', background: C.red, color: '#fff', fontWeight: 600, fontSize: 13, cursor: 'pointer' }}>Confirmer la demande</button>
          </div>
        </div>
      ) : (
        <button onClick={() => setAsking(true)}
          style={{ width: '100%', padding: 11, borderRadius: 10, border: '1px solid ' + C.red + '50', background: 'transparent', color: C.red, fontSize: 13, cursor: 'pointer' }}>
          Demander la suppression de mon compte
        </button>
      )}
    </div>
  )
}
