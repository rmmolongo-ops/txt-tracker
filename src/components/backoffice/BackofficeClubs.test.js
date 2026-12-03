// Rendu React direct (sans Testing Library) : act() est nécessaire autour de root.render.
/* eslint-disable testing-library/no-unnecessary-act */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import BackofficeClubs, { inviteStatus, inviteMessage, onboardingSteps } from './BackofficeClubs'

const inOneDay = new Date(Date.now() + 20 * 3600 * 1000).toISOString()
const yesterday = new Date(Date.now() - 24 * 3600 * 1000).toISOString()

// Fonctions simples (pas jest.fn) : la config CRA remet les mocks à zéro entre les tests.
const mockCalls = []
let mockClubs = []
let mockCreateError = null
jest.mock('../../lib/supabase', () => ({
  supabase: {
    rpc: (name, args) => {
      mockCalls.push({ name, args })
      if (name === 'backoffice_clubs') return Promise.resolve({ data: mockClubs })
      if (name === 'backoffice_create_club') {
        if (mockCreateError) return Promise.resolve({ data: null, error: { message: mockCreateError } })
        return Promise.resolve({ data: { club_id: 'c-new', code: 'CODE123' }, error: null })
      }
      if (name === 'backoffice_renew_club_admin_invite') return Promise.resolve({ data: 'CODE456', error: null })
      return Promise.resolve({ data: null })
    },
    from: (table) => ({
      update: (changes) => ({
        eq: (col, id) => ({
          select: () => { mockCalls.push({ name: 'update', args: { table, id, changes } }); return Promise.resolve({ data: [{ id }], error: null }) },
        }),
      }),
      delete: () => ({
        eq: (col, id) => ({
          select: () => { mockCalls.push({ name: 'delete', args: { table, id } }); return Promise.resolve({ data: [{ id }], error: null }) },
        }),
      }),
    }),
  },
}))

const club = (over) => ({ id: 'c1', name: 'FO Plaisir', responsable: 'Jean Dupont', created_at: '2026-11-01T10:00:00Z', admins: [], invitation: null, teams: [], ...over })

let container, root
beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  mockCalls.length = 0
  mockCreateError = null
  mockClubs = []
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const render = async (el) => { await act(async () => { root.render(el) }) }
const buttonWithText = (txt) => [...container.querySelectorAll('button')].find(b => b.textContent.includes(txt))
const typeIn = async (input, value) => {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
  await act(async () => { setter.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })) })
}

test('état du lien administrateur : inscrit, en attente, utilisé, expiré, aucun', () => {
  expect(inviteStatus(club({ admins: ['Jean Dupont'] }))).toBe('admin')
  expect(inviteStatus(club({ invitation: { code: 'X', expires_at: inOneDay } }))).toBe('attente')
  expect(inviteStatus(club({ invitation: { code: null, used_at: yesterday, expires_at: inOneDay } }))).toBe('utilise')
  expect(inviteStatus(club({ invitation: { code: null, expires_at: yesterday } }))).toBe('expire')
  expect(inviteStatus(club())).toBe('aucun')
})

test('le message à envoyer nomme le responsable, le club, le lien et ses limites', () => {
  const msg = inviteMessage(club(), 'ABC')
  expect(msg).toContain('Bonjour Jean Dupont')
  expect(msg).toContain('FO Plaisir')
  expect(msg).toContain('/?club_invite=ABC')
  expect(msg).toContain('24 heures')
})

test('création : nom et responsable obligatoires, puis le lien administrateur est affiché', async () => {
  await render(<BackofficeClubs />)
  expect(container.textContent).toContain('Aucun club pour le moment')
  const submit = () => buttonWithText('Créer le club')
  expect(submit().disabled).toBe(true)

  const [nameInput, respInput] = container.querySelectorAll('form input')
  await typeIn(nameInput, '  AS Meudon ')
  expect(submit().disabled).toBe(true) // responsable manquant
  await typeIn(respInput, 'Marie Martin')
  await act(async () => { submit().click() })

  expect(mockCalls.find(c => c.name === 'backoffice_create_club').args).toEqual({ p_name: 'AS Meudon', p_responsable: 'Marie Martin' })
  expect(container.textContent).toContain('Club « AS Meudon » créé. Envoie ce lien à Marie Martin')
  expect(container.querySelector('input[readonly]').value).toContain('/?club_invite=CODE123')
  expect(nameInput.value).toBe('') // formulaire vidé
  // la liste est rechargée après la création
  expect(mockCalls.filter(c => c.name === 'backoffice_clubs')).toHaveLength(2)
})

