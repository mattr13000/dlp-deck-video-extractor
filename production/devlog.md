# Developer log

Newest first. Include the ticket ID and title, What, Why and Next.

## APP-3 (Keep yt-dlp stable during a manual update)
- What: Refuse manual updates while yt-dlp is busy and make new yt-dlp calls wait for a running update.
- Why: Replacing the package during a download or analysis can cause it to fail.
- Next: None.

## APP-1 (Make the harness checks cover this app)
- What: Run Python and UI tests by default, scan static assets with both linters, and record the desktop-only target.
- Why: Give later tickets checks that cover the app's Python and browser code.
- Next: Add lint to the default checks after APP-6, APP-7 and APP-8 are merged.

## APP-13 (Reconcile work made on main)
- What: Document one way to bring back a change made on main, and stop repeating released entries afterwards.
- Why: A direct commit on main would have blocked every later release.
- Next: The harness hooks do not protect a checkout of the filtered main.

## APP-13 (Release main without the harness)
- What: Create local release commits with the app and tests, and detect filtered releases in the update banner.
- Why: Keep development tooling on dev and provide a ready-to-use main branch.
- Next: Run the release workflow when the user approves the first release.
