#!/usr/bin/env node
// Same-origin management route: the panel must work at /mmcas on any DSH web
// port and under dsh-app://, with no separate UI port derivation.
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { apply } from '../lib/index.js'

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-same-origin-'))
const WS = path.join(ROOT, 'ws')
const LOCAL = path.join(ROOT, 'local')
mkdirSync(path.join(WS, 'tasks'), { recursive: true })
mkdirSync(path.join(WS, 'notices'), { recursive: true })
mkdirSync(LOCAL, { recursive: true })

let pass = 0
let fail = 0
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')) }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')) }
}

const routes = []
const disposers = []
const ctx = {
  logger: { info: () => {}, warn: () => {}, error: () => {} },
  sessions: { list: () => [] },
  agents: { get: () => null },
  sessionController: {},
  tokenMeter: { measure: () => ({ totalTokens: 0, surfaceTokens: 0, nodes: [] }) },
  inject: (deps, callback) => {
    callback({
      webServer: {
        register(route) { routes.push(route); return () => { routes.length = 0 } },
      },
      effect(fn) { disposers.push(fn()) },
      on(event, fn) { if (event === 'dispose') disposers.push(fn) },
    })
  },
  on(event, fn) { if (event === 'dispose') disposers.push(fn) },
}

apply(ctx, { workspaceDir: WS, localDir: LOCAL, a2a: false, autoSync: false, port: 0 })
check('mounts one prefix route', routes.length === 1 && routes[0].kind === 'prefix' && routes[0].path === '/mmcas', routes.map((r) => r.path).join(','))

const server = createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://x')
  if (url.pathname === '/mmcas' || url.pathname.startsWith('/mmcas/')) return routes[0].handler(req, res)
  res.writeHead(404)
  res.end('not found')
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const port = server.address().port
const state = await fetch('http://127.0.0.1:' + port + '/mmcas/api/state')
const body = await state.json()
check('GET /mmcas/api/state', state.status === 200 && body && body.role === 'modeler', String(state.status) + ' ' + (body && body.role))
const old = await fetch('http://127.0.0.1:' + port + '/api/state')
check('old /api/state is not exposed', old.status === 404, String(old.status))
const root = await fetch('http://127.0.0.1:' + port + '/mmcas')
check('/mmcas root is stripped to /', root.status === 404, String(root.status))

for (const dispose of disposers.splice(0)) { try { dispose() } catch {} }
await new Promise((resolve) => server.close(resolve))
rmSync(ROOT, { recursive: true, force: true })
console.log(`\n==== ${pass} passed, ${fail} failed ====`)
process.exit(fail ? 1 : 0)
