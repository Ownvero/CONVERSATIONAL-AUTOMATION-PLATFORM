export type PolicyInput = {
  channel: string
  suppressed: boolean
  consent: string
  lastInbound?: Date | string | null
  human?: boolean
  manual?: boolean
  campaign?: boolean
  meta?: any
}
export function allowed({
  channel,
  suppressed,
  consent,
  lastInbound,
  human,
  manual,
  campaign,
  meta = {},
}: PolicyInput): string | null {
  if (suppressed || consent === 'revoked') return 'Contact has opted out.'
  if (human && !manual) return 'A teammate has taken over.'
  if (
    !['email', 'sms', 'telegram', 'whatsapp', 'webchat', 'instagram', 'messenger', 'line', 'viber'].includes(
      channel
    )
  )
    return 'Channel unavailable.'
  if (campaign && consent !== 'granted') return 'Recorded marketing permission is required.'
  if (campaign && !['email', 'sms', 'telegram', 'whatsapp'].includes(channel))
    return 'This channel does not allow broadcasts here.'
  const age = lastInbound ? Date.now() - new Date(lastInbound).getTime() : Infinity
  const recent = age >= 0 && age < 86400000
  if (['instagram', 'messenger'].includes(channel) && meta?.commentId) {
    const elapsed = Date.now() - new Date(meta.commentAt).getTime()
    return elapsed >= 0 && elapsed < 7 * 86400000 && !meta.live
      ? null
      : 'Private reply is outside the permitted window.'
  }
  if (['instagram', 'messenger', 'line', 'viber'].includes(channel) && !recent)
    return 'The 24-hour reply window is closed.'
  if (channel === 'whatsapp' && (meta?.template || !recent || campaign)) {
    if (!meta?.template?.name || !meta?.template?.language)
      return 'An approved WhatsApp template is required.'
    if (consent !== 'granted') return 'WhatsApp opt-in is required.'
  }
  if (['sms', 'email', 'telegram'].includes(channel) && consent !== 'granted' && !recent)
    return 'Permission or a recent inbound message is required.'
  return null
}
