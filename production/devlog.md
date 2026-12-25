# Developer log

Newest first. Include the ticket ID and title, What, Why and Next.

## APP-27 (Keep the hover preview working while the page scrolls, after browser check)
- What: Let the browser report the card under a still mouse after a scroll or a refresh, instead of stopping on every scroll. Remove an untested fallback for browsers that cannot report a painted frame.
- Why: A small scroll ended the excerpt, and it could not start again until the mouse left the card.
- Next: Accept the excerpt start, length and wait in daily use.

## APP-27 (Play a short preview when hovering a Library card)
- What: Play a silent six-second excerpt inside a video thumbnail after the mouse rests on it for half a second, and release the file as soon as it leaves. Describe the badges and the excerpt in the README.
- Why: Let people recognize a video without opening it.
- Next: Check it in the browser with long, short, vertical and broken files.

## APP-25 (Keep the speed list open and ignore stray double clicks, after second review)
- What: Keep the list of speeds open until a choice, keep the shortcuts after choosing a file in the player window, ignore the rest of a double click on Previous or Next when it lands elsewhere in the player, and show the time under the pointer without waiting for the picture.
- Why: The second review found that the mouse could not choose a speed, that K and the arrows stopped in the window, and that a double click on Next could pause the video and open full screen.
- Next: Try the player on real videos and confirm the choices listed in the ticket.

## APP-25 (Show the right picture on the seek bar)
- What: Draw a seek picture only once the browser has painted the frame of that position, instead of when it reports the end of the seek.
- Why: On some positions of H.264 files the picture was an empty box, because the first frame came a few milliseconds after the end of the seek. Later pictures could also be one position late.
- Next: Take in the second review, then merge.

## APP-25 (Cover plain card text in the player regression test)
- What: Exercise the card's media type text and the player's title as pointer targets.
- Why: Both presses must end use of Search so the next file can follow the video.
- Next: Finish the remaining browser and screen-reader acceptance checks.

## APP-25 (Keep the seek bar responsive during playback)
- What: Keep keyboard shortcuts available after using the bar, show completed seek pictures during pointer movement, and hide idle video controls in every player view.
- Why: Seeking, queue navigation, and returning from full screen should keep working while the video changes.
- Next: Confirm the idle behavior and finish browser and screen-reader acceptance.

## APP-25 (Keep keyboard seeking available when music opens)
- What: Focus the audio surface when music opens or follows a video, so Left and Right seek immediately. Native audio controls still receive their own keys when focused.
- Why: Edge did not seek when the native audio element itself had initial focus.
- Next: Verify spoken seek time with a screen reader and confirm the scope of native overflow controls.

## APP-25 (Show a picture of the moment on the seek bar)
- What: Add a shared video control bar with on-demand seek pictures, previous and next buttons, keyboard seeking and full-screen queue playback.
- Why: Let people find a moment in a video while it plays and navigate the queue from the video itself.
- Next: Finish the browser acceptance checks and confirm which browser-specific controls belong in the shared bar.

## APP-26 (Show duration and quality on Library thumbnails, after review)
- What: Keep saved images and durations while older video previews wait for dimensions. Retry missing dimensions no more than once a minute while the card is visible. Test how cards display and announce badges.
- Why: A locked file, missing tool or timeout could erase a working preview during the upgrade.
- Next: Review at acceptance.

## APP-26 (Show duration and quality on Library thumbnails)
- What: Show duration on each thumbnail when known, and show a standard quality label for video. Fill in video dimensions as older previews are refreshed.
- Why: Let people compare video quality and length at a glance while browsing the Library.
- Next: Review the labels at acceptance.

## APP-24 (Play Library files inside the page, after fourth review)
- What: Count only a press on a real control above the cards as a use, so that a press on empty space, the title or a message changes nothing. Let only the keys that scroll the page stop the scroll to the video. Test five behaviors that no test covered: what stops that scroll, the return to the video after full screen, a delayed sort, a list that cannot be loaded, and the focus from a video to music.
- Why: The review found that a press beside the search or the tabs let a finished download push the watched video away, and that the volume keys stopped the scroll to the video halfway.
- Next: Listen to the player with a screen reader.

## APP-24 (Play Library files inside the page, after third review)
- What: Decide what stays in place with one ordered rule for every change of the page: what the user has just asked for, then a control in use above the cards, then the watched video, then what is on screen. A control is in use until the user scrolls, and automatic next leaves the page to it. Test the rule as a table, and test the retry of a rename or delete while the server still holds the file.
- Why: The review found that a finished download pushed the watched video away after a use of the search field, and that automatic next took the page away from a field being typed in. Each earlier fix had added a case and left a hole between two cases.
- Next: Listen to the player with a screen reader.

