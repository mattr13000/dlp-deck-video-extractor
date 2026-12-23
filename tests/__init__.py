"""Keep every test away from the user's data: the app reads its data folder when it is first imported."""
import atexit
import os
import shutil
import tempfile

if "DLP_DECK_DATA_DIR" not in os.environ:
    os.environ["DLP_DECK_DATA_DIR"] = tempfile.mkdtemp(prefix="dlp-deck-tests-")
    atexit.register(shutil.rmtree, os.environ["DLP_DECK_DATA_DIR"], ignore_errors=True)
