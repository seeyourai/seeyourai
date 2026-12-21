// Pictures: how an agent looks. A letter, an emoji, an uploaded picture or a 3D avatar with a still of it, kept in the agent's own folder.
//
//   await pictureImage(botDir)        the uploaded picture, or null
//   await ownStill(botDir)            the still of the agent's own avatar, or null
//   stillType(bytes)                  is this really a picture we show? (read from the bytes, never from its name)
//
// What a setting means and how it is drawn is in ./view.ts (no files, for the page); the routes and the command are in ./app.ts.

export { MAX_STILL_BYTES, ownStill, stillType } from './avatar.ts'
export { pictureImage } from './image.ts'