## APP-24 (Play Library files inside the page, after second review)
- What: Keep the link field in place when a link preview, an error or a banner appears during playback, bring the video back when Next or Previous is clicked under it, leave the hidden file list empty on Shuffle, and test the ways to stop a file.
- Why: The review found that the page jumped away from the link field and could lose the player. The browser also moved the page on its own, because Chrome reads overflow-anchor on body and not on html.
- Next: Listen to the player with a screen reader.

## APP-24 (Play Library files inside the page, after review)
- What: Keep the player under the card of the file being played, in full screen too, hold what the user looks at still during every change of the page, scroll smoothly to the video, and test these rules on a page in memory.
- Why: The review found that the page jumped on Close, automatic next, sort and search, and that the player stayed under the wrong card. The user asked for a player that follows the file and for a smooth scroll.
- Next: Listen to the player with a screen reader.

## APP-24 (Play Library files inside the page)
- What: Move the player with the playback queue, preserve the visible Library row during playback changes, and keep search and sort controls in view.
- Why: Keep browsing and playback stable when the player changes height or location.
- Next: Complete fullscreen, screen-reader and remaining isolated browser checks.

## APP-24 (Play Library files inside the page)
- What: Play Library files beneath their cards with shared playback controls and an off-screen return bar.
- Why: Keep the Library browsable during playback and keep the video mounted during refreshes.
- Next: Verify the player with a screen reader.

## APP-23 (Load every Library thumbnail that comes into view)
- What: Request the thumbnail of cards that touched the screen edge first, try again after a temporary failure, and let more connections wait at the server.
- Why: Some Library cards stayed without their thumbnail, although the server had it.
- Next: None.

## APP-22 (Library card menu with delete)
- What: Replace the buttons of Library cards with one options menu, and add Delete, which moves the file to the recycle bin after a confirmation.
- Why: The user found the buttons too heavy and wanted to delete files from the app.
- Next: None.

## APP-21 (Square thumbnails and a Playlists tab)
- What: Show Library thumbnails as squares of the same width, and move playlists to their own tab beside the Library.
- Why: The user asked for both after trying the Library.
- Next: None.

## APP-20 (Create a playlist from a downloaded playlist)
- What: Identify a source by its page address when yt-dlp's id is shared by several sources, and recognize known items by their id.
- Why: The review found that unrelated sources could share one playlist, and that items were added twice when their position at the source changed.
- Next: None.

## APP-20 (Create a playlist from a downloaded playlist)
- What: Save completed whole-playlist downloads in the Library and append new files on repeat downloads.
- Why: Make a downloaded playlist ready to play in source order while keeping later edits.
- Next: None.

## APP-19 (Create and play playlists)
- What: Restore lost accents and quotes in playlist texts, confirm each added file, and name the file to repair when playlists cannot be read.
- Why: The review found question marks in place of characters, and adding a file gave no visible result.
- Next: None.

## APP-19 (Create and play playlists)
- What: Create, edit and play saved playlists of Library video and audio files.
- Why: Keep ordered collections across restarts and history clears.
- Next: APP-20 will create playlists from completed whole-playlist downloads.

## APP-18 (Loop a file, the queue or a passage)
- What: Use the same verb form as the other French buttons for the passage controls.
- Why: The review found labels that did not match the rest of the interface.
- Next: None.

## APP-18 (Loop a file, the queue or a passage)
- What: Added remembered repeat modes and temporary A to B passage loops in the player.
- Why: Listen to a file, queue or passage repeatedly without restarting playback by hand.
- Next: None.

## APP-17 (Play Library files one after another)
- What: Focus the media when the player opens and changes file, keep the shortcuts active on it, and show status text only for problems.
- Why: The review found that Space closed the player just after opening it, and that K and Shift+N stopped working after a click on the video.
- Next: None.

## APP-17 (Play Library files one after another)
- What: Play the visible Library results in one dialog with automatic next, previous, shuffle and a selectable queue.
- Why: Let people watch or listen continuously across Library files.
- Next: Add repeat modes in APP-18.

## APP-16 (Search, sort and filter the Library)
- What: Announce the number of files shown rather than a library total, and offer Clear only when it can help.
- Why: The review found a misleading count under a filter and a useless button in an empty library.
- Next: None.

