# Brand packs

The name, icon and colours a person sees come from one folder, a **brand pack**. The built-in pack is
`brand/seeyourai/` (See Your AI). To use another, point `SEEYOURAI_BRAND` at a folder; it can live
outside the repo, so a private brand is never committed.

## A pack

```
my-brand/
  brand.json
  icon.svg                          the square app mark (a full tile, 512 x 512 view box)
  icon-small.svg                    optional: a simpler mark for 48 px or less (tab, sidebar logo); without it the full icon is used
```

```json
{
  "id": "mybrand",
  "name": "My Brand",
  "shortName": "My Brand",
  "tagline": "your agents",
  "command": "mybrand",
  "accent":  { "from": "#2563eb", "to": "#14b8a6" },
  "primary": { "dark": "#3b82f6", "light": "#1d4ed8" }
}
```

`tagline`, `shortName` and `command` are optional. A missing or invalid field takes the built-in value.

## Switch the dashboard and the CLI banner

Set `SEEYOURAI_BRAND` for the daemon (the environment its service starts with) and restart it:

```
SEEYOURAI_BRAND=/absolute/path/to/my-brand seeyourai daemon restart
```

A value that is a plain id (`mybrand`) means `brand/<id>/` in the checkout. A folder that cannot be read is
ignored and the built-in pack is used. The pack sets the page title, the wordmark, the favicon and PWA
icon, the install name, the sign-in page and the colours of the logo tile and the primary button, and
the first line of `seeyourai --help`. Command names, environment variables, folders and file paths
never change.

## A command alias

`command` in `brand.json` makes `install.sh` link that name next to `seeyourai`, to it (with
`SEEYOURAI_BRAND` set to the pack, as above). `seeyourai` always stays, and a real file or folder of that
name is never replaced. `seeyourai uninstall` removes the link too.

## Android

The app's name and launcher icon come from a pack when the app is built:

```
cd apps/android && ./gradlew :androidApp:assembleDebug -PbrandDir=/absolute/path/to/my-brand
```

`-PbrandDir` defaults to the repo's `brand/seeyourai`. `name` becomes the app name and the two `accent`
colours the launcher background. The foreground is the built-in eye unless the pack has
`android/ic_launcher_foreground.xml` (a 108dp adaptive-icon vector). The application id and package
names never change.
