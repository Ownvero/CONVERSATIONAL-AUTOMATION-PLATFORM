import type { FastifyInstance } from 'fastify'
import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { type Action, type Ctx, tenant, origin, fail, seal, unseal, hash } from './core'
import { brand, isOpen } from './inbox-rules'
import { addDownload } from './inbox-files'
import type { Branding } from '../shared/inbox'
import type { hours, inbound } from './inbox'

const base = (wid: string) => origin + '/api/v1/widget/' + wid
const workspace = z.object({ wid: z.uuid() })
const defaults: Branding = {
  title: 'Ask our team',
  welcome: 'Hi there! What can we help you with?',
  color: '#5c4ee5',
  sites: [origin],
  side: 'right',
}
async function settings(c: Ctx, requireEnabled = true) {
  const [row] = await c.q(
    "select id,status,config from connections where workspace_id=$1 and channel='webchat' and account='website'",
    [c.wid]
  )
  const parsed = brand.safeParse(row?.config)
  const enabled = row?.status === 'connected' && parsed.success
  if (requireEnabled && !enabled) fail('Website chat unavailable', 404)
  return { id: row?.id, enabled, config: parsed.success ? parsed.data : defaults }
}

export const widgetActions: Record<string, Action> = {
  'inbox/widget': {
    role: 'admin',
    read: true,
    run: async (c) => ({ ...(await settings(c, false)), url: base(c.wid) }),
  },
  'inbox/widget-save': {
    role: 'admin',
    run: async (c, b) => {
      const { config, enabled } = z.object({ config: brand, enabled: z.boolean() }).parse(b)
      await c.q(
        `insert into connections(channel,name,account,status,config) values('webchat','Website chat','website',$1,$2)
      on conflict(workspace_id,channel,account) do update set config=excluded.config,status=excluded.status,updated_at=clock_timestamp()`,
        [enabled ? 'connected' : 'disconnected', config]
      )
      await c.emit('widget.updated', { enabled })
      return { ok: true }
    },
  },
}

