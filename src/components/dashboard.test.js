// Rendu React direct (sans Testing Library) : act() est nécessaire autour de root.render.
/* eslint-disable testing-library/no-unnecessary-act */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import DashboardCoach from './DashboardCoach'
import DashboardJoueur from './DashboardJoueur'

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

const render = async (el) => { await act(async () => { root.render(el) }) }
const buttons = () => [...container.querySelectorAll('button')]
const buttonWithText = (txt) => buttons().find(b => b.textContent.includes(txt))
const typeIn = async (input, value) => {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
  await act(async () => { setter.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })) })
}

describe('DashboardCoach : saisie d’un match', () => {
  const team = { id: 't1', name: 'U12 B', color: '#3b82f6' }
  const match = { id: 'd1', team_id: 't1', date: '2026-09-20', type: 'match', label: 'Match vs Meudon', icon: '🏆', color: '#eab308', blocs: [], buts: {}, presents: [] }
  const coachRosterData = [
    { user_id: 'u1', prenom: 'Ralph', role: 'coach' }, // pas dans la liste des joueurs du match
    { user_id: 'u2', prenom: 'Kenji', role: 'joueur' },
    { user_id: 'u3', prenom: 'Théo', role: 'capitaine' }, // capitaine = joueur, doit apparaître
    { user_id: 'u4', prenom: 'Jenny', role: 'dirigeant' }, // dirigeant peut jouer, doit apparaître
  ]
  const managedPlayers = [{ user_id: 'ghost:m1', prenom: 'Siriman', role: 'joueur' }]
  const props = {
    activeCoachTeam: team, leadershipTeams: [team], coachRosterData, managedPlayers,
    dailySessions: [match], seanceTemplates: [],
    viewDay: { dateStr: '2026-09-20', date: new Date(2026, 8, 20), s: match, teamId: 't1' },
    dailyPickerFor: null, setDailyPickerFor: jest.fn(), setViewDay: jest.fn(), setCoachTeamId: jest.fn(),
    changeTab: jest.fn(), setEquipeTab: jest.fn(),
    assignDailySession: jest.fn(), assignMatchSession: jest.fn(), removeDailySession: jest.fn(), updateDailySession: jest.fn(),
    saveAnnotation: jest.fn(),
  }

  test('score → résultat déduit, présents, buteur, puis enregistrement', async () => {
    const saveMatchResult = jest.fn(() => Promise.resolve(true))
    await render(<DashboardCoach {...props} saveMatchResult={saveMatchResult} />)
    await act(async () => { buttonWithText('Saisir le score').click() })

    // Joueurs, capitaine et dirigeant sont proposés ; seul le coach (encadrement pur) ne l'est pas
    expect(container.textContent).toContain('Kenji')
    expect(container.textContent).toContain('Siriman')
    expect(container.textContent).toContain('Théo')
    expect(container.textContent).toContain('Jenny')
    expect(container.textContent).not.toContain('Ralph')

    const [pour, contre] = container.querySelectorAll('input[type="number"]')
    await typeIn(pour, '3')
    await typeIn(contre, '1')

    await act(async () => { buttonWithText('Tous présents').click() })
    // + sur la ligne de Kenji : 2 buts
    const kenjiRow = [...container.querySelectorAll('div')].find(d => d.children.length >= 4 && d.textContent.startsWith('✓Kenji'))
    const plus = [...kenjiRow.querySelectorAll('button')].find(b => b.textContent === '+')
    await act(async () => { plus.click() })
    await act(async () => { plus.click() })

    const saveBtns = buttons().filter(b => b.textContent.includes('Enregistrer'))
    await act(async () => { saveBtns[0].click() })

    expect(saveMatchResult).toHaveBeenCalledTimes(1)
    const [id, draft] = saveMatchResult.mock.calls[0]
    expect(id).toBe('d1')
    expect(draft.resultat).toBe('victoire') // déduit de 3-1
    expect(draft.score_pour).toBe('3')
    expect(draft.score_contre).toBe('1')
    expect(draft.presents.sort()).toEqual(['ghost:m1', 'u2', 'u3', 'u4'])
    expect(draft.buts).toEqual({ u2: 2 })
    // Après succès, l'éditeur se referme
    expect(buttonWithText('Tous présents')).toBeUndefined()
  })

  const panel = () => container.querySelector('[role="group"][aria-label="Date et heure de l\'événement"]')
  const confirmMove = () => [...panel().querySelectorAll('button')].find(b => b.textContent === 'Enregistrer')

  test('déplacer un événement : choix d’une nouvelle date, sans le recréer', async () => {
    const moveDailySession = jest.fn(() => Promise.resolve(true))
    await render(<DashboardCoach {...props} moveDailySession={moveDailySession} saveMatchResult={jest.fn()} />)
    expect(container.querySelector('input[type="date"]')).toBeNull()
    await act(async () => { buttonWithText('Date et heure').click() })
    const dateInput = container.querySelector('input[type="date"]')
    expect(dateInput.value).toBe('2026-09-20') // pré-rempli avec la date actuelle
    expect(container.querySelector('#move-time').value).toBe('') // pas encore d'heure
    expect(confirmMove().disabled).toBe(true) // rien de changé
    await typeIn(dateInput, '2026-09-21')
    expect(confirmMove().disabled).toBe(false)
    await act(async () => { confirmMove().click() })
    expect(moveDailySession).toHaveBeenCalledWith('d1', '2026-09-21', '')
    expect(container.querySelector('input[type="date"]')).toBeNull() // le panneau se referme
  })

  test('heure d’un événement : affichée, modifiable seule, et retirable', async () => {
    const moveDailySession = jest.fn(() => Promise.resolve(true))
    const withTime = { ...match, start_time: '15:30:00' }
    await render(<DashboardCoach {...props} dailySessions={[withTime]} viewDay={{ ...props.viewDay, s: withTime }} moveDailySession={moveDailySession} saveMatchResult={jest.fn()} />)
    expect(container.textContent).toContain('15h30')
    await act(async () => { buttonWithText('Date et heure').click() })
    const timeInput = container.querySelector('#move-time')
    expect(timeInput.value).toBe('15:30')
    await typeIn(timeInput, '16:00')
    await act(async () => { confirmMove().click() })
    expect(moveDailySession).toHaveBeenLastCalledWith('d1', '2026-09-20', '16:00') // même date, nouvelle heure

    await act(async () => { buttonWithText('Date et heure').click() })
    await act(async () => { buttonWithText('Sans heure').click() })
    await act(async () => { confirmMove().click() })
    expect(moveDailySession).toHaveBeenLastCalledWith('d1', '2026-09-20', '')
  })

  test('ajout d’un événement : l’heure choisie est transmise', async () => {
    const assignMatchSession = jest.fn()
    await render(<DashboardCoach {...props} dailyPickerFor={{ teamId: 't1', dateStr: '2026-09-22' }} assignMatchSession={assignMatchSession} saveMatchResult={jest.fn()} />)
    await typeIn(container.querySelector('#picker-time'), '10:15')
    await act(async () => { buttonWithText('Match').click() })
    await act(async () => { buttonWithText('Planifier ce match').click() })
    expect(assignMatchSession).toHaveBeenCalledWith('t1', '2026-09-22', '', '10:15')
  })

  test('plusieurs événements le même jour : sélecteur, bascule de l’un à l’autre et ajout d’un nouvel événement', async () => {
    const second = { id: 'd2', team_id: 't1', date: '2026-09-20', type: 'match', label: 'Match vs Plaisir', icon: '🏆', color: '#eab308', blocs: [], buts: {}, presents: [], created_at: '2026-09-20T15:00:00Z' }
    const first = { ...match, created_at: '2026-09-20T10:00:00Z' }
    const setViewDay = jest.fn(), setDailyPickerFor = jest.fn()
    await render(<DashboardCoach {...props} dailySessions={[first, second]} viewDay={{ ...props.viewDay, s: first }} setViewDay={setViewDay} setDailyPickerFor={setDailyPickerFor} saveMatchResult={jest.fn()} />)

    const tabs = [...container.querySelectorAll('[role="tab"]')]
    expect(tabs.map(t => t.textContent)).toEqual(['Match vs Meudon', 'Match vs Plaisir'])
    expect(tabs[0].getAttribute('aria-selected')).toBe('true')

    await act(async () => { tabs[1].click() })
    const updater = setViewDay.mock.calls[0][0]
    expect(updater({ dateStr: '2026-09-20', teamId: 't1', s: first }).s).toBe(second)

    await act(async () => { buttonWithText('Ajouter un événement ce jour').click() })
    expect(setDailyPickerFor).toHaveBeenCalledWith({ teamId: 't1', dateStr: '2026-09-20' })
  })

  test('un seul événement : pas de sélecteur, mais on peut en ajouter un autre ce jour-là', async () => {
    const setDailyPickerFor = jest.fn()
    await render(<DashboardCoach {...props} setDailyPickerFor={setDailyPickerFor} saveMatchResult={jest.fn()} />)
    expect(container.querySelectorAll('[role="tab"]').length).toBe(0)
    await act(async () => { buttonWithText('Ajouter un événement ce jour').click() })
    expect(setDailyPickerFor).toHaveBeenCalledWith({ teamId: 't1', dateStr: '2026-09-20' })
  })
})

