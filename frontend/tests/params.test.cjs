const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { test } = require('node:test')
const Ajv = require('ajv')

function loadComponent (name) {
  const source = fs.readFileSync(path.join(__dirname, '../components', name + '.vue'), 'utf8')
  const script = source.match(/<script>([\s\S]*?)<\/script>/)[1]
    .replace("import Ajv from 'ajv'", '')
    .replace('export default', 'module.exports =')
  const sandbox = { module: { exports: {} }, Ajv }
  vm.runInNewContext(script, sandbox, { filename: name + '.vue' })
  return sandbox.module.exports
}

const dynamicForm = loadComponent('DynamicForm')
const hform = loadComponent('HForm')

function bindMethods (context) {
  for (const [name, method] of Object.entries(hform.methods)) {
    if (context[name] === undefined) {
      context[name] = method
    }
  }
  return context
}

test('DynamicForm retains false and numeric zero and removes empty fields', () => {
  const context = {
    formData: {},
    $set: (data, key, value) => { data[key] = value },
    $delete: (data, key) => { delete data[key] },
    $emit: () => {}
  }
  for (const [key, value] of Object.entries({ flag: false, count: 0, name: 'test' })) {
    dynamicForm.methods.updateForm.call(context, key, value)
  }
  assert.deepEqual(context.formData, { flag: false, count: 0, name: 'test' })
  for (const value of ['', null, undefined, []]) {
    dynamicForm.methods.updateForm.call(context, 'name', value)
    assert.equal(Object.hasOwn(context.formData, 'name'), false)
  }
})

test('HForm submits false and integer zero and omits empty strings', async () => {
  let submitted
  const context = bindMethods({
    canSubmit: true,
    form: { validateFields: callback => callback(null, {}) },
    formData: { flag: false, count: 0, typedZero: '0', blank: '', unset: undefined, cleared: null },
    schema: [{ name: 'flag' }, { name: 'count' }, { name: 'typedZero' }, { name: 'blank' }],
    actionName: 'test',
    actionDefinition: {
      provider_type: 'airflow',
      params: {
        flag: { type: 'boolean' }, count: { type: 'integer' }, typedZero: { type: 'integer' },
        blank: { type: 'string' }, unset: { type: 'string' }, cleared: { type: 'string' }
      },
      params_json_schema: {
        type: 'object', required: ['flag', 'count'],
        properties: { flag: { type: 'boolean' }, count: { type: 'integer' } }
      }
    },
    formAjv: new Ajv(),
    $axios: options => {
      submitted = JSON.parse(options.data)
      return Promise.resolve({})
    },
    handleSubmitResult: () => {},
    errorAsNotification: error => { throw new Error(error) }
  })
  hform.methods.handleSubmit.call(context, { preventDefault: () => {} })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(submitted, { flag: false, count: 0, typedZero: 0 })
  assert.equal(context.canSubmit, true)
})

test('HForm initializes boolean and integer defaults without coercion', () => {
  let backfill
  let deferred
  const context = bindMethods({
    form: { resetFields: () => {} },
    schema: [
      { name: 'flag', default: false }, { name: 'count', default: 0 },
      { name: 'empty', default: null }
    ],
    $nextTick: callback => { deferred = callback },
    handleInput: data => { backfill = JSON.parse(JSON.stringify(data)) }
  })
  hform.methods.resetForm.call(context)
  deferred()
  assert.deepEqual(backfill, { flag: false, count: 0 })
})

test('HForm clears decorated select fields that were removed from DynamicForm data', () => {
  let fields
  const formData = { environment: 'prod' }
  const context = bindMethods({
    schema: [{ name: 'environment' }, { name: 'region' }],
    formData,
    form: { setFieldsValue: values => { fields = values } }
  })
  hform.methods.handleInput.call(context, formData)
  assert.equal(fields.environment, 'prod')
  assert.equal(fields.region, undefined)
  assert.deepEqual(JSON.parse(JSON.stringify(context.formData)), formData)
})

test('HForm clears newly hidden fields and submits only visible data', async () => {
  let submitted
  const params = {
    hosts: {
      type: 'array',
      visible_when: {
        not: {
          type: 'object',
          properties: { hosts_tag: { not: { const: null } } },
          required: ['hosts_tag']
        }
      }
    },
    hosts_tag: {
      type: 'string',
      visible_when: {
        not: {
          type: 'object',
          properties: { hosts: { not: { const: null } } },
          required: ['hosts']
        }
      }
    }
  }
  const context = bindMethods({
    actionDefinition: {
      provider_type: 'airflow', params,
      params_json_schema: {
        type: 'object', oneOf: [{ required: ['hosts'] }, { required: ['hosts_tag'] }]
      }
    },
    formAjv: new Ajv(),
    visibilityValidators: {},
    visibilityError: '',
    formData: {},
    form: {
      setFieldsValue: () => {},
      validateFields: callback => callback(null, {})
    },
    get schema () { return hform.computed.schema.call(this) },
    canSubmit: true,
    actionName: 'test',
    $axios: options => {
      submitted = JSON.parse(options.data)
      return Promise.resolve({})
    },
    handleSubmitResult: () => {},
    errorAsNotification: () => {}
  })
  context.prepareVisibilityValidators()
  assert.deepEqual(
    Array.from(context.schema, field => [field.name, field.visible]),
    [['hosts', true], ['hosts_tag', true]]
  )

  context.handleInput({ hosts: ['host-1'] })
  assert.deepEqual(JSON.parse(JSON.stringify(context.formData)), { hosts: ['host-1'] })
  assert.deepEqual(
    Array.from(context.schema, field => [field.name, field.visible]),
    [['hosts', true], ['hosts_tag', false]]
  )

  context.handleSubmit({ preventDefault: () => {} })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(submitted, { hosts: ['host-1'] })
})

test('HForm rejects malformed visible_when schemas before submission', () => {
  let notification
  const context = bindMethods({
    actionDefinition: { params: { target: { visible_when: { type: 'not-a-json-schema-type' } } } },
    formAjv: new Ajv(),
    visibilityValidators: {},
    visibilityError: '',
    errorAsNotification: (title, message) => { notification = { title, message } }
  })
  context.prepareVisibilityValidators()
  assert.match(context.visibilityError, /Invalid visibility rule/)
  assert.match(context.visibilityError, /schema is invalid/)
  assert.deepEqual(notification, { title: 'Form configuration error', message: context.visibilityError })
})
