---
name: snapshot-mac
description: >-
  Bring the app list (apps/Brewfile) and the macOS preferences (macos/settings.toml) of this repo up to date with this Mac. Use when Kubo installed or removed apps, changed something in System Settings, or says "update the app list", "save my settings", "add this setting to the dotfiles", "sync the dotfiles with my Mac", "is the Brewfile current". Not for setting up a new Mac, which is ./_setup.py, and not for upgrading packages, which is the `update` command.
---

# Snapshot this Mac

Both files are snapshots of this Mac, and nothing updates them by itself. **The repo is
public**, so every new line is published: he sees the diff before a commit, and nothing is
pushed without his word.

Do the half he asked for, or both when he did not say. Start from a clean
`git status --short apps macos`, or his own edits get mixed into the snapshot.

## Apps

```sh
brew bundle dump --force --file=apps/Brewfile
git diff apps/Brewfile
```

- **A line that comes back may have been cut on purpose.** The dump writes everything. For
  each added line run `git log --oneline -S'"NAME"' -- apps/Brewfile`: more than no commit
  means it was in the file before. Ask before keeping it.
- **A removed line** is fine if the app is gone. If a scope still needs it, `./_setup.py check`
  names it as missing: tell him.

The dump does not see the App Store or apps from a website. Those are two lines in `manual`
in `apps/_setup.toml`. Compare them with:

```sh
for app in /Applications/*.app; do
    [ -d "$app/Contents/_MASReceipt" ] && basename "$app" .app
done
```

An app in `/Applications` that is in neither list came from its own site, from Steam, or with
macOS. Ask which, unless it is obvious.

## Settings he already tracks

```sh
macos/apply.py --save
git diff macos/settings.toml
```

It copies the current values of the settings in the file, and keeps the comments. Fix a
comment that no longer describes its value. Never run `macos/apply.py` without `--save`, or
`./_setup.py macos`, before saving: both write the old values back over his change.

## A setting that is not in the file

Find out what Apple calls it by comparing before and after:

```sh
dir="$(mktemp -d)"
snap() {
    for domain in NSGlobalDomain com.apple.dock com.apple.finder com.apple.screencapture \
        com.apple.WindowManager com.apple.menuextra.clock com.apple.symbolichotkeys \
        com.apple.AppleMultitouchTrackpad com.apple.HIToolbox; do
        defaults read "$domain" 2>/dev/null
    done >"$dir/$1"
}
snap before
```

Ask him to change it in System Settings, or to switch it back and forth if it is changed
already. Then `snap after`, and `diff "$dir/before" "$dir/after"`.

- **Name the domains, never loop over `defaults domains`.** That reads other apps' settings,
  and macOS then asks him for access to his music and more.
- Nothing in the diff: add the app's own domain, or try `defaults -currentHost read`.
  `apply.py` does not write those, nor settings that need root. They become a line in
  `manual` in `macos/_setup.toml`.
- Leave out what macOS writes by itself: time stamps, window positions, counters, `last-`.

Add it under its domain with the type of `defaults read-type DOMAIN KEY`: a float needs its
point, `48.0`. Give it a comment only where name and value do not explain themselves.
`macos/apply.py` must then print nothing.

## Before the commit

1. **Look for what should not be public** in the added lines: names, addresses, servers,
   tokens, paths into client work. Name what you find, and let him decide.
2. Show him the diff in short: what was added, removed and changed.
3. Commit `apps` and `macos` separately, as `CLAUDE.md` says. Something he wants out has to
   go before the first push: after that it stays in the public history.
