import { randomBytes } from 'node:crypto'
import { id, seal, tenant } from '../src/server/core'

// Provider requests in these suites must always use a test transport.
export const random = () => randomBytes(24).toString('hex')
export const token = random(),
  appSecret = random(),
  business = '15237'
export const scopes = [
  'instagram_basic',
  'instagram_manage_comments',
  'instagram_manage_messages',
  'business_management',
]
export async function instagramFixture(wid: string) {
  Object.assign(process.env, {
    INSTAGRAM_LOGIN: 'unified',
    INSTAGRAM_META_APP_ID: '11111',
    INSTAGRAM_META_CONFIG_ID: '22222',
    INSTAGRAM_META_APP_SECRET: appSecret,
    INSTAGRAM_VERIFY_TOKEN: random(),
    INSTAGRAM_TEST_USERNAME: '',
    INSTAGRAM_LIVE_SENDS: 'true',
    INSTAGRAM_LIVE_COMMENTS_ENTITLED: 'true',
  })
  const account = '178' + Date.now()
  const connectionId = await tenant(wid, async (c) => {
    const [n] = await c.q(
      `insert into connections(channel,account,name,secret,status,config)
      values('instagram',$1,'@fixture',$2,'connected',$3) returning id`,
      [
        account,
        seal(JSON.stringify({ appId: '11111', configId: '22222', token, clientBusinessId: business })),
        {
          unified: true,
          generation: id(),
          subscribedAt: new Date().toISOString(),
          subscribedFields: ['comments', 'messages', 'live_comments'],
          grantedScopes: scopes,
        },
      ]
    )
    await c.q('insert into instagram_routes(account,connection_id) values($1,$2)', [account, n.id])
    return n.id as string
  })
  return { account, connectionId }
}
