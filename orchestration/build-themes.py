#!/usr/bin/env python3
"""regenerate assets/themes-orchestration.css from the central themes.

orchestration adopted the global theme set in the dec 13, 2026 rollout
(batch c1: bespoke variable language, one adapter). the
definitions live in ozmos343/themes (~/workspace/themes); this
script runs that repo's generate.py with the orchestration adapter
over the whole catalogue, in catalogue order, and concatenates
the output into the one vendored stylesheet the page links.
vendored at build time, like the fonts: first paint never waits
on the network. the selector component is the opposite — hosted,
always fresh — see CONTRACT.md in the themes repo.

usage: python3 build-themes.py [--themes-repo PATH]
"""

import argparse
import os
import subprocess
import sys

# catalogue order (selector/catalogue.mjs ORDER in the themes repo:
# dashboard 13 in their settled order, then playa).
ORDER = [
    "hub", "phosphor", "terminal", "bbs", "classic", "gameboy",
    "c64", "vhs", "paper", "midnight", "synthwave", "studio",
    "helm", "playa",
]

HEADER = """/* orchestration themes — vendored from ozmos343/themes (central
   repo ~/workspace/themes, github.com/ozmos343/themes). all 14
   catalogue themes, generated with the orchestration adapter.
   regenerate, don't hand-edit:
   python3 build-themes.py   (in orchestration/)
   model: theme = reskin, palette = color scheme inside a theme,
   font follows theme. contract: CONTRACT.md in the themes repo. */

"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--themes-repo",
        default=os.path.expanduser("~/workspace/themes"),
        help="path to the ozmos343/themes checkout")
    args = parser.parse_args()

    here = os.path.dirname(os.path.abspath(__file__))
    out_path = os.path.join(here, "assets", "themes-orchestration.css")
    chunks = [HEADER]
    for theme_id in ORDER:
        definition = os.path.join(
            args.themes_repo, "themes", f"{theme_id}.json")
        result = subprocess.run(
            [sys.executable,
             os.path.join(args.themes_repo, "generate.py"),
             definition, "--adapter", "orchestration"],
            capture_output=True, text=True)
        if result.returncode != 0:
            print(f"error: {theme_id}: {result.stderr.strip()}",
                  file=sys.stderr)
            return 1
        chunks.append(result.stdout)
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "w") as f:
        f.write("\n".join(chunks))
    print(f"wrote {out_path} ({len(ORDER)} themes)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
