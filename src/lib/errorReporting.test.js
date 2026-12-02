import { reportError, resetErrorReporting } from './errorReporting'

// Fonctions simples (pas jest.fn) : la config CRA remet les mocks à zéro entre les tests.
const mockInserts = []
let mockSession = { user: { id: 'u1' } }
jest.mock('./supabase', () => ({
  supabase: {
    auth: { getSession: () => Promise.resolve({ data: { session: mockSession } }) },
    from: () => ({ insert: (row) => { mockInserts.push(row); return Promise.resolve({ error: null }) } }),
  },
}))

beforeEach(() => { mockInserts.length = 0; mockSession = { user: { id: 'u1' } }; resetErrorReporting() })

test("enregistre l'erreur avec sa source, tronquée à la taille autorisée", async () => {
  const long = new Error('x'.repeat(800))
  await expect(reportError(long, 'ecran')).resolves.toBe(true)
  expect(mockInserts).toHaveLength(1)
  expect(mockInserts[0].message).toHaveLength(500)
  expect(mockInserts[0].source).toBe('ecran')
})

test('une même erreur n’est signalée qu’une fois par session', async () => {
  await reportError(new Error('doublon'))
  await reportError(new Error('doublon'))
  expect(mockInserts).toHaveLength(1)
})

test('au plus 10 erreurs par session, pour ne pas inonder le journal', async () => {
  for (let i = 0; i < 15; i++) await reportError(new Error('erreur ' + i))
  expect(mockInserts).toHaveLength(10)
})

test('les erreurs des extensions du navigateur (ex : MetaMask) sont ignorées', async () => {
  const metamask = new Error('Failed to connect to MetaMask')
  metamask.stack = 'i: Failed to connect to MetaMask\n    at Object.connect (chrome-extension://nkbihfbeogaeaoehlefnkodbefgpgknn/scripts/inpage.js:9:6166)'
  await expect(reportError(metamask, 'promesse')).resolves.toBe(false)
  await expect(reportError('Script error.', 'window.error', 'moz-extension://abc/content.js')).resolves.toBe(false)
  expect(mockInserts).toHaveLength(0)
  // Une vraie erreur de l'appli passe toujours.
  const appError = new Error('Cannot read properties of undefined')
  appError.stack = 'TypeError: Cannot read properties of undefined\n    at App (https://www.txt-tracker.app/static/js/main.js:2:1234)'
  await expect(reportError(appError, 'promesse')).resolves.toBe(true)
  expect(mockInserts).toHaveLength(1)
})

test('rien n’est envoyé sans utilisateur connecté', async () => {
  mockSession = null
  await expect(reportError(new Error('page connexion'))).resolves.toBe(false)
  expect(mockInserts).toHaveLength(0)
})
