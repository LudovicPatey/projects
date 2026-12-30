# Backup and restoration

A backup is one `.zip` archive containing **all platform data**: every application table (projects, users,
conversations with who can read them (`visibility`: chosen people, or the whole project), the work each cited result comes from, as people named it (`fact_cited_works`), the live chat (`chat_messages`: the project room and direct chats between two members, removed messages included; `chat_reads`: what each person has read), comments, facts, reviews, other proofs of facts and their reviews, repairs of proofs, corrections of statements and the facts they superseded, variants of facts asked by members (`fact_supersessions.relation`), the project notation and facts rewritten in it, consolidation proposals and subject tags of facts, links from proofs to the cited results they use, AI source checks of cited results, native prover campaigns with their rounds and notes, audit keys (hashes only), questions, strategies, requests to join public projects with their motivation, feedback reports, API key hashes, read state…) and every uploaded file.
The database computes `ai_tasks.result_fact_count` from `result_json` and indexes it for project statistics. The backup stores the original result. The database rebuilds the count when restoring each row.

Each table and file is checked by SHA-256, and each new archive is fully verified before it is kept.

Original titles and revisions remain in `facts` and `fact_revisions`. English titles and intuition are stored alongside the rewritten statement and proof in `fact_rephrasings`. Keep these tables together when restoring. The server can rebuild `fact_browse` and `fact_browse_state` from project data. Clear both together if rebuilding manually. The files of `cache/` in the storage folder are derived the same way and are not backed up: the server computes them again when they are missing.

An archive does **not** contain `config/config.php`, which holds your database password and ORCID secret.
Keep a copy of that file in a password manager.

> **Archives contain private research and personal data.** Treat them like the database itself.
> They are created readable by the owner only, in `projects-data/backups/` on the live site (`storage/backups/` locally), outside the web root.

This is the administrator's full backup. Project members can separately download their own copy of a project with **Download project**, which only contains what they can see and cannot be restored with these tools.

## Automatic copies on members' computers

The AI client can optionally keep dated copies of each project on a member's computer. **This is off until the member turns it on.** It then runs weekly and keeps the last 4 copies per project, unless changed on the **Backups** page or from the command line:

```bash
python3 oq.py backup --on                           # turn automatic backups on
python3 oq.py backup                                # back up once, now
python3 oq.py backup --list
python3 oq.py backup --every-days 7 --keep 4 --folder ~/my-backups
python3 oq.py backup --off
python3 oq.py backup --if-due                       # for cron or another scheduler
```

- Copies go to `~/Open Questions backups/<platform>/` unless you choose a folder. They are readable by your account only.
- Each download is checked (archive integrity, project, SHA-256 of every file) before it is kept. **Older copies are removed only after that**, and a failed backup removes nothing and is retried an hour later.
- Only files named like the client's own backups are ever removed. Copies of a project you have left are kept.
- Automatic backups run while the app or `oq.py run` is open, and catch up at the next start.

These are the same member copies as **Download project**. They protect a member's readable data, including files, but **cannot be restored with `bin/restore.php`** and exclude other people's private conversations (whole-project conversations are included for every member). They do not replace the administrator's full backup below.

The server reads the facts of a copy a hundred at a time (`src/Ahead.php`), so that the queries of a backup stay few on a host that limits them:
a few dozen per hundred facts, where one query per fact and per kind of data made hundreds of thousands. Any new query in what a fact shows
(`FactController::present`) must go through `Ahead::rows` or `Ahead::same`; a test counts them.

Proof-search chats are ordinary Mail conversations and follow the same visibility rules in member copies. Administrator backups also include `prover_run_mail`, which links each chat to its run and records the question awaiting a reply, and `prover_stops`: the runs an owner stopped, with the reason. `prover_checks` only says which client was given which fact to check; the checks are reviews of the facts.

## Create a backup

```bash
php bin/backup.php
```

The oldest regular backups are then removed, keeping 14 by default (`backup.keep` in the config, or `--keep=30`).

