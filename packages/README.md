# Packages

Reusable parts of seeyourai that other projects can build on. Each folder is a
package with its own build. It is made from seeyourai's own source, so it
behaves the same as it does inside the harness.

| Package | What it is for |
| --- | --- |
| [`talk-sdk`](talk-sdk) | Add voice and text chat with a seeyourai bot to your own app or website. |
| [`buddy-sdk`](buddy-sdk) | Show a talking buddy (a 3D model, a face, an orb) that follows a conversation: when it listens, thinks and speaks, its mouth, and its feelings. |

Packages are released together with seeyourai under the same version tag
(`vYYYY.M.N`). Nothing is published to a registry: you build a package at a
release tag and keep the result in your own project.
