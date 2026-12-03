// Rendu React direct (sans Testing Library) : act() est nécessaire autour de root.render.
/* eslint-disable testing-library/no-unnecessary-act */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import BackofficeErrors from './BackofficeErrors'

// La base contient 1 250 erreurs ; la requête n'en renvoie que les plus récentes (ici 2).
let mockSelectArgs = null
jest.mock('../../lib/supabase', () => ({
  supabase: {
    rpc: () => Promise.resolve({ data: [] }),
    from: () => ({
      select: (...args) => {
        mockSelectArgs = args
        return {
          order: () => ({
            limit: () => Promise.resolve({
              data: [
                { id: 'e1', message: 'Boom', source: 'ecran', created_at: '2026-12-01T10:00:00Z' },
                { id: 'e2', message: 'Paf', source: 'promesse', created_at: '2026-12-01T09:00:00Z' },
              ],
              count: 1250,
              error: null,
            }),
          }),
        }
      },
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

test('erreurs : le titre donne le vrai total, et la page signale que seules les plus récentes sont affichées', async () => {
  await act(async () => { root.render(<BackofficeErrors />) })
  expect(mockSelectArgs[1]).toEqual({ count: 'exact' })
  expect(container.textContent).toContain("Erreurs de l'appli (1250)")
  expect(container.textContent).toContain('Seules les 2 plus récentes sont affichées')
})
