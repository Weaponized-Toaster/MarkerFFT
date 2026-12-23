"""Used by the GUI: says whether this Python can run the converter."""
import importlib.util
import sys

NEEDED = ("numpy", "scipy", "librosa", "soundfile", "numba")

if sys.version_info < (3, 9):
    print("TOO OLD")
else:
    missing = [m for m in NEEDED if importlib.util.find_spec(m) is None]
    print("MISSING " + " ".join(missing) if missing else "READY")
