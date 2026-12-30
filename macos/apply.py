#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# ///
"""Write settings.toml into the macOS preferences, only where they differ.

  apply.py          settings.toml -> this Mac
  apply.py --save   this Mac -> settings.toml, for the settings that are listed there
"""

import json
import plistlib
import re
import subprocess
import sys
import tomllib
from pathlib import Path

SETTINGS = Path(__file__).with_name("settings.toml")
FLAGS = {bool: "-bool", int: "-int", float: "-float", str: "-string"}
SHORTCUTS = "com.apple.symbolichotkeys"
# What reads its settings only when it starts. macOS starts it again at once.
RESTART = {"com.apple.dock": "Dock", "com.apple.finder": "Finder"}


def read_domain(domain: str) -> dict:
    done = subprocess.run(["defaults", "export", domain, "-"], capture_output=True, check=True)
    return plistlib.loads(done.stdout)


def write(domain: str, key: str, *value: str) -> None:
    subprocess.run(["defaults", "write", domain, key, *value], check=True)


def apply_domain(domain: str, wanted: dict) -> bool:
    current = read_domain(domain)
    changed = {key: value for key, value in wanted.items() if current.get(key) != value}
    for key, value in changed.items():
        print(f"macos: {domain} {key}: {current.get(key)} -> {value}")
        write(domain, key, FLAGS[type(value)], str(value))
    return bool(changed)


def apply_shortcuts(wanted: dict) -> bool:
    current = read_domain(SHORTCUTS).get("AppleSymbolicHotKeys", {})
    is_changed = False
    for number, keys in wanted.items():
        entry = current.get(number, {})
        is_on = bool(entry.get("enabled"))
        if is_on == bool(keys) and (not keys or entry["value"]["parameters"] == keys):
            continue
        is_changed = True
        print(f"macos: shortcut {number}: {keys or 'off'}")
        new = {"enabled": False}
        if keys:
            new = {"enabled": True, "value": {"type": "standard", "parameters": keys}}
        xml = plistlib.dumps(new).decode()
        write(SHORTCUTS, "AppleSymbolicHotKeys", "-dict-add", number, xml)
    return is_changed


def read_shortcut(entry: dict) -> list | bool:
    return entry["value"]["parameters"] if entry.get("enabled") else False


def read_current(settings: dict) -> dict:
    """What this Mac has for each setting in the file, in the type that the file uses."""
    current = {}
    for table, wanted in settings.items():
        if table == "shortcuts":
            entries = read_domain(SHORTCUTS).get("AppleSymbolicHotKeys", {})
            current[table] = {n: read_shortcut(entries[n]) for n in wanted if n in entries}
            continue
        found = read_domain(table)
        current[table] = {k: type(v)(found[k]) for k, v in wanted.items() if k in found}
    return current


def save(text: str) -> str:
    """Replace the values in place, line by line, as comments and order have to stay."""
    settings = tomllib.loads(text)
    current = read_current(settings)
    table, lines = "", []
    for line in text.splitlines():
        if header := re.fullmatch(r'\["?([^"\]]+)"?\]', line):
            table = header[1]
        elif entry := re.fullmatch(r'"?([^"=\s]+)"? = .*', line):
            key = entry[1]
            old = settings[table][key]
            if key not in current[table]:
                print(f"macos: {table} {key} is not set on this Mac, so it stays {old}")
            elif current[table][key] != old:
                print(f"macos: {table} {key}: {old} -> {current[table][key]}")
                value = json.dumps(current[table][key], ensure_ascii=False)
                line = f"{line.split(' = ')[0]} = {value}"
        lines.append(line)
    return "\n".join(lines) + "\n"


def main(arguments: list[str]) -> None:
    if arguments == ["--save"]:
        SETTINGS.write_text(save(SETTINGS.read_text()))
        return
    if arguments:
        sys.exit(__doc__)
    settings = tomllib.loads(SETTINGS.read_text())
    is_changed = apply_shortcuts(settings.pop("shortcuts", {}))
    for domain, wanted in settings.items():
        if apply_domain(domain, wanted):
            is_changed = True
            if domain in RESTART:
                subprocess.run(["killall", RESTART[domain]], check=False)
    if is_changed:
        print("macos: log out once, as some settings are read only at login")


if __name__ == "__main__":
    main(sys.argv[1:])
