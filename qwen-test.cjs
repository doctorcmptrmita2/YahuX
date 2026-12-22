const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  p = require('node:path')
const { agent, terminal } = require('./agent')
test('Repeated Qwen writes yield to tests instead of exhausting the budget', async () => {
  const root = fs.mkdtempSync(p.join(require('node:os').tmpdir(), 'yx-repeat-'))
  const signal = AbortSignal.timeout(90000)
  let calls = 0,
    stopped = false
  try {
    fs.writeFileSync(p.join(root, 'sum.js'), 'module.exports=(a,b)=>a-b')
    fs.writeFileSync(
      p.join(root, 'sum.test.js'),
      "require('node:assert').equal(require('./sum')(2,3),5)",
    )
    const reason = await agent({
      root,
      signal,
      key: 'fake',
      task: { request: 'repair' },
      config: {},
      resume: { attempts: 1, result: { code: 1, output: 'sum failed' } },
      previousPlan: {
        plan: 'fix sum',
        jobs: [{ role: 'code', task: 'fix sum.js' }],
      },
      emit: (e) => {
        if (e.status?.startsWith('Tekrarlanan')) stopped = true
      },
      request: async (url, opts) => {
        const b = JSON.parse(opts.body)
        const reply = (message) => ({
          ok: true,
          json: async () => ({ choices: [{ message }] }),
        })
        if (!b.tools) return reply({ content: 'done' })
        assert.match(b.model, /qwen/)
        assert(++calls <= 2)
        return reply({
          tool_calls: [
            {
              id: 'call_' + calls,
              type: 'function',
              function: {
                name: 'write',
                arguments: JSON.stringify({
                  file_path: 'sum.js',
                  content: 'module.exports=(a,b)=>a+b // ' + calls,
                }),
              },
            },
          ],
        })
      },
      apply: (changes) => require('./background').applyFiles(root, changes),
      test: () => terminal(root, ['node', '--test'], signal, () => {}),
    })
    assert.equal(reason, 'Test komutu başarılı.')
    assert.equal(calls, 2)
    assert(stopped)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
