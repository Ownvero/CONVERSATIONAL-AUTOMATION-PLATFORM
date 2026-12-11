import assert from 'node:assert/strict'

const origin = new URL(process.argv[2] || 'http://localhost:3400').origin
const response = await fetch(origin, { redirect: 'manual' })
assert.equal(response.status, 200)
assert.match(await response.text(), /Ownvero/)
const config = await fetch(origin + '/api/v1/auth/config')
assert.deepEqual(await config.json(), { preview: true })
async function visitor() {
  let cookie = ''
  const post = async (path, data = {}, status = 200) => {
    const response = await fetch(origin + '/api/v1/' + path, {
      method: 'POST',
      headers: { origin, cookie, 'content-type': 'application/json', 'x-ownvero': '1' },
      body: JSON.stringify(data),
      redirect: 'manual',
    })
    const body = await response.json().catch(() => ({ error: 'Non-JSON response' }))
    assert.equal(response.status, status, path + ' ' + response.status + ' ' + (body.error || ''))
    const next = response.headers.get('set-cookie')
    if (next) cookie = next.split(';')[0]
    return body
  }
  await post('account/me', {}, 401)
  await post('auth/login', { demo: true })
  const me = await post('account/me')
  assert.equal(me.workspace.demo, true)
  assert.equal(me.origin, origin)
  return { post, workspace: me.workspace.id }
}
const first = await visitor()
const stats = await first.post('dashboard/overview')
console.log('Dashboard loaded with', stats.totals.total, 'synthetic contacts.')
assert.ok(stats.totals.total > 0)
const flows = await first.post('flows/list')
assert.ok(JSON.stringify(flows).includes('Facebook comment to lead'))
assert.equal((await first.post('channels/list')).length, 6)
await first.post('integrations/key', {}, 403)
const form = (await first.post('forms/list'))[0]
const link = await first.post('social/create', { network: 'TikTok', label: 'Launch test', form: form.id })
assert.ok(link.id)
await first.post('social/change', { id: link.id, active: false })
const other = await visitor()
assert.notEqual(first.workspace, other.workspace)
assert.equal((await other.post('social/links')).length, 0)
assert.equal((await first.post('social/links'))[0].id, link.id)
console.log(
  'Facebook template, TikTok lead link, pause, second visitor isolation and credential guard passed.'
)
await first.post('auth/logout')
await first.post('account/me', {}, 401)
await other.post('auth/logout')