test('création refusée par la base (nom déjà pris) : message affiché, formulaire conservé', async () => {
  mockCreateError = 'Un club porte déjà ce nom : FO Plaisir'
  await render(<BackofficeClubs />)
  const [nameInput, respInput] = container.querySelectorAll('form input')
  await typeIn(nameInput, 'FO Plaisir')
  await typeIn(respInput, 'Jean Dupont')
  await act(async () => { buttonWithText('Créer le club').click() })
  expect(container.querySelector('[role="alert"]').textContent).toContain('Un club porte déjà ce nom')
  expect(nameInput.value).toBe('FO Plaisir')
})

test('liste : suivi par club et nouveau lien quand le précédent a expiré', async () => {
  mockClubs = [
    club({ id: 'c1', name: 'FO Plaisir', admins: ['Jean Dupont'] }),
    club({ id: 'c2', name: 'AS Meudon', responsable: 'Marie Martin', invitation: { code: 'PENDING', created_at: yesterday, expires_at: inOneDay } }),
    club({ id: 'c3', name: 'US Ivry', responsable: 'Paul Durand', invitation: { code: null, created_at: yesterday, expires_at: yesterday } }),
    { id: null, name: 'Sans club', admins: [], teams: [{ id: 't9' }] }, // pseudo-club : pas dans cette liste
  ]
  await render(<BackofficeClubs />)
  expect(container.textContent).toContain('Clubs (3)')
  expect(buttonWithText('En démarrage (3)')).toBeDefined() // aucun n'a encore d'équipe
  expect(container.textContent).not.toContain('Sans club')
  expect(container.textContent).toContain('Administrateur inscrit')
  expect(container.textContent).toContain('Invitation en attente')
  expect(container.textContent).toContain('Lien expiré')
  // le lien encore valide est affiché, pas celui qui a expiré
  const links = [...container.querySelectorAll('input[readonly]')].map(i => i.value)
  expect(links).toHaveLength(1)
  expect(links[0]).toContain('club_invite=PENDING')

  await act(async () => { buttonWithText('Générer un nouveau lien').click() })
  expect(mockCalls.filter(c => c.name === 'backoffice_renew_club_admin_invite').map(c => c.args)).toEqual([{ p_club_id: 'c2' }])
})

test('suppression : seulement un club sans équipe, après confirmation', async () => {
  mockClubs = [
    club({ id: 'c1', name: 'FO Plaisir', teams: [{ id: 't1' }] }),
    club({ id: 'c2', name: 'Club Erreur', responsable: 'Paul Durand' }),
  ]
  await render(<BackofficeClubs />)
  const deleteButtons = () => [...container.querySelectorAll('button')].filter(b => b.textContent === 'Supprimer le club')
  expect(deleteButtons()).toHaveLength(1) // pas sur FO Plaisir, qui a une équipe

  await act(async () => { deleteButtons()[0].click() })
  expect(mockCalls.some(c => c.name === 'delete')).toBe(false)
  expect(container.textContent).toContain('irréversible')

  await act(async () => { buttonWithText('Supprimer définitivement').click() })
  expect(mockCalls.filter(c => c.name === 'delete').map(c => c.args)).toEqual([{ table: 'clubs', id: 'c2' }])
  expect(container.textContent).not.toContain('Club Erreur')
  expect(container.textContent).toContain('FO Plaisir')
})

const team = (over) => ({ id: 't1', name: 'U12', staff: [], joueurs: 0, sans_compte: 0, evenements_30j: 0, mesures_30j: 0, ...over })

test('démarrage : étapes déduites des données du club', () => {
  const done = (c) => onboardingSteps(c).filter(s => s.done).map(s => s.id)
  expect(done(club())).toEqual([])
  expect(done(club({ admins: ['Jean'], teams: [team()] }))).toEqual(['admin', 'equipe'])
  expect(done(club({ admins: ['Jean'], teams: [team({ staff: [{ nom: 'Sam', role: 'coach' }], sans_compte: 3 })] }))).toEqual(['admin', 'equipe', 'coach', 'joueurs'])
  expect(done(club({ admins: ['Jean'], teams: [team({ staff: [{ nom: 'Sam', role: 'coach' }], joueurs: 12, evenements_30j: 4 })] }))).toHaveLength(5)
})