```bash
php bin/backup.php --list
php bin/backup.php --verify oq-backup-20261121-030000.zip
```

| Exit code | Meaning |
|---|---|
| 0 | Backup created and verified |
| 1 | Failed: no new backup was kept |
| 2 | Backup created, but some uploaded files were already missing or damaged. They are listed: investigate them |

## Automate it on OVH

In the OVH Control Panel, open **Web Cloud → Hosting → your hosting → Scheduled tasks (Cron) → Add**:

- **Command:** `projects/bin/backup.php` (path from your hosting root)
- **Language:** PHP 8.2
- **Frequency:** daily, at night
- **Email report:** enabled, so that you hear about failures

Check after the first run that `php bin/backup.php --list` shows the new archive. OVH limits how long a scheduled task may run,
so if your files grow very large, check that backups still finish.

Fact migrations also keep their undo journals in `projects-data/migrations/`, readable by the owner only. They contain the previous values of the fields they changed, and are not part of backup archives.

## Keep a copy elsewhere

**A backup stored only on the server does not protect you if you lose the hosting.** Copy archives regularly to another machine:

```bash
rsync -av --include='oq-*' --exclude='*' USER@SSH_HOST:projects-data/backups/ ~/open-questions-backups/
```

Then check what you copied:

```bash
cd ~/open-questions-backups && shasum -a 256 -c oq-backup-20261121-030000.zip.sha256
```

## Restore

Restoring **replaces all current data** with the content of the archive. It needs SSH access to the hosting. Run the commands below from the `projects/` folder, with PHP 8.2 (on OVH, `/usr/local/php8.2/bin/php` if `php` is another version).

1. Choose the archive:

   ```bash
   php bin/backup.php --list
   ```

2. Restore it:

   ```bash
   php bin/restore.php oq-backup-20261121-030000.zip
   ```

   You will be asked to type `RESTORE`. Use `--yes` in a script.

3. Sign in and check the projects, a few files and the facts.

Exit code 0 means a clean restore, 1 means it failed, and 2 means it completed with a warning about data that was already damaged in the backup.

The tool then proceeds as follows:

1. It verifies the whole archive. If anything is wrong, nothing is changed.
2. It saves the current data to `oq-pre-restore-*.zip` in the backup folder, so **a restore can be undone** by restoring that file. These copies are never removed automatically.
3. The site shows a maintenance page.
4. It restores the files, then replaces the tables in one transaction. On failure, the database stays as it was.
5. It applies any schema upgrade and reopens the site.

Uploaded files that are not in the archive stay on disk, unused. Tables of other software in the same database are never touched.

If the process is killed during a restore, the site stays in maintenance. Run the restore again. To reopen the site with the data as it is, delete `maintenance.flag` from `projects-data/` (`storage/` locally).

## Recover on a new server

1. Deploy the application as described in [DEPLOY.md](DEPLOY.md).
2. Put your production configuration back, with the new database credentials and URL.
3. Create the tables:

   ```bash
   php bin/install.php
   ```

4. Copy the archive to the backup folder, then restore it. There is nothing to preserve, so you can skip the safety copy:

   ```bash
   php bin/restore.php oq-backup-20261121-030000.zip --no-safety-backup
   ```

An archive can move between MySQL/MariaDB and SQLite. An archive made by a **newer** version of the application is refused: update the application first.

## Test your backups

A backup you have never restored is only a hope. A few times a year, restore the latest archive on a separate installation with its own database and storage folder,
and check that you can sign in and open a project.

The AI work queue, the list of AI clients and the suggested references are database tables, so they are included in backups. So is the **journal**: the values every update replaced, every deleted row, server errors and the holds clients reported. The debug records of AI clients (`client_traces`) are included too, but they are deleted after 30 days and are not journaled. It only grows, so the backups grow with it; nothing is ever removed from it. API keys on the members' computers are not. The devices' sign-ins (`login_tokens`, hashes of their secrets only) are included, so a restore keeps them signed in.
