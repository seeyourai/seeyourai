// Every picture in docs/media, and how it is made: one scene per file (scene-kit.ts), grouped by
// the example machine it is taken on (scenes/<group>.ts, stages.ts). The files that are NOT made
// here are in SKIPPED, each with the reason and what makes it instead.
//
// This file only lists scenes; it imports no browser and starts nothing, so a test can read it.

import type { Scene } from './scene-kit.ts'
import { scenes as about } from './scenes/about.ts'
import { scenes as harnessSwitch } from './scenes/harness-switch.ts'
import { scenes as antigravity } from './scenes/antigravity.ts'
import { scenes as grok } from './scenes/grok.ts'
import { scenes as codex } from './scenes/codex.ts'
import { scenes as appNotice } from './scenes/app-notice.ts'
import { scenes as accessLock } from './scenes/access-lock.ts'
import { scenes as pairingOnly } from './scenes/pairing-only.ts'
import { scenes as board } from './scenes/board.ts'
import { scenes as botList } from './scenes/bot-list.ts'
import { scenes as brokenBot } from './scenes/broken-bot.ts'
import { scenes as buddy } from './scenes/buddy.ts'
import { scenes as canvas } from './scenes/canvas.ts'
import { scenes as capacity } from './scenes/capacity.ts'
import { scenes as chatMedia } from './scenes/chat-media.ts'
import { scenes as chatShared } from './scenes/chat-shared.ts'
import { scenes as chatHistory } from './scenes/chat-history.ts'
import { scenes as chatStatus } from './scenes/chat-status.ts'
import { scenes as chatTicks } from './scenes/chat-ticks.ts'
import { scenes as botRuns } from './scenes/bot-runs.ts'
import { scenes as skills } from './scenes/skills.ts'
import { scenes as callSpeed } from './scenes/call-speed.ts'
import { scenes as dashboardVersion } from './scenes/dashboard-version.ts'
import { scenes as chatCode } from './scenes/chat-code.ts'
import { scenes as chatMarkdown } from './scenes/chat-markdown.ts'
import { scenes as chatAttach } from './scenes/chat-attach.ts'
import { scenes as chatReply } from './scenes/chat-reply.ts'
import { scenes as chatEdit } from './scenes/chat-edit.ts'
import { scenes as chatDecision } from './scenes/chat-decision.ts'
import { scenes as chatTrimmed } from './scenes/chat-trimmed.ts'
import { scenes as computers } from './scenes/computers.ts'
import { scenes as demo } from './scenes/demo.ts'
import { scenes as devices } from './scenes/devices.ts'
import { scenes as fixes } from './scenes/fixes.ts'
import { scenes as home } from './scenes/home.ts'
import { scenes as homeChannels } from './scenes/home-channels.ts'
import { scenes as boards } from './scenes/boards.ts'
import { scenes as botGroups } from './scenes/bot-groups.ts'
import { scenes as brainFolder } from './scenes/brain-folder.ts'
import { scenes as leadBot } from './scenes/lead-bot.ts'
import { scenes as botUsername } from './scenes/bot-username.ts'
import { scenes as newBot } from './scenes/new-bot.ts'
import { scenes as notifyRow } from './scenes/notify-row.ts'
import { scenes as ownAvatar } from './scenes/own-avatar.ts'
import { scenes as scheduleRuns } from './scenes/schedule-runs.ts'
import { scenes as scheduleTimeline } from './scenes/schedule-timeline.ts'
import { scenes as settings } from './scenes/settings.ts'
import { scenes as pictureImage } from './scenes/picture-image.ts'
import { scenes as speechProvider } from './scenes/speech-provider.ts'
import { scenes as permissions } from './scenes/permissions.ts'
import { scenes as remoteTabs } from './scenes/remote-tabs.ts'
import { scenes as rightNow } from './scenes/right-now.ts'
import { scenes as cardPreview } from './scenes/card-preview.ts'
import { scenes as talkCallChat } from './scenes/talk-call-chat.ts'
import { scenes as talkChat } from './scenes/talk-chat.ts'
import { scenes as talkMute } from './scenes/talk-mute.ts'
import { scenes as talkOpen } from './scenes/talk-open.ts'
import { scenes as talkWide } from './scenes/talk-wide.ts'
import { scenes as terminalAttach } from './scenes/terminal-attach.ts'
import { scenes as terminalFull } from './scenes/terminal-full.ts'
import { scenes as browserView } from './scenes/browser-view.ts'
import { scenes as updateBanner } from './scenes/update-banner.ts'
import { scenes as whatsNew } from './scenes/whats-new.ts'
import { scenes as tlsSelfSigned } from './scenes/tls-self-signed.ts'
import { scenes as httpsOnly } from './scenes/https-only.ts'
import { scenes as iphoneSafeArea } from './scenes/iphone-safe-area.ts'

export type { Scene } from './scene-kit.ts'

export const scenes: Scene[] = [...demo, ...home, ...board, ...rightNow, ...cardPreview, ...remoteTabs, ...botList, ...homeChannels, ...antigravity, ...harnessSwitch, ...grok, ...codex, ...brokenBot, ...computers, ...fixes, ...newBot, ...scheduleRuns, ...scheduleTimeline, ...talkOpen, ...talkChat, ...talkCallChat, ...canvas, ...talkMute, ...talkWide, ...chatMedia, ...chatShared, ...chatHistory, ...chatStatus, ...chatTicks, ...botRuns, ...chatAttach, ...chatReply, ...chatEdit, ...chatDecision, ...chatTrimmed, ...chatCode, ...chatMarkdown, ...callSpeed, ...dashboardVersion, ...capacity, ...settings, ...pictureImage, ...about, ...speechProvider, ...leadBot, ...brainFolder, ...boards, ...botGroups, ...ownAvatar, ...permissions, ...buddy, ...appNotice, ...notifyRow, ...updateBanner, ...terminalAttach, ...terminalFull, ...browserView, ...botUsername, ...skills, ...whatsNew, ...devices, ...tlsSelfSigned, ...httpsOnly, ...iphoneSafeArea, ...accessLock, ...pairingOnly]

/** In docs/media, not made by a scene: why, and what makes it. */
export const SKIPPED: Record<string, string> = {
  'tour.webp': 'the poster of tour.mp4, a frame of the recorded screen tour: `examples/demo/record tour`',
  'setup-minute.webp': 'the poster of the setup video (install, Claude sign-in, first bot), a frame of the recording: `examples/demo/record setup-minute`',
  'film-poster.jpg': 'the first frame of the edited film with music (seeyour.ai/media/film.mp4), which is cut outside this repo',
}