test('démarrage : prochaine étape affichée, et filtre en démarrage / lancés', async () => {
  const lance = team({ staff: [{ nom: 'Sam', role: 'coach' }], joueurs: 12, evenements_30j: 4 })
  mockClubs = [
    club({ id: 'c1', name: 'FO Plaisir', admins: ['Jean Dupont'], teams: [lance] }),
    club({ id: 'c2', name: 'AS Meudon', admins: ['Marie Martin'], teams: [team({ id: 't2' })] }),
  ]
  await render(<BackofficeClubs />)
  expect(container.textContent).toContain('5/5 étapes · Club lancé')
  expect(container.textContent).toContain('2/5 étapes · Prochaine étape : Il faut inviter au moins un coach ou dirigeant')

  await act(async () => { buttonWithText('En démarrage (1)').click() })
  expect(container.textContent).toContain('AS Meudon')
  expect(container.textContent).not.toContain('FO Plaisir')
  await act(async () => { buttonWithText('Lancés (1)').click() })
  expect(container.textContent).toContain('FO Plaisir')
  expect(container.textContent).not.toContain('AS Meudon')
})

test('modifier le nom et le responsable d’un club', async () => {
  mockClubs = [club({ id: 'c1', name: 'FO Plaisir' }), club({ id: 'c2', name: 'AS Meudon', responsable: 'Marie Martin' })]
  await render(<BackofficeClubs />)
  await act(async () => { container.querySelector('[aria-label="Modifier le club AS Meudon"]').click() })
  const form = container.querySelector('form[aria-label="Modifier le club AS Meudon"]')
  const [nameInput, respInput] = form.querySelectorAll('input')
  const save = () => [...form.querySelectorAll('button')].find(b => b.textContent === 'Enregistrer')
  expect(save().disabled).toBe(true) // rien de changé

  // Nom déjà pris par un autre club : refusé sans appeler la base
  await typeIn(nameInput, 'fo plaisir')
  await act(async () => { save().click() })
  expect(form.textContent).toContain('Un club porte déjà ce nom')
  expect(mockCalls.some(c => c.name === 'update')).toBe(false)

  await typeIn(nameInput, 'AS Meudon Football')
  await typeIn(respInput, 'Marie Martin-Durand')
  await act(async () => { save().click() })
  expect(mockCalls.find(c => c.name === 'update').args).toEqual({ table: 'clubs', id: 'c2', changes: { name: 'AS Meudon Football', responsable: 'Marie Martin-Durand' } })
  expect(container.querySelector('form[aria-label^="Modifier le club"]')).toBeNull() // formulaire refermé
  expect(container.textContent).toContain('AS Meudon Football')
  expect(container.textContent).toContain('Responsable : Marie Martin-Durand')
})

test('recherche par club ou par responsable', async () => {
  mockClubs = [club({ id: 'c1', name: 'FO Plaisir' }), club({ id: 'c2', name: 'AS Meudon', responsable: 'Marie Martin' })]
  await render(<BackofficeClubs />)
  await typeIn(container.querySelector('input[type="search"]'), 'marie')
  expect(container.textContent).toContain('AS Meudon')
  expect(container.textContent).not.toContain('FO Plaisir')
})

test('membres du club : nommer un administrateur, et le dernier ne peut être ni rétrogradé ni retiré', async () => {
  mockClubs = [club({
    id: 'c1', admins: ['Jean Dupont'],
    membres: [{ user_id: 'u1', nom: 'Jean Dupont', role: 'admin' }, { user_id: 'u2', nom: 'Sam D', role: 'coach' }],
  })]
  await render(<BackofficeClubs />)
  expect(container.textContent).toContain('Membres du club (2)')
  expect(container.textContent).toContain('Seul administrateur du club')
  expect(buttonWithText('Passer dirigeant').disabled).toBe(true)
  const retirer = () => [...container.querySelectorAll('button')].filter(b => b.textContent === 'Retirer du club')
  expect(retirer()[0].disabled).toBe(true) // Jean, seul admin
  expect(retirer()[1].disabled).toBe(false) // Sam

  await act(async () => { buttonWithText('Nommer administrateur').click() })
  expect(mockCalls.find(c => c.name === 'backoffice_set_club_member_role').args).toEqual({ p_club_id: 'c1', p_user_id: 'u2', p_role: 'admin' })
})

