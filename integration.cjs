const { agent, terminal, detect } = require('./agent')
const fs = require('fs'),
  p = require('path'),
  assert = require('assert')
const root = fs.mkdtempSync(p.join(require('os').tmpdir(), 'yx-test-'))
const signal = new AbortController().signal
fs.writeFileSync(p.join(root, 'sum.js'), 'module.exports=(a,b)=>a-b\n')
fs.writeFileSync(
  p.join(root, 'sum.test.js'),
  "require('node:assert').equal(require('./sum')(2,3),5)",
)
let n = 0,
  passed = false
async function request(url, { body }) {
  const b = JSON.parse(body)
  console.log(
    b.model,
    b.tools?.map((t) => t.function.name),
  )
  const reply = (m) => ({
    ok: true,
    json: async () => ({ choices: [{ message: m }] }),
  })
  if (!b.tools) {
    if (b.model.startsWith('anthropic')) {
      assert(b.messages[1].content.includes('pass 1'))
      passed = true
      return reply({ content: 'ok' })
    }
    return reply({
      content: JSON.stringify({
        plan: 'fix',
        jobs: [
          { role: 'code', task: 'fix sum' },
          { role: 'test', task: 'check tests' },
        ],
      }),
    })
  }
  const call = (name, args) =>
    reply({
      tool_calls: [
        {
          id: 'call_' + n,
          type: 'function',
          function: { name, arguments: JSON.stringify(args) },
        },
      ],
    })
  n++
  if (n === 1) return call('read', { file_path: 'sum.js' })
  if (n === 2) {
    assert(JSON.stringify(b.messages).includes('a-b'))
    return call('edit', {
      file_path: 'sum.js',
      old_string: 'a-b',
      new_string: 'a+b',
    })
  }
  if (n === 4) return call('write', { file_path: 'more.js', content: '// ok' })
  return reply({ content: 'done' })
}
agent({
  root,
  task: 'fix',
  config: {},
  key: 'fake',
  signal,
  request,
  emit: console.log,
  apply: async (changes) => {
    assert.equal(changes.length, 2)
    for (const c of changes) fs.writeFileSync(p.join(root, c.rel), c.src)
    return true
  },
  test: () => terminal(root, detect(root), signal, console.log),
})
  .then(() => {
    assert(passed)
    console.log('OK')
  })
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => fs.rmSync(root, { recursive: true, force: true }))
