const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { test } = require('node:test')

function loadComponent (filename) {
  const source = fs.readFileSync(path.join(__dirname, '..', filename), 'utf8')
  const script = source.match(/<script>([\s\S]*?)<\/script>/)[1]
    .replace(/^import .*$/gm, '')
    .replace('export default', 'module.exports =')
  const sandbox = {
    module: { exports: {} },
    UTCtoLcocalTime: () => {},
    ResultHostTable: {}, SubTab: {}, Hdag: {}, SubTabNoRecursive: {}
  }
  vm.runInNewContext(script, sandbox, { filename })
  return sandbox.module.exports
}

const detail = loadComponent('pages/ticket/_id/index.vue')
const table = loadComponent('components/ResultHostTable.vue')
const result = loadComponent('components/HTicketResult.vue')

test('result deep link waits for the results and DOM update before scrolling once', () => {
  let deferred
  let scrolled = false
  const context = {
    ticketInfo: { id: 12 },
    $route: { params: { id: '12' }, query: { 'show-result': '1' }, hash: '#result-ops' },
    showResultButton: true,
    resultVisible: false,
    $nextTick: callback => { deferred = callback },
    $refs: { resultOps: { $el: { scrollIntoView: () => { scrolled = true } } } }
  }
  context.scrollToResultOps = detail.methods.scrollToResultOps.bind(context)
  detail.methods.applyResultRoute.call(context)
  assert.equal(context.resultVisible, true)
  assert.equal(detail.computed.resultButtonText.call(context), 'Hide results')
  assert.equal(deferred, undefined)
  detail.methods.onResultLoaded.call(context, 12)
  assert.equal(scrolled, false)
  deferred()
  assert.equal(scrolled, true)
  deferred = undefined
  detail.methods.onResultLoaded.call(context, 12)
  assert.equal(deferred, undefined)
})

test('results notify the parent after rendering on both success and failure', async () => {
  for (const fails of [false, true]) {
    let finishRequest
    let deferred
    let emitted
    const response = new Promise((resolve, reject) => {
      finishRequest = () => fails
        ? reject({ response: { data: { description: 'test failure' } } })
        : resolve({ data: { result: {} } })
    })
    const context = {
      ticketId: 12,
      spinning: false,
      $axios: { get: () => response },
      $message: { error: () => {} },
      handleResult: () => { context.spinning = false },
      $nextTick: callback => { deferred = callback },
      $emit: (...args) => { emitted = args }
    }
    const loading = result.methods.loadResult.call(context)
    assert.equal(deferred, undefined)
    finishRequest()
    await loading
    assert.equal(context.spinning, false)
    assert.equal(emitted, undefined)
    deferred()
    assert.deepEqual(emitted, ['result-loaded', 12])
  }
})

test('late responses and manual collapse do not trigger a pending scroll', () => {
  let scrolled = false
  const context = {
    $route: { params: { id: '13' } },
    resultScrollPending: true,
    resultVisible: true,
    scrollToResultOps: () => { scrolled = true }
  }
  detail.methods.onResultLoaded.call(context, 12)
  assert.equal(scrolled, false)
  detail.methods.toggleResult.call(context)
  detail.methods.onResultLoaded.call(context, 13)
  assert.equal(scrolled, false)
  assert.equal(context.resultScrollPending, false)
})

test('results stay closed without the query or for tickets that cannot show results', () => {
  for (const [query, allowed] of [[{}, true], [{ 'show-result': '0' }, true], [{ 'show-result': '1' }, false]]) {
    const context = {
      ticketInfo: { id: 12 },
      $route: { params: { id: '12' }, query, hash: '' },
      showResultButton: allowed,
      resultVisible: false
    }
    detail.methods.applyResultRoute.call(context)
    assert.equal(context.resultVisible, false)
  }
})

test('a numeric ticket ID from an internal link also opens results', () => {
  const context = {
    ticketInfo: { id: 12 },
    $route: { params: { id: 12 }, query: { 'show-result': '1' }, hash: '' },
    showResultButton: true,
    resultVisible: false
  }
  detail.methods.applyResultRoute.call(context)
  assert.equal(context.resultVisible, true)
})

test('initial navigation waits for ticket data before opening results', async () => {
  let finishLoading
  let applied = false
  const loading = new Promise(resolve => { finishLoading = resolve })
  detail.mounted.call({
    loadTickets: () => loading,
    applyResultRoute: () => { applied = true }
  })
  assert.equal(applied, false)
  finishLoading()
  await loading
  assert.equal(applied, true)
})

test('a late response for another ticket does not replace the current ticket', async () => {
  let respond
  const context = {
    $route: { params: { id: '12' } },
    $axios: { get: () => new Promise(resolve => { respond = resolve }) },
    table_data: [{ id: 13 }]
  }
  const loading = detail.methods.loadTickets.call(context)
  context.$route.params.id = '13'
  respond({ data: { tickets: [{ id: 12 }] } })
  await loading
  assert.equal(context.table_data[0].id, 13)
})

test('task names and expand buttons share expansion and lazy log loading', async () => {
  let requests = 0
  const context = {
    expandedRowKeys: [],
    ticketId: 12,
    $axios: { get: async () => { requests++; return { data: { message: 'task log' } } } },
    handleRowKey: table.methods.handleRowKey
  }
  context.handleRowExpand = table.methods.handleRowExpand.bind(context)
  const first = { name: 'first', stdout: { output_load: true, query_string: '?task=first' }, stderr: '' }
  const second = { name: 'second', stdout: '', stderr: '' }
  assert.notEqual(context.handleRowKey(first), context.handleRowKey(second))
  table.methods.toggleRowExpand.call(context, first)
  await Promise.resolve()
  assert.equal(requests, 1)
  assert.equal(first.stdout, 'task log')
  assert.equal(context.expandedRowKeys.includes(context.handleRowKey(first)), true)
  context.handleRowExpand(false, first)
  assert.equal(context.expandedRowKeys.length, 0)
  table.methods.toggleRowExpand.call(context, first)
  assert.equal(requests, 1)
  context.handleRowExpand(true, second)
  assert.equal(context.expandedRowKeys.length, 2)
  table.methods.toggleRowExpand.call(context, first)
  assert.equal(context.expandedRowKeys.includes(context.handleRowKey(second)), true)
  assert.equal(context.expandedRowKeys.includes(context.handleRowKey(first)), false)
})
