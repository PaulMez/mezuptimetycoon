# Phone testing link (designdoc Module 1, option A)

`index.html` is hosted as a private Claude artifact so it can be played on the phone.

- Link: https://claude.ai/artifact/Cgtjfq8t93YAzzi27CDjHc (opens only for the owner while private)
- Artifact slug: `5ea66a60-905c-4bd9-aa82-e994c1d50abb`

## Updating it

1. Bump `VERSION` in `index.html` for any change you want to see on the phone.
2. Republish **the same artifact**: don't create a new one, or the home-screen shortcut goes stale.
   Ask Claude to republish `index.html` to the slug above (publish_files with `slug` + current `base_version`).
3. Refresh the page on the phone. The version label under the game should show the new number.

## Host notes

- The viewer runs the page in a sandboxed frame, so `alert`/`confirm`/`prompt` and downloads are blocked.
  Destructive buttons (Import, Reset save) use a tap-twice confirm instead, and the save export uses Copy.
- localStorage works per browser but may be missing. Progress also goes through `window.claude.hot`
  snapshots, so a republish reload doesn't lose the game. On load, whichever save is newer wins.
- On the phone: open the link, then use Share › Add to Home Screen (iOS) or ⋮ › Add to Home screen (Android).