// No chat content or visitor credentials ever enter the host page.
function loader(url: string, config: Branding) {
  return `(function(){
  'use strict';
  var url=${JSON.stringify(url)}, side=${JSON.stringify(config.side)}, base=new URL(url).origin;
  function init(){
    var toggle=document.createElement('button'), frame=document.createElement('iframe');
    toggle.type='button';
    toggle.textContent='Chat';
    toggle.setAttribute('aria-expanded','false');
    toggle.setAttribute('aria-label','Open chat');
    toggle.style.cssText='position:fixed;bottom:18px;z-index:2147483646;background:${config.color};color:${ink(config.color)};font:600 15px system-ui;border:0;border-radius:28px;box-shadow:0 5px 20px #030a2833;cursor:pointer;padding:15px 24px';
    frame.title='Website chat';
    frame.referrerPolicy='origin';
    frame.style.cssText='display:none;position:fixed;bottom:18px;z-index:2147483647;width:min(380px,calc(100vw - 32px));height:min(590px,calc(100dvh - 36px));border:0;border-radius:19px;box-shadow:0 12px 60px #030a2844;background:white';
    toggle.style[side]=frame.style[side]='16px';
    toggle.onclick=function(){
      if(!frame.src) frame.src=url+'/frame';
      else frame.contentWindow.postMessage('widget:open',base);
      frame.style.display='block'; toggle.style.display='none';
      toggle.setAttribute('aria-expanded','true'); frame.focus();
    };
    window.addEventListener('message',function(e){
      if(e.origin!==base||e.source!==frame.contentWindow||e.data!=='widget:close') return;
      frame.style.display='none'; toggle.style.display='block';
      toggle.setAttribute('aria-expanded','false'); toggle.focus();
    });
    document.body.append(toggle,frame);
  }
  if(document.body) init(); else document.addEventListener('DOMContentLoaded',init,{once:true});
})();`
}
function ink(hex: string) {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)))
  return r * 0.2126 + g * 0.7152 + b * 0.0722 > 0.179 ? '#000' : '#fff'
}
function frameBody(nonce: string, config: Branding, url: string, site: string, ticket: string) {
  const data = JSON.stringify({
    title: config.title,
    welcome: config.welcome,
    url,
    site,
    ticket,
    cookie: hash(url + '|' + site).slice(0, 32),
  }).replace(/</g, '\\u003c')
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Website chat</title><style nonce="${nonce}">
  *{box-sizing:border-box}body{margin:0;display:flex;flex-direction:column;height:100dvh;font:14px/1.5 system-ui;background:white;color:#17182b}
  header{display:flex;padding:18px;align-items:center;gap:12px;background:${config.color};color:${ink(config.color)}}
  header div{flex:1;overflow-wrap:anywhere}h1{font:650 18px/1.3 system-ui;margin:0 0 3px}small{font-size:12px}
  button,input{font:inherit}button{cursor:pointer;border:0;background:none;color:inherit;font-weight:600;padding:10px}
  button:disabled{opacity:.6;cursor:default}#close{font-size:24px;line-height:1}#end{font-size:12px;color:#52566a;align-self:center}
  main{flex:1;overflow-y:auto;padding:14px;min-height:0}article{width:fit-content;max-width:86%;white-space:pre-wrap;overflow-wrap:anywhere;margin:8px 0;padding:10px 14px;background:#f2f3f8;border-radius:14px 14px 14px 3px}
  article.mine,form button{border-radius:14px 14px 3px 14px;background:${config.color};color:${ink(config.color)};margin-left:auto}
  article button,article a{display:block;margin-top:6px;color:inherit;text-align:left;text-decoration:underline;padding:3px 0}
  article img{max-width:100%;border-radius:8px}#status{padding:0 16px;color:#a01b37;font-size:13px}
  form{display:flex;gap:8px;padding:10px 12px;border-top:1px solid #e3e6ee}input{flex:1;min-width:0;border:none;padding:10px;font-size:16px}
  form button{border-radius:9px;padding:10px 16px}
  </style></head><body><header><div><h1 id="title"></h1><small id="hours"></small></div><button id="close" aria-label="Close chat">×</button></header>
  <main id="history" aria-label="Conversation" role="log"></main>
  <div id="status" role="status"></div><form><input required maxlength="3000" aria-label="Message" placeholder="Write a message…" autocomplete="off"><button>Send</button></form>
  <button id="end">Start a new chat on this device</button>
  <script nonce="${nonce}">const cfg=${data};${widgetClient}</script></body></html>`
}

const widgetClient = String.raw`
const byId=id=>document.getElementById(id),form=document.querySelector('form'),field=form.querySelector('input'),historyBox=byId('history');
const storageKey='ov.chat.'+cfg.url+'.'+cfg.site;
function visitor(reset){
  try{
    const stored=JSON.parse(localStorage.getItem(storageKey));
    if(!reset && stored && stored.expires>Date.now()) return stored.secret;
  }catch{}
  // A partitioned, site-specific cookie can remain available when third-party
  // localStorage is blocked. The application session cookie is never used.
  const cookieName='__Host-ovchat-'+cfg.cookie+'=';
  if(!reset && location.protocol==='https:'){
    try{
      const stored=document.cookie.split('; ').find(c=>c.startsWith(cookieName))?.slice(cookieName.length);
      if(stored && /^[0-9a-f-]{72}$/.test(stored))return stored;
    }catch{}
  }
  const secret=crypto.randomUUID()+crypto.randomUUID();
  let persisted=false;
  try{localStorage.setItem(storageKey,JSON.stringify({secret,expires:Date.now()+2592000000}));persisted=true}catch{}
  if(location.protocol==='https:' && (!persisted || reset)){
    try{document.cookie=cookieName+secret+'; Max-Age=2592000; Path=/; SameSite=None; Secure; Partitioned'}catch{}
  }
  return secret;
}
let secret=visitor(false),active=true,busy=false,last='',pending=null,generation=0;
byId('title').textContent=cfg.title;
function closeChat(){active=false;parent.postMessage('widget:close',cfg.site)}
byId('close').onclick=closeChat;
document.addEventListener('keydown',e=>{if(e.key==='Escape') closeChat()});
addEventListener('message',e=>{if(e.origin===cfg.site && e.source===parent && e.data==='widget:open'){active=true;field.focus();sync()}});
byId('end').onclick=()=>{
  if(busy)return;
  if(!byId('end').dataset.confirm){
    byId('end').dataset.confirm='1';
    byId('end').textContent='Confirm and forget this chat on this device';
    setTimeout(()=>{delete byId('end').dataset.confirm;byId('end').textContent='Start a new chat on this device'},5000);
    return;
  }
  delete byId('end').dataset.confirm;byId('end').textContent='Start a new chat on this device';
  secret=visitor(true);generation++;last='';pending=null;field.value='';historyBox.replaceChildren();sync();
};
function node(tag,body,container){
  const el=document.createElement(tag);el.textContent=body;container.append(el);return el
}
function link(container,title,raw){
  try{
    const url=new URL(raw);
    if(url.protocol!=='https:' && url.origin!==location.origin) return;
    const a=node('a',title,container);a.href=url.href;a.target='_blank';a.rel='noopener noreferrer'
  }catch{}
}
function render(payload){
  byId('hours').textContent=payload.open?'Within support hours':'Outside support hours · Leave a message';
  const key=Math.floor(Date.now()/600000)+'-'+payload.messages.map(m=>m.id).join(',');
  if(last===key && historyBox.childElementCount) return;
  const follow=historyBox.scrollHeight-historyBox.scrollTop-historyBox.clientHeight<48;
  const items=document.createDocumentFragment();
  node('article',cfg.welcome,items);
  for(const m of payload.messages){
    const bubble=node('article',m.body,items);
    if(m.direction==='in') bubble.className='mine';
    if(m.media && m.media.url) link(bubble,m.media.name||'Open attachment',m.media.url);
    for(const item of m.carousel||[]){
      const card=node('div','',bubble);
      if(typeof item.image==='string' && item.image.startsWith('https://')){
        const img=node('img','',card);img.alt='';img.loading='lazy';img.referrerPolicy='no-referrer';img.src=item.image;
      }
      node('strong',item.title,card);
      if(item.subtitle) node('div',item.subtitle,card);
      if(item.url) link(card,'View details',item.url)
    }
    for(const choice of [...(m.buttons||[]),...(m.replies||[])]){
      const button=node('button',choice,bubble);
      button.onclick=()=>{if(!busy){field.value=choice;form.requestSubmit()}}
    }
  }
  historyBox.replaceChildren(items);
  if(follow || !last)historyBox.scrollTop=historyBox.scrollHeight;
  last=key;
}
async function sync(message){
  if(!active || (!message && (document.hidden||busy))) return;
  const current=++generation;
  try{
    const res=await fetch(cfg.url+'/chat',{method:'POST',credentials:'omit',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({ticket:cfg.ticket,secret,message}),signal:AbortSignal.timeout(15000)});
    if(!res.ok)throw new Error(res.status===403?'Reload this page to continue.':res.status===429?'Please wait a moment before sending again.':'Connection interrupted. Please try again.');
    const data=await res.json();if(current!==generation)return;
    render(data);
    if(message){pending=null;field.value='';historyBox.scrollTop=historyBox.scrollHeight}
    if(!pending)byId('status').textContent='';
  }catch(e){if(current===generation) byId('status').textContent=e.message || 'Unable to connect.'}
}
form.onsubmit=async e=>{
  e.preventDefault();
  const text=field.value.trim();
  if(busy||!text)return;
  busy=true;field.disabled=true;form.querySelector('button').disabled=true;
  if(!pending || pending.text!==text)pending={key:crypto.randomUUID(),text};
  await sync(pending);
  busy=false;field.disabled=false;form.querySelector('button').disabled=false;field.focus();
};
document.addEventListener('visibilitychange',()=>{if(!document.hidden)sync()});
sync();setInterval(sync,4500);
`

const body = z.object({
  ticket: z.string().min(1).max(2000),
  secret: z.string().regex(/^[0-9a-f-]{72}$/i),
  message: z.object({ key: z.uuid(), text: z.string().trim().min(1).max(3000) }).optional(),
})
const common = {
  'cache-control': 'private,no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
}
export function widgetRoutes(app: FastifyInstance, receive: typeof inbound, getHours: typeof hours) {
  app.get('/api/v1/widget/:wid/loader.js', async (req, reply) => {
    const { wid } = workspace.parse(req.params)
    const { config } = await tenant(wid, (c) => settings(c))
    return reply
      .headers({ ...common, 'cross-origin-resource-policy': 'cross-origin' })
      .type('application/javascript; charset=utf-8')
      .send(loader(base(wid), config))
  })
  app.get('/api/v1/widget/:wid/frame', async (req, reply) => {
    const { wid } = workspace.parse(req.params)
    const { config } = await tenant(wid, (c) => settings(c))
    let site = ''
    try {
      site = new URL(req.headers.referer || '').origin
    } catch {}
    if (!config.sites.includes(site) && site !== origin) fail('Website origin not permitted', 403)
    const nonce = randomBytes(18).toString('base64')
    const ticket = seal(JSON.stringify({ purpose: 'webchat', site, wid, expires: Date.now() + 86400000 }))
    reply.removeHeader('x-frame-options')
    return reply
      .headers({
        ...common,
        'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; img-src https:; base-uri 'none'; form-action 'none'; frame-ancestors ${site}`,
        'cross-origin-resource-policy': 'cross-origin',
      })
      .type('text/html; charset=utf-8')
      .send(frameBody(nonce, config, base(wid), site, ticket))
  })
  app.post('/api/v1/widget/:wid/chat', { bodyLimit: 18000 }, async (req, reply) => {
    const { wid } = workspace.parse(req.params)
    const { ticket, secret, message } = body.parse(req.body)
    if (req.headers.origin !== origin) fail('Invalid chat origin', 403)
    let site: string
    try {
      const token = JSON.parse(unseal(ticket))
      if (token.purpose !== 'webchat' || token.wid !== wid || !(token.expires > Date.now())) throw new Error()
      site = token.site
    } catch {
      fail('Invalid chat session', 403)
    }
    reply.headers(common)
    return tenant(wid, async (c) => {
      const { id: connectionId, config } = await settings(c)
      if (!config.sites.includes(site) && site !== origin) fail('Website origin not permitted', 403)
      const address = hash(JSON.stringify([wid, site, secret]))
      if (message) {
        // An atomic token bucket permits short bursts, then 20 messages per minute per IP.
        const [slot] = await c.q(
          `insert into rate_slots(key,next_at) values($1,clock_timestamp()+interval '3 seconds')
          on conflict(workspace_id,key) do update set next_at=greatest(clock_timestamp(),rate_slots.next_at)+interval '3 seconds'
          where rate_slots.next_at<clock_timestamp()+interval '30 seconds' returning key`,
          [
            'widget:' +
              hash(wid + String((process.env.TRUST_PROXY === '1' && req.headers['x-real-ip']) || req.ip)),
          ]
        )
        if (!slot) fail('Please wait a moment', 429)
        await receive(c, {
          channel: 'webchat',
          eventId: address + ':' + message.key,
          connectionId,
          address,
          text: message.text,
          name: 'Visitor ' + address.slice(0, 5).toUpperCase(),
        })
      }
      const messages = await c.q(
        `select m.id,m.direction,m.body,m.media,m.meta->'buttons' buttons,m.meta->'quickReplies' replies,
        m.meta->'carousel' carousel,f.id attachment_id
        from identities i join conversations v on v.identity_id=i.id and v.workspace_id=i.workspace_id
        join messages m on m.conversation_id=v.id and m.workspace_id=v.workspace_id
        left join inbox_files f on f.workspace_id=m.workspace_id and f.message_id=m.id
        where i.workspace_id=$1 and i.connection_id=$2 and i.channel='webchat' and i.address=$3
        and (m.direction='in' or (m.direction='out' and m.status in ('sent','delivered','read','demo')))
        order by m.created_at desc,m.id desc limit 80`,
        [wid, connectionId, address]
      )
      return { open: isOpen(await getHours(c)), messages: messages.reverse().map((m) => addDownload(c, m)) }
    })
  })
}