describe('DashboardJoueur', () => {
  const props = {
    availableTeams: [], myTeamIds: new Set(), changeTab: jest.fn(), getDashboardKpiIds: () => ['sprint30'],
    getLatest: (id) => (id === 'sprint30' ? 4.8 : null), getProgress: () => '4.0', getProgramForDate: () => null,
    getProgramsForTeam: () => [], getWeekCompliance: () => 57, inputValues: {}, isMobile: false,
    isSeanceDone: () => false, saveMesure: jest.fn(), setInputValues: jest.fn(), toggleSeance: jest.fn(),
    saveDashboardKpis: jest.fn(() => Promise.resolve(true)),
  }

  test('affiche l’assiduité et les performances clés ; un clic sur un KPI ouvre ses stats', async () => {
    const setSelectedKpi = jest.fn(), changeTab = jest.fn()
    await render(<DashboardJoueur {...props} setSelectedKpi={setSelectedKpi} changeTab={changeTab} />)
    expect(container.textContent).toContain('57%')
    expect(container.textContent).toContain('Performances clés')
    expect(container.textContent).toContain('4.8')
    const kpiTile = [...container.querySelectorAll('div')].find(d => d.style.cursor === 'pointer' && d.textContent.includes('Sprint 30m'))
    await act(async () => { kpiTile.click() })
    expect(setSelectedKpi).toHaveBeenCalledWith('sprint30')
    expect(changeTab).toHaveBeenCalledWith('stats')
  })

  test('rien de prévu : pas de pourcentage trompeur ni de séance codée en dur', async () => {
    await render(<DashboardJoueur {...props} getWeekCompliance={() => null} />)
    expect(container.textContent).toContain('—')
    expect(container.textContent).toContain("Rien de prévu aujourd'hui")
    expect(container.textContent).not.toContain('Explosivité')
  })

  test('entraînement du jour planifié par le coach : affiché et validable', async () => {
    const today = new Date(); const dateStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
    const toggleSeance = jest.fn()
    const events = [{ id: 'e1', team_id: 't1', date: dateStr, type: 'entrainement', label: 'Finition', start_time: '18:30:00', duration: '1h', objectif: '', blocs: [] }]
    await render(<DashboardJoueur {...props} availableTeams={[{ id: 't1', name: 'U15 A' }]} myTeamIds={new Set(['t1'])} events={events} toggleSeance={toggleSeance} />)
    expect(container.textContent).toContain('Finition')
    expect(container.textContent).toContain('18h30') // le joueur voit l'heure
    expect(container.textContent).toContain('0/1')
    await act(async () => { container.querySelector('[role="button"]').click() })
    await act(async () => { buttonWithText('Valider cette séance').click() })
    expect(toggleSeance).toHaveBeenCalledWith(expect.any(String), dateStr, 't1')
  })
})