## APP-16 (Search, sort and filter the Library)
- What: Add title search, media type filtering, and sorting by date, title, or duration.
- Why: Make files easier to find as the Library grows.
- Next: Use the visible order for the playback queue in APP-17.

## APP-15 (Browse downloaded files in a Library tab)
- What: Preview the embedded cover or a later frame, list cloud-synced files, and keep the cards during a short server cut.
- Why: The review found black previews, files that OneDrive could hide from the list, and a grid emptied by any passing error.
- Next: None.

## APP-15 (Browse downloaded files in a Library tab)
- What: Browse and play local media with previews, duration, dates, and file actions.
- Why: Make downloaded media accessible independently of download history.
- Next: Verify the remaining acceptance items.

## APP-10 (Run the checks on GitHub)
- What: Run the default checks, now including lint, on Windows and Linux for each push and pull request to dev. Leave .github/ out of releases.
- Why: Show broken changes before they reach a release, on systems the maintainer does not use.
- Next: None.

## APP-9 (Group user-facing limits and share error cleanup)
- What: Group request, install, and download limits in settings and share yt-dlp error cleanup.
- Why: Make the limits easier to find and keep error cleanup consistent while preserving existing text and values.
- Next: None.

## APP-8 (Make the interface usable with a keyboard and screen reader)
- What: Announce notifications from inside an open dialog.
- Why: The review found that a modal dialog silences a live region placed outside it, so rename and install errors were not announced.
- Next: Listen once with a real screen reader: only the browser's accessibility data was checked.

## APP-3 (Keep yt-dlp stable during a manual update)
- What: Build each attempt's options after the update wait, count recovery checks as use of yt-dlp, and keep all tests away from the user's data folder.
- Why: The review found that a waiting download mixed the old and new yt-dlp, failed once, and then sent browser cookies to the site for no reason.
- Next: None.

## APP-11 (Fill in the release sheet)
- What: Document versioning, publication, update checks and rollback for ZIP and Git installs.
- Why: Give maintainers a release procedure and users a way to verify or roll back an update.
- Next: Create the user changelog during the first approved release.

## APP-2 (Never run the same download twice)
- What: Let a finished resume be cleared, copy jobs for the page under the queue lock, and test the remaining queue guarantees, also on Python 3.10.
- Why: The review found a done card that could not be removed, a rare failed answer on Resume, and tests that missed or could not run some cases.
- Next: None.

## APP-2 (Never run the same download twice)
- What: Reserve a link and mode atomically and allow only the current queued run to start.
- Why: Prevent duplicate yt-dlp runs and preserve partial files when a queued resume is cancelled.
- Next: None.

## APP-3 (Keep yt-dlp stable during a manual update)
- What: Refuse manual updates while yt-dlp is busy and make new yt-dlp calls wait for a running update.
- Why: Replacing the package during a download or analysis can cause it to fail.
- Next: None.

## APP-8 (Make the interface usable with a keyboard and screen reader)
- What: Added keyboard tab navigation, localized accessible names, live announcements, focus indicators, dialog focus restoration and reduced motion. Queue refreshes preserve focus and open logs.
- Why: Make downloads and settings usable with the keyboard and assistive technology.
- Next: Verify 200% browser zoom and reduced motion in the browser.

## APP-7 (Bring the JavaScript up to the style rules)
- What: Split dense statements, translations and render expressions into readable JavaScript.
- Why: Meet the harness style rules while preserving output and behavior.
- Next: None.

## APP-5 (Return JSON errors from every API route)
- What: Keep the real reason in unexpected errors and print their trace in the console.
- Why: The review found that a generic message hid useful causes, such as a disconnected output drive.
- Next: None.

## APP-5 (Return JSON errors from every API route)
- What: Return JSON for unexpected API failures and invalid POST bodies, including on shared LocalServer routes. Close interrupted responses and connections with unread POST data.
- Why: Give the page readable errors without exposing exception details or appending JSON to a file or event stream.
- Next: None.

## APP-6 (Move color literals into design tokens)
- What: Use shared design tokens for the remaining hex colors in component stylesheets.
- Why: Keep color values in one place while preserving the interface colors.
- Next: None.

## APP-4 (Remove local paths from copied error reports)
- What: Also redact Windows extended-length paths that start with \\?\ or \\.\.
- Why: The review found that the drive and user folder after this prefix stayed in the report.
- Next: None.

## APP-4 (Remove local paths from copied error reports)
- What: Replace local paths in copied errors, attempts and logs with [local path].
- Why: Let users share diagnostic reports without exposing local folder names.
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
