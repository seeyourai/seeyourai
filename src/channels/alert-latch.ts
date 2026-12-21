// The mark in an agent's state folder while its owner has been told that a channel does not start (launch.ts writes it).

/** One outage = one operator alert; removed when the channel recovers. */
export const CHANNEL_ALERT_LATCH = 'channel_giveup_alerted'
