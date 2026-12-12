import { z } from 'zod'
import type { Action } from './core'

export const searchAction: Action = {
  role: 'viewer',
  read: true,
  run: async (c, b) => {
    const query = z
      .string()
      .trim()
      .max(100)
      .refine((s) => !s.includes('\0'), 'Remove unsupported characters.')
      .parse(b.query)
    if (!query) return []
    // Literal substrings protect searches for handles such as @a_b and offers like 25%.
    // Return at most one matching message per thread, with context around the match.
    return c.q(
      `with people as (
        select id, coalesce(nullif(name,''),nullif(email,''),nullif(phone,''),'Unnamed contact') name,
          'contacts' page, case
            when strpos(lower(name),lower($1))>0 then null
            when strpos(lower(email),lower($1))>0 then email else phone end snippet,
          null::text channel, 1 section, updated_at,
          lower($1) in (lower(name),lower(email),lower(phone)) as exact
        from contacts
        where workspace_id=$2 and (strpos(lower(name),lower($1))>0 or strpos(lower(email),lower($1))>0 or strpos(lower(phone),lower($1))>0)
        order by exact desc,updated_at desc,id limit 5
      ), automations as (
        select id,name,'automations' page,null::text snippet,null::text channel,2 section,updated_at,lower(name)=lower($1) as exact
        from flows where workspace_id=$2 and strpos(lower(name),lower($1))>0
        order by exact desc,updated_at desc,id limit 4
      ), threads as (
        select v.id,coalesce(nullif(p.name,''),'Unnamed contact') name,'inbox' page,
          (case when m.pos>23 then '…' else '' end) ||
            substring(m.body from greatest(m.pos-22,1) for 148) ||
            (case when length(m.body)>=greatest(m.pos-22,1)+148 then '…' else '' end) snippet,
          i.channel,3 section,v.updated_at,false as exact
        from conversations v
        join contacts p on p.workspace_id=v.workspace_id and p.id=v.contact_id
        join identities i on i.workspace_id=v.workspace_id and i.id=v.identity_id
        left join lateral (
          select body,strpos(lower(body),lower($1)) pos
          from messages where workspace_id=v.workspace_id and conversation_id=v.id
            and char_length($1)>=2 and direction in ('in','out') and strpos(lower(body),lower($1))>0
          order by created_at desc,id desc limit 1
        ) m on true
        where v.workspace_id=$2 and (strpos(lower(p.name),lower($1))>0 or m.body is not null)
        order by v.updated_at desc,v.id limit 5
      )
      select id,name,page,snippet,channel from (
        select * from people union all select * from automations union all select * from threads
      ) matches order by section,exact desc,updated_at desc,id`,
      [query, c.wid]
    )
  },
}
