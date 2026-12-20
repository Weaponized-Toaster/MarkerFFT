"""
python main.py                              -> asks you for everything
python main.py song.mp3 -o out.sequence -> straight conversion
python main.py song.mp3 --preview p.wav     -> also renders how OS will sound
"""
from osfft.cli import main

if __name__ == "__main__":      # needed on Windows because we use several processes
    main()
