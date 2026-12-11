'use client'
import { useState } from 'react'
import { Check, Copy, ExternalLink, Link2, QrCode } from 'lucide-react'
import { toast } from 'sonner'
import { Button, Badge, Modal, api, useData, ErrorBox, Loading, useApp } from './kit'
import { useAccess, useTask } from './crm-common'

const networks = [
  'TikTok',
  'Facebook',
  'Instagram',
  'YouTube',
  'LinkedIn',
  'X',
  'Threads',
  'Snapchat',
  'Pinterest',
  'Reddit',
  'Bluesky',
  'Mastodon',
  'Discord',
  'Twitch',
  'WhatsApp',
  'Messenger',
  'Telegram',
  'LINE',
  'Viber',
  'WeChat',
  'Signal',
  'Tumblr',
  'Lemon8',
  'Nextdoor',
  'VK',
  'Weibo',
  'Other',
]
type Link = {
  id: string
  form: string
  network: string
  label: string
  views: number
  leads: number
  qualified: number
  requested: number
  active: boolean
  form_active: boolean
}
function Share({ id }: { id: string }) {
  const { data, error, loading } = useData('social/share', { id })
  const [copied, setCopied] = useState(false)
  if (loading) return <Loading />
  if (!data) return <ErrorBox error={error} />
  return (
    <div className="ch-share">
      <img width={100} height={100} alt="Lead form QR code" src={data.qr} />
      <div className="stack">
        <label className="field">
          Campaign link
          <input readOnly value={data.url} onFocus={(e) => e.target.select()} />
        </label>
        <div className="ch-controls">
          <Button
            size="sm"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(data.url)
                setCopied(true)
              } catch {
                toast.error('Select and copy the link manually.')
              }
            }}
          >
            {copied ? <Check size={15} /> : <Copy size={15} />}
            {copied ? 'Copied' : 'Copy link'}
          </Button>
          <a className="row" download="ownvero-qr.png" href={data.qr}>
            <QrCode size={15} /> Download QR
          </a>
        </div>
      </div>
    </div>
  )
}

export function SocialLinks({
  close,
  video,
  initial = 'TikTok',
  campaign,
}: {
  close: () => void
  video?: string
  initial?: string
  campaign?: string
}) {
  const { edit } = useAccess(),
    { busy, run } = useTask(),
    { go } = useApp()
  const forms = useData<{ id: string; name: string; active: boolean }[]>('forms/list')
  const links = useData<Link[]>('social/links')
  const [network, setNetwork] = useState(initial),
    [current, select] = useState('')
  const active = forms.data?.filter((f) => f.active)
  const [filter, setFilter] = useState('')
  const visible = links.data?.filter((link) => !filter || link.network === filter)
  const total = visible?.reduce(
    (a, r) => ({ leads: a.leads + r.leads, views: a.views + r.views, qualified: a.qualified + r.qualified }),
    { leads: 0, views: 0, qualified: 0 }
  )
  return (
    <Modal
      open
      wide
      title="Social lead links"
      onClose={close}
      description="Share a signup form in a bio, post or QR code. Track visits and signups for any network. These links don’t grant access to a social inbox."
    >
      <div className="stack ch-form">
        <ErrorBox error={links.error || forms.error} />
        {edit &&
          (active?.length ? (
            <form
              className="ch-sheet stack"
              onSubmit={(e) => {
                e.preventDefault()
                const b = Object.fromEntries(new FormData(e.currentTarget))
                run(async () => {
                  const row = await api('social/create', {
                    ...b,
                    network: network === 'Other' ? b.custom : network,
                  })
                  setFilter('')
                  select(row.id)
                  links.reload()
                  toast.success('Campaign link created')
                })
              }}
            >
              <div className="ch-duo">
                <label className="field">
                  Network
                  <select value={network} onChange={(e) => setNetwork(e.target.value)}>
                    {networks.map((n) => (
                      <option key={n}>{n}</option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Signup form
                  <select name="form">
                    {active.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {network === 'Other' && (
                <label className="field">
                  Network name
                  <input required maxLength={26} name="custom" />
                </label>
              )}
              <label className="field">
                Campaign name
                <input
                  name="label"
                  maxLength={45}
                  defaultValue={video ? 'Video ' + video : campaign || ''}
                  placeholder="Spring launch · profile"
                  required
                />
              </label>
              <div>
                <Button disabled={busy} type="submit">
                  <Link2 size={16} /> Create link
                </Button>
              </div>
            </form>
          ) : (
            forms.data && (
              <div className="ch-sheet">
                <p>Publish a signup form in Campaigns to start tracking social leads.</p>
                <Button
                  size="sm"
                  onClick={() => {
                    close()
                    go('campaigns')
                  }}
                >
                  Open campaigns
                </Button>
              </div>
            )
          ))}
        {(links.loading || forms.loading) && <Loading />}
        {links.data?.length ? (
          <>
            <div className="ch-bottom">
              <h3>Performance</h3>
              <label className="field">
                <span className="sr-only">Filter by network</span>
                <select value={filter} onChange={(e) => setFilter(e.target.value)}>
                  <option value="">All networks</option>
                  {Array.from(new Set(links.data.map((s) => s.network))).map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
              </label>
            </div>
            {total && (
              <div className="ch-totals">
                {[
                  ['Visits', total.views],
                  ['Signups', total.leads],
                  ['Qualified', total.qualified],
                  ['Signup rate', total.views ? ((total.leads / total.views) * 100).toFixed(1) + '%' : '—'],
                ].map(([k, v]) => (
                  <div key={k}>
                    <small>{k}</small>
                    <strong>{v}</strong>
                  </div>
                ))}
              </div>
            )}
            {visible?.map((link) => (
              <article className="ch-sheet stack" key={link.id}>
                <div className="ch-bottom">
                  <strong>
                    {link.network} · {link.label}
                  </strong>
                  {(!link.active || !link.form_active) && (
                    <Badge>{link.form_active ? 'Paused' : 'Form closed'}</Badge>
                  )}
                </div>
                <p>
                  {link.form} · {link.views} visits · {link.leads} signups · {link.qualified} qualified ·{' '}
                  {link.requested} opt-in requests
                </p>
                {link.active && link.form_active && current === link.id && <Share id={link.id} />}
                <div className="ch-bottom">
                  {link.active && link.form_active && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => select(current === link.id ? '' : link.id)}
                    >
                      {current === link.id ? 'Hide link' : 'Share link'}
                    </Button>
                  )}
                  {edit && link.form_active && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          await api('social/change', { id: link.id, active: !link.active })
                          select('')
                          links.reload()
                        })
                      }
                    >
                      {link.active ? 'Pause link' : 'Resume link'}
                    </Button>
                  )}
                </div>
              </article>
            ))}
            <small className="muted">
              Visits count form loads including repeat views and link previews. Signups count retained
              submissions. Qualification reflects the current contact stage.
            </small>
          </>
        ) : null}
      </div>
    </Modal>
  )
}

