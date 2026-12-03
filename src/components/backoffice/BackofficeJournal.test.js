// Rendu React direct (sans Testing Library) : act() est nécessaire autour de root.render.
/* eslint-disable testing-library/no-unnecessary-act */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import BackofficeJournal, { describe as describeEntry } from './BackofficeJournal'

const mockJournal = [
  { id: 2, created_at: '2026-12-03T10:00:00Z', actor_email: 'super@test.fr', action: 'role_club_modifie', cible: 'Sam D — FO Plaisir', details: { avant: 'coach', apres: 'admin' } },
  { id: 1, created_at: '2026-12-02T10:00:00Z', actor_email: 'super@test.fr', action: 'compte_supprime', cible: 'leo@test.fr', details: { a_la_demande: true } },
]
const mockRegistre = [
  { id: 1, email: 'leo@test.fr', demande_le: '2026-11-01T10:00:00Z', traite_le: '2026-12-15T10:00:00Z', issue: 'compte_supprime', motif: null, traite_par: 'super@test.fr' },
]
jest.mock('../../lib/supabase', () => ({
  supabase: {
    from: (table) => ({
      select: () => ({
        order: () => ({
          limit: () => Promise.resolve(table === 'admin_journal'
            ? { data: mockJournal, count: 2, error: null }
            : { data: mockRegistre, error: null }),
        }),
      }),
    }),
  },
}))

let container, root
beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const buttonWithText = (txt) => [...container.querySelectorAll('button')].find(b => b.textContent.includes(txt))

test('libellés lisibles, et action inconnue affichée telle quelle', () => {
  expect(describeEntry(mockJournal[0])).toEqual({ label: 'Rôle de club modifié', cat: 'clubs', details: 'coach → administrateur' })
  expect(describeEntry({ action: 'nouvelle_action', details: {} }).label).toBe('nouvelle_action')
})

test('journal : actions avec leur auteur, filtre par catégorie, puis registre RGPD avec le délai de traitement', async () => {
  await act(async () => { root.render(<BackofficeJournal />) })
  expect(container.textContent).toContain('Actions du super admin (2)')
  expect(container.textContent).toContain('Sam D — FO Plaisir')
  expect(container.textContent).toContain('par super@test.fr')

  await act(async () => { buttonWithText('Comptes et RGPD (1)').click() })
  expect(container.textContent).toContain('leo@test.fr')
  expect(container.textContent).not.toContain('Sam D')

  await act(async () => { buttonWithText('Registre RGPD').click() })
  expect(container.textContent).toContain('Registre des demandes de suppression (1)')
  expect(container.textContent).toContain('44 j') // traité hors délai : signalé en rouge
  expect(container.textContent).toContain('Compte supprimé')
})
