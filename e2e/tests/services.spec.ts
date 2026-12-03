import { expect, test } from '@playwright/test'

// System checks without a browser: every container answers, and the gateway
// passes API calls through to the backend.

const BACKEND = process.env.E2E_BACKEND_URL ?? 'http://localhost:8000'
const CV = process.env.E2E_CV_URL ?? 'http://localhost:8001'
const AGENT = process.env.E2E_AGENT_URL ?? 'http://localhost:8002'

test('the gateway is up and reaches the backend', async ({ request }) => {
  const shallow = await request.get('/gateway/health')
  expect(shallow.ok()).toBeTruthy()
  const deep = await request.get('/gateway/health?deep=1')
  expect(deep.status()).toBe(200)
  expect(await deep.json()).toMatchObject({ status: 'ok', gateway: 'ok' })
})

test('the API is served through the gateway and asks for a sign-in', async ({ request }) => {
  const health = await request.get('/api/v1/health')
  expect(await health.json()).toEqual({ status: 'ok', service: 'backend' })

  for (const path of ['/api/v1/patients/me', '/api/v1/sessions', '/api/v1/chat/messages', '/api/v1/guide/exercises']) {
    const resp = await request.get(path)
    expect(resp.status(), path).toBe(401)
  }
})

test('the CV service reports its pose model', async ({ request }) => {
  const resp = await request.get(`${CV}/health`)
  expect(resp.ok()).toBeTruthy()
  const body = await resp.json()
  expect(body).toMatchObject({ status: 'ok', service: 'cv-pipeline' })
  expect(body.model_version).toContain('pose_landmarker')
})

test('the agent has finished loading the literature', async ({ request }) => {
  // The literature sync runs in the background after the agent starts.
  await expect
    .poll(async () => (await (await request.get(`${AGENT}/health`)).json()).literature_sync?.state, {
      timeout: 60_000,
    })
    .toBe('done')
  const body = await (await request.get(`${AGENT}/health`)).json()
  expect(body).toMatchObject({ status: 'ok', service: 'agent' })
  expect(body.literature_sync.report.failed).toBe(0)
})

test('the backend answers on its own port with the same health reply', async ({ request }) => {
  const resp = await request.get(`${BACKEND}/api/v1/health`)
  expect(await resp.json()).toEqual({ status: 'ok', service: 'backend' })
})
