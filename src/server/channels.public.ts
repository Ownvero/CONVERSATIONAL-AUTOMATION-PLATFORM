import { z } from 'zod'
import { callProvider, permanent, type Keys } from './channels.adapters'

const youtube = 'https://www.googleapis.com/youtube/v3/'
const bsky = 'https://public.api.bsky.app/xrpc/'
export const youtubeId = z.string().regex(/^UC[A-Za-z0-9_-]{22}$/)
export const blueskyHandle = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^(?:[a-z0-9][a-z0-9-]{0,62}\.)+[a-z][a-z0-9-]{0,62}$/)
  .max(253)
const did = z.string().regex(/^did:(?:plc:[a-z2-7]{24}|web:[a-z0-9.-]+)$/)
const key = (k: Keys) => ({ 'X-Goog-Api-Key': z.string().min(8).parse(k.token) })

// Keep the public feed out of the customer directory and message history.
export async function publicProfile(
  channel: 'youtube' | 'bluesky',
  account: string,
  k: Keys,
  request = callProvider
) {
  if (channel === 'youtube') {
    const res = await request({
      url: youtube + 'channels?' + new URLSearchParams({ part: 'id', id: youtubeId.parse(account) }),
      headers: key(k),
    })
    if (res.items?.[0]?.id !== account) throw permanent('No public YouTube channel found with that ID.')
    return account
  }
  const p = await request({
    url: bsky + 'app.bsky.actor.getProfile?' + new URLSearchParams({ actor: blueskyHandle.parse(account) }),
  })
  if (p.handle !== account || !did.safeParse(p.did).success || (k.did && k.did !== p.did))
    throw permanent('This Bluesky handle no longer matches the original profile. Check the account.')
  k.did = p.did
  return account
}

export type PublicItem = {
  id: string
  text: string
  author: string
  at: string
  link: string
  likes?: number
  replies?: number
}
const safeCount = (n: unknown) => (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : undefined)
const cursorSchema = z.string().min(1).max(1500).optional()
const date = (s: unknown) =>
  typeof s === 'string' && Number.isFinite(Date.parse(s)) ? new Date(s).toISOString() : ''
export async function readPublicFeed(
  channel: 'youtube' | 'bluesky',
  account: string,
  k: Keys,
  page?: string,
  request = callProvider
) {
  const cursor = cursorSchema.parse(page)
  const items: PublicItem[] = []
  if (channel === 'youtube') {
    const params = new URLSearchParams({
      part: 'snippet',
      allThreadsRelatedToChannelId: youtubeId.parse(account),
      textFormat: 'plainText',
      order: 'time',
      maxResults: '20',
    })
    if (cursor) params.set('pageToken', cursor)
    const response = await request({ url: youtube + 'commentThreads?' + params, headers: key(k) })
    if (!Array.isArray(response.items)) throw permanent('Invalid YouTube comment response.')
    for (const item of response.items.slice(0, 20)) {
      const comment = item?.snippet?.topLevelComment,
        s = comment?.snippet
      if (
        !s ||
        s.channelId !== account ||
        !/^[\w-]{11}$/.test(s.videoId) ||
        !/^[\w.-]{1,200}$/.test(comment.id) ||
        typeof s.textDisplay !== 'string'
      )
        continue
      items.push({
        id: s.videoId,
        text: s.textDisplay,
        author: String(s.authorDisplayName || 'YouTube user'),
        at: date(s.publishedAt),
        link: 'https://www.youtube.com/watch?' + new URLSearchParams({ v: s.videoId, lc: comment.id }),
        likes: safeCount(s.likeCount),
        replies: safeCount(item.snippet.totalReplyCount),
      })
    }
    return { items, next: cursorSchema.parse(response.nextPageToken) }
  }
  const actor = did.parse(k.did)
  const params = new URLSearchParams({ actor, filter: 'posts_no_replies', limit: '20' })
  if (cursor) params.set('cursor', cursor)
  const res = await request({ url: bsky + 'app.bsky.feed.getAuthorFeed?' + params })
  if (!Array.isArray(res.feed)) throw permanent('Invalid Bluesky feed response.')
  const prefix = 'at://' + actor + '/app.bsky.feed.post/'
  for (const entry of res.feed.slice(0, 20)) {
    const p = entry?.post
    if (
      !p ||
      entry.reason ||
      p.author?.did !== actor ||
      p.author.handle !== account ||
      p.labels?.length ||
      typeof p.record?.text !== 'string' ||
      typeof p.uri !== 'string' ||
      !p.uri.startsWith(prefix)
    )
      continue
    const id = p.uri.slice(prefix.length)
    if (!/^[a-z0-9_-]{1,64}$/i.test(id)) continue
    items.push({
      id,
      author: account,
      text: p.record.text,
      at: date(p.record.createdAt),
      link: 'https://bsky.app/profile/' + actor + '/post/' + id,
      likes: safeCount(p.likeCount),
      replies: safeCount(p.replyCount),
    })
  }
  return { items, next: cursorSchema.parse(res.cursor) }
}
