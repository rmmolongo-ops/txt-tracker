// Rendu React direct (sans Testing Library) : act() est nécessaire autour de root.render.
/* eslint-disable testing-library/no-unnecessary-act */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import AccountDeletionRequest from './AccountDeletionRequest'

// Demande enregistrée en base pour l'utilisateur (null : aucune).
let mockRequest = null
const mockCalls = []
jest.mock('../lib/supabase', () => ({
  supabase: {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: mockRequest }) }) }),
      delete: () => ({ eq: () => { mockCalls.push('delete'); return Promise.resolve({ error: null }) } }),
      insert: (row) => {
        mockCalls.push('insert')
        return { select: () => ({ single: () => Promise.resolve({ data: { ...row, requested_at: '2026-12-03T10:00:00Z', status: 'en_attente' }, error: null }) }) }
      },
    }),
  },
}))

let container, root
beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  mockCalls.length = 0
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const render = async () => { await act(async () => { root.render(<AccountDeletionRequest user={{ id: 'u1' }} showToast={() => {}} />) }) }
const buttonWithText = (txt) => [...container.querySelectorAll('button')].find(b => b.textContent.includes(txt))

test('demande en attente : la date limite de réponse (un mois) est affichée', async () => {
  mockRequest = { requested_at: '2026-12-03T10:00:00Z', status: 'en_attente' }
  await render()
  expect(container.textContent).toContain('au plus tard le 3 janvier 2027')
  expect(buttonWithText('Annuler ma demande')).toBeDefined()
})

test('demande refusée : motif, droit de saisir la CNIL, puis nouvelle demande qui remplace la précédente', async () => {
  mockRequest = { requested_at: '2026-11-10T10:00:00Z', status: 'refusee', decided_at: '2026-11-20T10:00:00Z', decision_reason: 'Obligation comptable de conservation' }
  await render()
  expect(container.textContent).toContain('a été refusée le 20 novembre 2026')
  expect(container.textContent).toContain('Obligation comptable de conservation')
  expect(container.querySelector('a[href="https://www.cnil.fr/fr/plaintes"]')).not.toBeNull()
  expect(buttonWithText('Annuler ma demande')).toBeUndefined()

  await act(async () => { buttonWithText('Faire une nouvelle demande').click() })
  await act(async () => { buttonWithText('Confirmer la demande').click() })
  expect(mockCalls).toEqual(['delete', 'insert'])
  expect(container.textContent).toContain('Suppression demandée le 3 décembre 2026')
})
