"""
Copy the settings to the website, so both versions always offer the same ones.

    python -m osfft.sync_web            after changing config.py or settings.json
    python -m osfft.sync_web --check    only says whether they match
"""
import json
import os
import sys
from dataclasses import asdict

from .config import Config

HERE = os.path.dirname(os.path.abspath(__file__))
DOCS = os.path.join(os.path.dirname(HERE), "docs")


def wanted():
    defaults = asdict(Config())
    del defaults["workers"]             # the website picks this by itself
    with open(os.path.join(HERE, "settings.json"), encoding="utf-8") as f:
        settings = f.read()
    return {"js/config.js": "// Every setting and its default, copied from osfft/config.py by osfft/sync_web.py.\nexport const DEFAULTS = "
                            + json.dumps(defaults, indent=2) + ";\n", "settings.json": settings}


def main():
    same = True
    for name, text in wanted().items():
        path = os.path.join(DOCS, name)
        if "--check" in sys.argv:
            with open(path, encoding="utf-8") as f:
                if f.read() != text:
                    same = False
                    print(name, "is out of date")
        else:
            with open(path, "w", encoding="utf-8", newline="\n") as f:
                f.write(text)
    if not same:
        raise SystemExit("Run: python -m osfft.sync_web")
    print("The website's settings match.")


if __name__ == "__main__":
    main()
