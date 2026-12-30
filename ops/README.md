# Running Lumen on an always-on Mac

Lumen runs on one Mac and listens on `localhost` only. Another Mac reaches it through an SSH tunnel. It has no login, so do not open its port to the network.

## First setup

1. Stop any Lumen that is already running.
2. Copy its data folder somewhere safe before anything else (`data/` inside the project, unless you set `LUMEN_DATA`).
3. In the project folder, install the packages:

```bash
npm ci
```

4. Look at what would be installed:

```bash
ops/install-macos.sh --backups "$HOME/Backups/lumen" --print
```

5. Install it. If your chats are still inside the project, it stops and shows the copy command.

```bash
ops/install-macos.sh --backups "$HOME/Backups/lumen"
```

The data goes to `~/Library/Application Support/Lumen/data`, outside the project, so git commands cannot touch it. Use `--data` for another place. Run the installer from a normal login session: over SSH the Keychain can be locked.

## From another Mac

Replace `mini` with the SSH name of the Mac that runs Lumen.

```bash
ssh -N -L 3100:127.0.0.1:3100 mini
```

Then open `http://localhost:3100`.

## Logs, stop and start

```bash
tail -f ~/Library/Logs/Lumen/lumen.log
```

```bash
launchctl bootout gui/$(id -u)/local.lumen.server
```

```bash
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.lumen.server.plist
```

After a crash it restarts within 30 seconds. If it refuses to start, the log says why.

## Backup and restore

A backup runs at 03:17, or when the Mac next wakes. The result is in `~/Library/Logs/Lumen/backup.log`. Old backups are never deleted, so check the folder size now and then. API keys are **not** in the backup: they stay in the Keychain. Run one now:

```bash
launchctl kickstart gui/$(id -u)/local.lumen.backup
```

A restore goes into a new folder and never replaces your data:

```bash
node ops/restore.js "$HOME/Backups/lumen/<file>.tar.gz" "$HOME/lumen-restored"
```

It prints the command that opens the copy on another port. To switch to it, run the installer again with `--data`.

## Update and roll back

Run a backup and note the current version first:

```bash
git rev-parse --short HEAD
```

```bash
git pull --ff-only && npm ci
```

```bash
launchctl kickstart -k gui/$(id -u)/local.lumen.server
```

To go back, check out the version you noted, then run `npm ci` and restart again:

```bash
git checkout <version>
```
