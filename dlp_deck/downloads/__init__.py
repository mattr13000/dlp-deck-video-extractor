"""The download queue.

Life of a download:
    actions.start_downloads()   POST /api/download -> one job per link (job.new_job)
    runner.run_job()            in a thread: yt-dlp through the recovery loop, max MAX_PARALLEL at once
      options.build_ytdlp_opts  user choices -> yt-dlp options
      progress.*                yt-dlp hooks -> job fields the UI shows
      heartbeat.*               cancel / stall detection while yt-dlp runs
    partial_files.*             what is left on disk after a cancel, a failure or a server stop
    actions.resume / discard    the user's answer to those partial files
"""
