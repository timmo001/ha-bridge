"""Print what the named Home Assistant integrations need installed.

Home Assistant would fetch these itself as it starts, but the demo's has no
network.
"""

import json
import sys
from importlib.util import find_spec
from pathlib import Path

components = Path(find_spec("homeassistant").origin).parent / "components"
waiting = sys.argv[1:]
seen = set()
requirements = set()
while waiting:
    name = waiting.pop()
    if name in seen:
        continue
    seen.add(name)
    manifest = json.loads((components / name / "manifest.json").read_text())
    requirements.update(manifest.get("requirements", []))
    waiting.extend(manifest.get("dependencies", []))
print("\n".join(sorted(requirements)))
