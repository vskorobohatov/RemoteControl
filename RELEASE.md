# Release

How to ship a new version of RemoteControl. A release is a git branch named `release_<version>`
whose `package.json` carries that version, and the host machine pulls it through the
**Self-update** panel on the Settings page. The mechanism itself (restart modes, limits) is
documented in [SETUP.md - Self-update](SETUP.md#6-self-update); this file is only the procedure.

## Before you release

- [ ] You are on `main` and it is up to date: `git checkout main && git pull --ff-only`.
- [ ] The working tree is clean (the tree must also be clean on the **host**, or the update there will refuse to move).
- [ ] Everything passes:

      npm run typecheck
      npm run test
      npm run build

- [ ] Pick the next version. Branches are compared as versions, never as strings (`release_0.10` is newer than `release_0.9`), and the host only offers branches **strictly higher** than its running `package.json` version. Use semver: patch for fixes, minor for features, major for breaking changes (config migrations, removed endpoints).

## Publish

```bash
# 1. Bump the version, commit and tag it (creates the v<version> tag and a "release v<version>" commit).
npm version 0.7.4 -m "release v%s"

# 2. Cut the release branch named after the full version.
git branch release_0.7.4

# 3. Push the branch and the tag.
git push origin main --follow-tags
git push origin release_0.7.4
```

Branch naming must satisfy `update.release_pattern` (default `^release_(\d+\.\d+(?:\.\d+)?)$`). The repository's convention is the **full version**, matching the tag. Check what the host will see with `git ls-remote --heads origin 'refs/heads/release_*'`.

## Deploy on the host

1. Open the dashboard and go to **Settings**.
2. Press **Check for updates** — the new release branch should be listed as the target.
3. Press **Update now**. The runner works in its own process; watch the steps in the panel or in `logs/update.log` on the host.
4. The page reloads itself once the new server answers.

What runs under the hood: `git fetch`, `git checkout release_<version>`, `git pull --ff-only`, `npm install` (only when manifests changed), `npm run build`, restart. Never a merge — a diverged history stops the update instead of creating a merge commit.

## Verify

- [ ] The footer of every page shows the new version.
- [ ] The Self-update panel reports the run as successful.
- [ ] Smoke-check the app: sign in, dashboard metrics stream, service start/stop.
- [ ] If the release touched `config/`, compare the host's `config/config.yaml` with `config/config.yaml.example` for new or renamed keys.

## Rollback

There is no one-click rollback. To go back, move the host checkout onto the previous release branch and rebuild:

```bash
# on the host, in the checkout
git checkout release_0.7.3
npm install && npm run build
systemctl --user restart remotecontrol   # or however the server is started
```

The next `Check for updates` will only offer branches higher than the running version, so rolling back by hand also re-arms the forward update to the newer branch.

## Release notes

Keep them in the tag: add highlights with `git tag -a v<version> -m "..."` before pushing, or edit the tag afterwards (`git tag -a -e`). A short `changed / fixed / added` list is enough — the update panel shows the commits a run carried anyway.