export function Videos({ id }: { id: string }) {
  const [history, set] = useState<number[]>([])
  const [video, share] = useState('')
  const cursor = history.at(-1)
  const { data, loading, error, reload } = useData('channels/videos', { connectionId: id, cursor }, false)
  return (
    <div className="stack">
      <div className="ch-bottom">
        <strong>Public TikTok videos</strong>
        <Button variant="outline" size="sm" onClick={reload}>
          Refresh videos
        </Button>
      </div>
      {loading ? (
        <Loading />
      ) : error ? (
        <ErrorBox error={error} />
      ) : data?.videos?.length ? (
        data.videos.map((v: any) => (
          <div className="ch-sheet" key={v.id}>
            <a className="row" href={v.share_url} rel="noreferrer" target="_blank">
              {v.title || 'View video'} <ExternalLink size={14} />
            </a>
            <small>
              {new Date(v.create_time * 1000).toLocaleDateString()} · {v.view_count ?? '—'} views ·{' '}
              {v.like_count ?? '—'} likes · {v.comment_count ?? '—'} comments · {v.share_count ?? '—'} shares
            </small>
            <div>
              <Button variant="outline" size="sm" onClick={() => share(v.id)}>
                Create lead link
              </Button>
            </div>
          </div>
        ))
      ) : (
        <p>No public videos found.</p>
      )}
      <div className="ch-bottom">
        {history.length > 0 && (
          <Button variant="outline" size="sm" onClick={() => set(history.slice(0, -1))}>
            Previous
          </Button>
        )}
        {data?.next && (
          <Button variant="outline" size="sm" onClick={() => set([...history, data.next])}>
            More videos
          </Button>
        )}
      </div>
      {video && <SocialLinks video={video} close={() => share('')} />}
    </div>
  )
}

export function PublicFeed({ id, network }: { id: string; network: string }) {
  const [pages, set] = useState<string[]>([])
  const [source, share] = useState('')
  const { data, error, loading, reload } = useData(
    'channels/feed',
    { connectionId: id, cursor: pages.at(-1) },
    false
  )
  return (
    <div className="stack">
      <div className="ch-bottom">
        <strong>
          {network} · {network === 'YouTube' ? 'Video comments' : 'Public posts'}
        </strong>
        <Button size="sm" variant="outline" onClick={reload}>
          Refresh
        </Button>
      </div>
      {loading ? (
        <Loading />
      ) : error ? (
        <ErrorBox error={error} />
      ) : data?.items?.length ? (
        data.items.map((item: any) => (
          <article className="ch-sheet stack" key={item.link}>
            <div className="ch-bottom">
              <strong>{item.author}</strong>
              <small>{item.at && new Date(item.at).toLocaleDateString()}</small>
            </div>
            <p dir="auto">{item.text}</p>
            <small>
              {item.likes ?? '—'} likes · {item.replies ?? '—'} replies
            </small>
            <div className="ch-bottom">
              <a href={item.link} target="_blank" rel="noreferrer" className="row">
                View on {network}
                <ExternalLink size={14} />
              </a>
              <Button
                size="sm"
                variant="outline"
                onClick={() => share((network === 'YouTube' ? 'Video ' : 'Post ') + item.id)}
              >
                Create lead link
              </Button>
            </div>
          </article>
        ))
      ) : (
        <p>No public items on this page.</p>
      )}
      <div className="ch-bottom">
        {pages.length > 0 && (
          <Button size="sm" variant="outline" onClick={() => set(pages.slice(0, -1))}>
            Previous
          </Button>
        )}
        {data?.next && (
          <Button size="sm" variant="outline" onClick={() => set([...pages, data.next])}>
            Next page
          </Button>
        )}
      </div>
      {source && <SocialLinks initial={network} campaign={source} close={() => share('')} />}
    </div>
  )
}
