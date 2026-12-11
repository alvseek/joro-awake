import { expect, test } from 'claude-code/testing'
import { settle, type TurnFacts } from './rule'

const base: TurnFacts = {
  promptId: 'p1',
  reason: 'answer',
  stop: { promptId: 'p1', tasks: [], crons: [] },
  launchedBackground: false,
  previouslyBusy: false,
  agents: [],
}

test('a finished turn with nothing left releases', async () => {
  expect(settle(base)).toEqual({ release: true, busy: false, why: 'finished' })
})

test('running background work holds', async () => {
  const outcome = settle({ ...base, stop: { promptId: 'p1', tasks: [{ id: 't', type: 'shell', status: 'running' }], crons: [] } })
  expect(outcome.release).toBe(false)
  expect(outcome.busy).toBe(true)
})

test('a scheduled wakeup holds', async () => {
  expect(settle({ ...base, stop: { promptId: 'p1', tasks: [], crons: [{ id: 'c', recurring: false }] } }).release).toBe(false)
})

test('absent lists are not empty lists', async () => {
  expect(settle({ ...base, stop: { promptId: 'p1', tasks: undefined, crons: [] } }).release).toBe(false)
  expect(settle({ ...base, stop: { promptId: 'p1', tasks: [], crons: undefined } }).release).toBe(false)
})

test('a Stop from another prompt does not describe this turn', async () => {
  expect(settle({ ...base, stop: { promptId: 'p0', tasks: [], crons: [] } }).release).toBe(false)
  expect(settle({ ...base, stop: undefined }).release).toBe(false)
})

test('a live or unreadable subagent holds', async () => {
  for (const status of ['pending', 'running', 'waiting']) {
    expect(settle({ ...base, agents: [{ status }] }).release).toBe(false)
  }
  expect(settle({ ...base, agents: [{ status: 'completed' }, { status: 'killed' }] }).release).toBe(true)
  expect(settle({ ...base, agents: 'unknown' }).release).toBe(false)
})

test('missing prompt identity holds', async () => {
  expect(settle({ ...base, promptId: undefined }).release).toBe(false)
})

test('an interrupted turn releases unless background work may be running', async () => {
  const aborted = { ...base, reason: 'aborted', stop: undefined }
  expect(settle(aborted)).toEqual({ release: true, busy: false, why: 'aborted' })
  expect(settle({ ...aborted, launchedBackground: true }).release).toBe(false)
  expect(settle({ ...aborted, previouslyBusy: true }).release).toBe(false)
})

test('an errored turn follows the interrupted rule', async () => {
  expect(settle({ ...base, reason: 'error', stop: undefined }).release).toBe(true)
  expect(settle({ ...base, reason: 'error', stop: undefined, previouslyBusy: true }).release).toBe(false)
})
