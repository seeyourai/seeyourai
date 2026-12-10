// Home's rows read the newest message on any channel (stages/home-channels.ts): a Telegram line,
// a mail, a web chat, and a bot on another computer, with its tag and its time. oldbot's computer
// is an older build that sends none, so its row keeps "Tap to chat".

import { pair, type Scene } from '../scene-kit.ts'

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`

export const scenes: Scene[] = [
  ...pair('home-channels', 'Home: each agent\'s last line is its newest message on any channel, tagged', 'home-channels', {
    motion: 'reduce', path: '/',
    ready: `${drawn} && document.body.innerText.includes('Telegram · alex: Are we out of milk?') && document.body.innerText.includes('Mail · helperbot: Parcel locker code')
      && document.body.innerText.includes('You: Add oat milk and lemons.') && document.body.innerText.includes('Telegram · The nightly build passed') && document.body.innerText.includes('Tap to chat')`,
  }),
]
