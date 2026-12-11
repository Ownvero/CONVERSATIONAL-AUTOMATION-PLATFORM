const [a = '3401', b = '3402'] = process.argv.slice(2)
let cookie = ''
async function post(port, path, body = {}) {
  const r = await fetch('http://127.0.0.1:' + port + '/api/v1/' + path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'http://localhost:' + a,
      'x-ownvero': '1',
      cookie,
    },
    body: JSON.stringify(body),
  })
  if (r.headers.getSetCookie().length)
    cookie = r.headers
      .getSetCookie()
      .map((v) => v.split(';')[0])
      .reduce(
        (s, t) =>
          s
            .split('; ')
            .filter((x) => x && !x.startsWith(t.split('=')[0] + '='))
            .concat(t)
            .join('; '),
        cookie
      )
  const data = await r.json()
  console.log(
    port,
    path,
    r.status,
    data.error ?? '',
    data.workspace_id ?? '',
    data.conversations?.length ?? '',
    data.detail?.unread ?? ''
  )
  return data
}
await post(b, 'auth/login', { demo: true })
await post(b, 'account/me')
cookie = ''
await post(a, 'auth/login', { demo: true })
await post(a, 'account/me')
const list = async (p) => post(p, 'inbox/list', { queue: 'unread' })
const { id } = (await list(a)).conversations[0]
const thread = async (p) => post(p, 'inbox/thread', { id })
const before = await thread(a)
await post(a, 'inbox/update', { id, read: true, seen: before.messages.at(-1).id })
await thread(a)
const la = await list(a)
await post(b, 'account/me')
const other = await thread(b)
const lb = await list(b)
if (
  other.detail?.id !== id ||
  other.detail.unread !== 0 ||
  lb.conversations.length !== la.conversations.length ||
  other.messages.at(-1).id !== before.messages.at(-1).id
)
  process.exitCode = 1
