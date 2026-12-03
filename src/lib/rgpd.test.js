import { deletionDeadline, daysLeft, isPending } from './rgpd'

test('échéance : un mois après la demande, ramenée au dernier jour du mois si besoin', () => {
  expect(deletionDeadline(new Date(2026, 11, 3, 10)).toDateString()).toBe(new Date(2027, 0, 3).toDateString())
  expect(deletionDeadline(new Date(2027, 0, 31, 10)).toDateString()).toBe(new Date(2027, 1, 28).toDateString())
  expect(deletionDeadline(new Date(2028, 0, 31, 10)).toDateString()).toBe(new Date(2028, 1, 29).toDateString()) // bissextile
})

test('jours restants : positif avant, 0 le jour même, négatif en retard', () => {
  const deadline = new Date(2026, 11, 10)
  expect(daysLeft(deadline, new Date(2026, 11, 3, 23))).toBe(7)
  expect(daysLeft(deadline, new Date(2026, 11, 10, 8))).toBe(0)
  expect(daysLeft(deadline, new Date(2026, 11, 12))).toBe(-2)
})

test('une demande sans statut (ancienne) est en attente', () => {
  expect(isPending({ requested_at: 'x' })).toBe(true)
  expect(isPending({ status: 'refusee' })).toBe(false)
  expect(isPending(null)).toBe(false)
})
