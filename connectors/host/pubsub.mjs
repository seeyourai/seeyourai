// Pull Google Chat events from a Cloud Pub/Sub subscription (REST v1). Outbound HTTPS
// only: nothing listens, so the computer needs no public URL and no open port.
export const PUBSUB_SCOPE = 'https://www.googleapis.com/auth/pubsub'
const BASE = 'https://pubsub.googleapis.com/v1'
const SUBSCRIPTION = /^projects\/[a-z][a-z0-9-]{4,28}[a-z0-9]\/subscriptions\/[A-Za-z][A-Za-z0-9._~+%-]{2,254}$/

export function checkSubscription(name) {
  if (!SUBSCRIPTION.test(String(name ?? ''))) throw new Error(`pubsub.subscription must look like projects/<project-id>/subscriptions/<name>, got "${name}"`)
  return name
}

export function createPuller({ subscription, getToken, fetchImpl }) {
  checkSubscription(subscription)
  async function call(verb, body, signal) {
    const res = await fetchImpl(
      new Request(`${BASE}/${subscription}:${verb}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${await getToken()}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      }),
    )
    if (!res.ok) throw new Error(`Pub/Sub ${verb} failed: ${res.status} ${(await res.text()).slice(0, 300)}`)
    return res.json()
  }
  return {
    /** Up to `max` messages: [{ ackId, messageId, event | null, error? }]. */
    async pull(max = 10, signal) {
      const j = await call('pull', { maxMessages: max }, signal)
      return (j.receivedMessages ?? []).map(m => {
        const out = { ackId: m.ackId, messageId: m.message?.messageId }
        try {
          out.event = JSON.parse(Buffer.from(m.message?.data ?? '', 'base64').toString('utf8'))
        } catch {
          out.event = null
          out.error = 'message data is not JSON'
        }
        return out
      })
    },
    async ack(ackIds) {
      if (ackIds.length) await call('acknowledge', { ackIds })
    },
  }
}
