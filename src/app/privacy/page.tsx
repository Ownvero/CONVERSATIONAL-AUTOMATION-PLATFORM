import { notFound } from 'next/navigation'

export const metadata = { title: 'Instagram privacy policy · Ownvero Conversations' }
export default function Privacy() {
  const operator = process.env.PRIVACY_OPERATOR?.trim()
  const email = process.env.PRIVACY_EMAIL?.trim()
  if (!operator || !email || !/^\S+@[^@]+\.\S+$/.test(email) || process.env.NEXT_PUBLIC_OWNVERO_DEMO === '1')
    notFound()
  return (
    <main
      style={{ margin: '48px auto', maxWidth: 720, padding: '0 24px', fontSize: 16, lineHeight: 1.7 }}
      className="stack"
    >
      <strong style={{ color: 'var(--primary)' }}>Ownvero Conversations</strong>
      <h1 style={{ fontSize: 30, fontWeight: 700 }}>Instagram privacy policy</h1>
      <p>
        {operator} operates this installation and can answer privacy requests at{' '}
        <a style={{ textDecoration: 'underline' }} href={'mailto:' + email}>
          {email}
        </a>
        .
      </p>
      <h2>
        <strong>What we use and why</strong>
      </h2>
      <p>
        When you connect a professional account, Meta shares the account and business identifiers, username
        and an access token. We encrypt the token to connect your inbox, read comments and send replies. You
        sign in with Meta. We do not collect your Instagram password.
      </p>
      <p>
        If you comment or message a connected business, we may store your Instagram identifier, username,
        comment or message text, attachments, timestamps, message and post identifiers, and the status of
        replies. This lets the business respond, send a requested link, honour opt-outs and prevent duplicate
        replies. A matching comment may trigger a private message and a public reply.
      </p>
      <p>
        For workspace members, we store a name, email, password hash, role, session and security records. We
        use an essential session cookie to keep members signed in.
      </p>
      <h2>
        <strong>Access and retention</strong>
      </h2>
      <p>
        Workspace members with permission can see conversations. We use Meta to receive activity and deliver
        replies, and hosting providers to run the service and store records. Removing a connection clears its
        stored access token. Conversation history and contacts can remain until removed. The workspace’s
        retention settings control message expiry. Delivery records and identifiers used to prevent duplicates
        may be retained separately.
      </p>
      <h2 id="deletion">
        <strong>Request access, correction or deletion</strong>
      </h2>
      <p>
        Email{' '}
        <a style={{ textDecoration: 'underline' }} href={'mailto:' + email}>
          {email}
        </a>{' '}
        with your Instagram username, the business you contacted and your request. For a workspace account,
        use the address on your invitation. Please leave out passwords and access tokens. We may ask you to
        verify your identity before handling your request and will respond by email.
      </p>
      <p>
        Account managers can disconnect in Channels → Instagram → Disconnect and revoke the business
        integration through Meta. Removing data from this installation does not remove copies held by
        Instagram or the people who received a message.
      </p>
    </main>
  )
}