test('membres du club : retirer demande une confirmation', async () => {
  mockClubs = [club({
    id: 'c1', admins: ['Jean Dupont', 'Marie Martin'],
    membres: [{ user_id: 'u1', nom: 'Jean Dupont', role: 'admin' }, { user_id: 'u3', nom: 'Marie Martin', role: 'admin' }],
  })]
  await render(<BackofficeClubs />)
  expect(container.textContent).not.toContain('Seul administrateur du club')
  const retirerJean = [...container.querySelectorAll('button')].find(b => b.textContent === 'Retirer du club')
  await act(async () => { retirerJean.click() })
  expect(mockCalls.some(c => c.name === 'backoffice_set_club_member_role')).toBe(false)
  await act(async () => { [...container.querySelectorAll('button')].find(b => b.textContent === 'Retirer').click() })
  expect(mockCalls.find(c => c.name === 'backoffice_set_club_member_role').args).toEqual({ p_club_id: 'c1', p_user_id: 'u1', p_role: null })
})

test('équipes sans club : rattachement à un club après confirmation', async () => {
  mockClubs = [
    club({ id: 'c1', name: 'FO Plaisir' }),
    club({ id: 'c2', name: 'AS Meudon' }),
    { id: null, name: 'Sans club', admins: [], membres: [], teams: [{ id: 't9', name: 'Seniors', joueurs: 14, sans_compte: 0, staff: [{ nom: 'Sam D', role: 'coach' }] }] },
  ]
  await render(<BackofficeClubs />)
  expect(container.textContent).toContain('Équipes sans club (1)')
  expect(container.textContent).toContain('Seniors')
  expect(container.textContent).toContain('Clubs (2)') // le pseudo-club n'est pas compté

  const select = container.querySelector('select#club-equipe-t9')
  expect([...select.options].map(o => o.textContent)).toEqual(['Choisir un club…', 'FO Plaisir', 'AS Meudon'])
  await act(async () => { select.value = 'c2'; select.dispatchEvent(new Event('change', { bubbles: true })) })
  await act(async () => { buttonWithText('Rattacher').click() })
  expect(mockCalls.some(c => c.name === 'backoffice_move_team')).toBe(false) // pas sans confirmation
  expect(container.textContent).toContain('Les administrateurs et dirigeants de AS Meudon pourront gérer l\'équipe')

  await act(async () => { buttonWithText('Confirmer').click() })
  expect(mockCalls.find(c => c.name === 'backoffice_move_team').args).toEqual({ p_team_id: 't9', p_club_id: 'c2' })
  expect(mockCalls.filter(c => c.name === 'backoffice_clubs')).toHaveLength(2) // liste rechargée
})

test('déplacer une équipe : le club actuel n’est pas proposé et la confirmation nomme les deux clubs', async () => {
  mockClubs = [
    club({ id: 'c1', name: 'FO Plaisir', teams: [{ id: 't1', name: 'U12', joueurs: 10, staff: [] }] }),
    club({ id: 'c2', name: 'AS Meudon' }),
  ]
  await render(<BackofficeClubs />)
  expect(container.textContent).not.toContain('Équipes sans club')
  expect(container.textContent).toContain('Équipes du club (1)')
  expect(container.querySelector('select#club-equipe-t1')).toBeNull() // replié : rien de rendu
  await act(async () => {
    const details = [...container.querySelectorAll('details')].find(d => d.textContent.includes('Équipes du club'))
    details.open = true
    details.dispatchEvent(new Event('toggle'))
  })
  const select = container.querySelector('select#club-equipe-t1')
  expect([...select.options].map(o => o.value)).toEqual(['', 'c2'])
  await act(async () => { select.value = 'c2'; select.dispatchEvent(new Event('change', { bubbles: true })) })
  await act(async () => { buttonWithText('Déplacer').click() })
  expect(container.textContent).toContain('ceux de FO Plaisir n\'y auront plus accès')
  await act(async () => { buttonWithText('Confirmer').click() })
  expect(mockCalls.find(c => c.name === 'backoffice_move_team').args).toEqual({ p_team_id: 't1', p_club_id: 'c2' })
})
