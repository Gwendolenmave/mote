# Release / public snapshot gate

The engineering repository remains private. Do **not** flip it public: its Git
history, branches, issue/PR surfaces and private engineering metadata are not
part of the product release.

Run from the private engineering repository:

~~~sh
npm run mote:release -- audit
npm run mote:release -- snapshot C:/path/to/mote-public-snapshot
~~~

`audit` compares the tracked tree against `mote-public-surface.json`, scans
approved files for owner-identifying metadata, credentials, private source
labels and oversized files, and reports whether the current repository itself
is publishable. It does not change GitHub visibility.

`snapshot` copies only the approved surface, sanitizes configured private
source labels, and writes `PUBLIC-SNAPSHOT-REPORT.json` with the exact copied
file list. That report is valid generated publication metadata: it may be
committed in the clean public repository and is intentionally accepted by a
second `mote:release audit`.

## Clean public repository bootstrap

After the snapshot is generated:

~~~sh
cd C:/path/to/mote-public-snapshot
git init
git add .
npm ci
npm test
npm run mote:release -- audit
~~~

The clean snapshot must pass both the full test suite and its own release audit
before publication. The same test suite supports both modes: the private
engineering repository is expected to report internal-only release blockers,
while the clean snapshot repository is expected to report none.

Create the new public GitHub repository from this snapshot as a fresh history;
do not preserve the private engineering repository's Git history.

## GitHub Pages

The Pages workflow intentionally does not try to create a Pages site with the
default Actions token. On a new public repository, the first push therefore
skips the deploy job until Pages is enabled.

One-time repository setup:

1. Open **Settings → Pages**.
2. Under **Build and deployment → Source**, choose **GitHub Actions**.
3. Re-run **Deploy Mote Showcase to GitHub Pages** (or push the next commit).

After that, pushes to `main` deploy `web/` normally. No personal access token
is required.

The snapshot is source-available under **PolyForm Noncommercial 1.0.0**; it is
not represented as OSI open source and the repository does not claim an npm
package publication.
