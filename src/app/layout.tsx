import '@fontsource-variable/inter/index.css'
import '@fontsource-variable/manrope/index.css'
import './globals.css'
export const dynamic = 'force-dynamic'
export const metadata = {
  title: 'Ownvero · Conversations',
  description: 'Manage your conversations, automations and audience in Ownvero.',
}
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  )
}
