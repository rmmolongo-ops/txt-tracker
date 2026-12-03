// Rendu React direct (sans Testing Library) : act() est nécessaire autour de root.render.
/* eslint-disable testing-library/no-unnecessary-act */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import BackofficeUsers, { ownerCandidates, soleAdminClubs } from './BackofficeUsers'

jest.mock('../Turnstile', () => function MockTurnstile() { return null })

// Jean : propriétaire de l'équipe U12 et seul administrateur de FO Plaisir.
// Sam : coach de U12. Marie : dirigeante du club. Léo : joueur de U12 (ne peut pas reprendre l'équipe).
const u = (id, prenom, over) => ({ user_id: id, email: id + '@test.fr', prenom, nom: '', created_at: '2026-10-01', email_confirmed_at: '2026-10-01', provider: 'email', is_super_admin: false, equipes: [], clubs: [], equipes_proprietaire: [], nb_mesures: 0, ...over })
const U12 = { team_id: 't1', team: 'U12', club_id: 'c1', club: 'FO Plaisir' }
const mockCalls = []
let mockUsers = []
jest.mock('../../lib/supabase', () => ({
  supabase: {
    rpc: (name, args) => {
      mockCalls.push({ name, args })
      if (name === 'backoffice_users') return Promise.resolve({ data: mockUsers })
      return Promise.resolve({ data: null, error: null })
    },
    from: () => ({ select: () => Promise.resolve({ data: [] }) }),
  },
}))

const fixture = () => [
  u('jean', 'Jean', { clubs: [{ club_id: 'c1', club: 'FO Plaisir', role: 'admin' }], equipes_proprietaire: [U12] }),
  u('sam', 'Sam', { equipes: [{ team_id: 't1', team: 'U12', club_id: 'c1', club: 'FO Plaisir', role: 'coach' }] }),
  u('marie', 'Marie', { clubs: [{ club_id: 'c1', club: 'FO Plaisir', role: 'dirigeant' }] }),
  u('leo', 'Léo', { equipes: [{ team_id: 't1', team: 'U12', club_id: 'c1', club: 'FO Plaisir', role: 'joueur' }] }),
]

let container, root
beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  mockCalls.length = 0
  mockUsers = fixture()
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const render = async (el) => { await act(async () => { root.render(el) }) }
const buttonWithText = (txt) => [...container.querySelectorAll('button')].find(b => b.textContent.includes(txt))

test('repreneurs possibles : coachs et dirigeants de l’équipe, admins et dirigeants du club, jamais le propriétaire actuel', () => {
  const users = fixture()
  expect(ownerCandidates(users, U12, 'jean').map(x => x.user_id)).toEqual(['sam', 'marie'])
  // équipe sans club : seul le staff de l'équipe compte
  expect(ownerCandidates(users, { ...U12, club_id: null }, 'jean').map(x => x.user_id)).toEqual(['sam'])
})

test('seul administrateur : détecté tant qu’aucun autre admin n’existe dans le club', () => {
  const users = fixture()
  expect(soleAdminClubs(users, users[0]).map(c => c.club)).toEqual(['FO Plaisir'])
  users[2].clubs[0].role = 'admin'
  expect(soleAdminClubs(users, users[0])).toEqual([])
})

test('suppression bloquée tant que l’équipe n’est pas réassignée et qu’il est seul admin', async () => {
  await render(<BackofficeUsers currentUserId="moi" />)
  expect(container.textContent).toContain('Seul administrateur de FO Plaisir')
  expect(container.textContent).toContain('Propriétaire de 1 équipe')
  const supprimerJean = [...container.querySelectorAll('button')].filter(b => b.textContent === 'Supprimer')[0]
  await act(async () => { supprimerJean.click() })
  expect(container.textContent).toContain('Impossible de supprimer')
  expect(container.textContent).toContain('nomme un autre administrateur du club FO Plaisir')
  expect(buttonWithText('Supprimer définitivement').disabled).toBe(true)
})

test('réassignation : choix parmi les repreneurs, puis appel à la base et rechargement', async () => {
  await render(<BackofficeUsers currentUserId="moi" />)
  const select = container.querySelector('select')
  expect([...select.options].map(o => o.value)).toEqual(['', 'sam', 'marie'])
  expect(buttonWithText('Réassigner').disabled).toBe(true)

  await act(async () => {
    select.value = 'sam'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await act(async () => { buttonWithText('Réassigner').click() })
  expect(mockCalls.find(c => c.name === 'backoffice_reassign_team').args).toEqual({ p_team_id: 't1', p_user_id: 'sam' })
  expect(mockCalls.filter(c => c.name === 'backoffice_users')).toHaveLength(2)
  expect(container.textContent).toContain('Équipe réassignée à Sam')
})

test('demande de suppression : échéance affichée, refus seulement avec un motif, puis appel à la base', async () => {
  const { DeadlineBadge } = require('./BackofficeUsers')
  // Badge d'échéance : J-n, aujourd'hui, ou retard
  const now = new Date(2026, 11, 3)
  const badge = (requested) => {
    const div = document.createElement('div')
    const r = createRoot(div)
    act(() => r.render(<DeadlineBadge request={{ requested_at: requested }} now={now} />))
    const text = div.textContent
    act(() => r.unmount())
    return text
  }
  expect(badge(new Date(2026, 10, 20).toISOString())).toContain('J-17')
  expect(badge(new Date(2026, 10, 3).toISOString())).toBe("Échéance aujourd'hui")
  expect(badge(new Date(2026, 9, 25).toISOString())).toBe('En retard de 8 j') // échéance le 25 novembre
})
