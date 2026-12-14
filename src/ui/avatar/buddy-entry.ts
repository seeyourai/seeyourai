// The 3D renderer of the avatars (Buddy SDK's, with three.js), as a bundle of its own (/buddy.js, built like /xterm.js):
// BotAvatar.tsx imports it when an avatar is drawn, so the page every chat opens with carries none of it.

export * from 'buddysdk/three'
