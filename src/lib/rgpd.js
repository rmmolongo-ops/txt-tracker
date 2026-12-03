// Droit à l'effacement (RGPD, art. 12.3) : réponse dans le mois qui suit la demande.

// Même jour du mois suivant ; si ce jour n'existe pas (31 janvier → février), dernier jour du mois.
export const deletionDeadline = (requestedAt) => {
  const d = new Date(requestedAt)
  const target = new Date(d.getFullYear(), d.getMonth() + 1, 1, d.getHours(), d.getMinutes(), d.getSeconds())
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate()
  target.setDate(Math.min(d.getDate(), lastDay))
  return target
}

// Jours restants avant l'échéance (négatif : en retard), comptés en jours calendaires.
export const daysLeft = (deadline, now = new Date()) => {
  const startOfDay = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate())
  return Math.round((startOfDay(deadline) - startOfDay(now)) / 86400000)
}

export const isPending = (request) => !!request && (request.status || 'en_attente') === 'en_attente'

export const CNIL_URL = 'https://www.cnil.fr/fr/plaintes'
