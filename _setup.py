#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# ///
"""Set up this machine from the dotfiles.

  ./_setup.py                   core scopes, and optional ones already installed here
  ./_setup.py SCOPE...          these scopes, and the scopes they need
  ./_setup.py --all             every scope
  ./_setup.py check [SCOPE...]  report what is missing or wrong, change nothing
  ./_setup.py prune             remove links into this repo that no manifest claims

A scope is any folder with a _setup.toml, named after the folder. Its keys:

  optional = true         left out until you name it once
  manual = ["..."]        steps for a human, listed by check
  launch_agent = "plist"  user agent, copied and loaded; __HOME__ in a plist is filled in
  run = "script"          for what links cannot do; idempotent, quiet, never run by check
  swift = "name"          builds the scope's *.swift into ~/.local/libexec/name, signed with
                          the hardened runtime, so that no other program can load code into
                          it and use its permissions. An Info.plist goes into the binary, an
                          entitlements.plist into the signature
  [needs]                 brew (names as in brew list), scopes, paths: reported when
                          missing, never installed; only the launchd job waits for them.
                          A path is absolute, under ~/, or relative to the scope
  [link]                  "source or glob" = "~/dest", or "~/folder/" to keep the name
  [launch_daemon]         plist, program: copied as root and loaded

Every manifest is validated before anything changes. A run that prints nothing
found everything in place. check exits 1 when something is missing or wrong.
"""

import glob
import os
import shutil
import subprocess
import sys
import tomllib
from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from pathlib import Path

REPO = Path(__file__).resolve().parent
HOME = Path.home()
LIBRARY = Path("/Library")
ACTIONS = ("check", "prune")
SCHEMA = {
    "optional": bool,
    "manual": list,
    "launch_agent": str,
    "run": str,
    "swift": str,
    "needs": {"brew": list, "scopes": list, "paths": list},
    "link": dict,
    "launch_daemon": {"plist": str, "program": str},
}
Step = tuple[str, list[list]]  # what changes, and the commands that change it
Job = list[tuple[Path, Path, str]]  # source, destination, mode; the plist last


class SetupError(Exception):
    pass


@dataclass(frozen=True)
class Scope:
    name: str
    folder: Path
    is_optional: bool
    manual: list[str]
    needs: dict[str, list[str]]
    links: list[tuple[Path, Path]]  # destination, source
    script: Path | None
    binary: Path | None
    agent: Job
    daemon: Job


def show(path: Path) -> str:
    return f"~/{path.relative_to(HOME)}" if path.is_relative_to(HOME) else str(path)


# --- manifests ---


def validate_table(table: dict, schema: dict) -> None:
    for key, value in table.items():
        expected = schema.get(key)
        if expected is None:
            raise SetupError(f"unknown key {key!r}")
        kind = dict if isinstance(expected, dict) else expected
        if type(value) is not kind:
            raise SetupError(f"{key} must be a {kind.__name__}")
        if kind is list and not all(isinstance(item, str) for item in value):
            raise SetupError(f"{key} must hold only strings")
        if isinstance(expected, dict):
            validate_table(value, expected)


def find_source(folder: Path, name: str) -> Path:
    path = Path(os.path.normpath(folder / name))
    if not path.resolve().is_relative_to(REPO):
        raise SetupError(f"{name} is outside the repo")
    if not path.exists():
        raise SetupError(f"{name} does not exist")
    return path


def expand_link(folder: Path, pattern: str, target: object) -> list[tuple[Path, Path]]:
    if not isinstance(target, str) or not target.startswith("~/") or ".." in target:
        raise SetupError(f"the destination of {pattern} must be a path under ~/")
    names = [pattern]
    if glob.has_magic(pattern):
        names = [n for n in glob.glob(pattern, root_dir=folder) if "__pycache__" not in n]
        if not names or not target.endswith("/"):
            raise SetupError(f"glob {pattern} must match something and link into a folder/")
    sources = [find_source(folder, name) for name in sorted(names)]
    dest = HOME / target[2:]
    return [(dest / s.name if target.endswith("/") else dest, s) for s in sources]


def read_manifest(manifest: Path) -> Scope:
    data = tomllib.loads(manifest.read_text())
    validate_table(data, SCHEMA)
    folder = manifest.parent
    links = data.get("link", {})
    script = find_source(folder, data["run"]) if "run" in data else None
    if script and not os.access(script, os.X_OK):
        raise SetupError(f"{script.name} is not executable")
    binary = HOME / ".local/libexec" / data["swift"] if "swift" in data else None
    if binary and not list(folder.glob("*.swift")):
        raise SetupError("swift needs a *.swift file")
    agent: Job = []
    daemon: Job = []
    if "launch_agent" in data:
        # Copied, not linked: launchd may skip a symlinked plist at login.
        plist = find_source(folder, data["launch_agent"])
        agent = [(plist, HOME / "Library/LaunchAgents" / plist.name, "644")]
    if "launch_daemon" in data:
        if len(data["launch_daemon"]) != 2:
            raise SetupError("launch_daemon needs both plist and program")
        # Root-owned copies: a link would let anything running as the user become root.
        plist = find_source(folder, data["launch_daemon"]["plist"])
        program = find_source(folder, data["launch_daemon"]["program"])
        daemon = [
            (program, LIBRARY / "PrivilegedHelperTools" / program.name, "755"),
            (plist, LIBRARY / "LaunchDaemons" / plist.name, "644"),
        ]
    return Scope(
        name=folder.name,
        folder=folder,
        is_optional=data.get("optional", False),
        manual=data.get("manual", []),
        needs={"brew": [], "scopes": [], "paths": []} | data.get("needs", {}),
        links=[pair for item in links.items() for pair in expand_link(folder, *item)],
        script=script,
        binary=binary,
        agent=agent,
        daemon=daemon,
    )


def load_scopes() -> dict[str, Scope]:
    scopes: dict[str, Scope] = {}
    owners: dict[Path, str] = {}
    errors = []
    for manifest in sorted(REPO.rglob("_setup.toml")):
        path = manifest.relative_to(REPO)
        if any(part[0] == "." or part in ("node_modules", "tmp") for part in path.parts):
            continue
        try:
            scope = read_manifest(manifest)
            if scope.name in (*scopes, *ACTIONS):
                raise SetupError(f"the name {scope.name} is taken")
            for dest, _ in scope.links:
                if dest in owners:
                    raise SetupError(f"{owners[dest]} already links {show(dest)}")
                owners[dest] = scope.name
            scopes[scope.name] = scope
        except (SetupError, OSError, ValueError) as error:
            errors.append(f"{path}: {error}")
    if errors:
        raise SetupError("\n".join(errors))
    order_scopes(scopes, scopes)
    return scopes


def order_scopes(scopes: dict[str, Scope], names: Iterable[str]) -> list[Scope]:
    """Return these scopes and the scopes they need, needs first."""
    ordered: list[Scope] = []

    def visit(name: str, chain: list[str]) -> None:
        if name in chain:
            raise SetupError(f"scopes need each other: {', '.join(chain)}")
        if name not in scopes:
            source = f"{chain[-1]} needs" if chain else "there is"
            raise SetupError(f"{source} no scope {name}, only: {', '.join(scopes)}")
        if scopes[name] not in ordered:
            for need in scopes[name].needs["scopes"]:
                visit(need, [*chain, name])
            ordered.append(scopes[name])

    for name in names:
        visit(name, [])
    return ordered


# --- the state of this machine ---


def read_link(path: Path) -> Path | None:
    """Return where a link points, one hop and absolute, or None when path is no link."""
    return Path(os.path.normpath(path.parent / path.readlink())) if path.is_symlink() else None


def is_repo_link(path: Path) -> bool:
    target = read_link(path)
    return target is not None and target.is_relative_to(REPO)


def is_installed(scope: Scope) -> bool:
    copies = [dest for _, dest, _ in scope.agent + scope.daemon]
    if scope.binary:
        copies.append(scope.binary)
    return any(is_repo_link(d) for d, _ in scope.links) or any(d.exists() for d in copies)


def list_packages(*flags: str) -> set[str]:
    if shutil.which("brew") is None:
        return set()
    # Captured, because brew reports its own downloads on stderr.
    done = subprocess.run(["brew", "list", "-1", *flags], capture_output=True, text=True)
    if done.returncode:
        raise SetupError(f"brew list failed: {done.stderr.strip()}")
    return set(done.stdout.split())


def find_missing(scope: Scope, packages: set[str]) -> list[str]:
    missing = [name for name in scope.needs["brew"] if name not in packages]
    missing += [p for p in scope.needs["paths"] if not (scope.folder / Path(p).expanduser()).exists()]
    if (scope.agent or scope.daemon) and shutil.which("launchctl") is None:
        missing.append("launchd (macOS only)")
    return missing


def find_stale_links(scopes: dict[str, Scope]) -> list[Path]:
    """Return the links into the repo that no manifest claims, up to three folders deep."""
    claimed = {dest for scope in scopes.values() for dest, _ in scope.links}
    parents = {parent for dest in claimed for parent in dest.parents}
    found = set()
    for folder, subfolders, files in os.walk(HOME):
        here = Path(folder)
        found |= {here / name for name in subfolders + files if is_repo_link(here / name)}
        depth = len(here.relative_to(HOME).parts)
        # Of the visible folders only those setup links into: macOS guards the others.
        subfolders[:] = [
            name for name in subfolders
            if depth < 3 and here / name != REPO
            and (depth or name[0] == "." or here / name in parents)
        ]
    # A parent that leads into the repo holds other apps' files, so it is not stale:
    # check_destination asks a human to move it.
    return sorted(found - claimed - parents)


# --- steps: what a scope still needs ---


def check_destination(dest: Path) -> None:
    parent = dest.parent.resolve()
    if parent.is_relative_to(REPO):
        link = next((p for p in reversed(dest.parents) if is_repo_link(p)), dest.parent)
        raise SetupError(
            f"cannot link {show(dest)}: {show(link)} leads into the repo, "
            f"to {link.resolve()}. Make it a real folder first"
        )
    if REPO.is_relative_to(parent / dest.name):
        raise SetupError(f"cannot link {show(dest)}: this repo is inside it")


def plan_links(scope: Scope) -> Iterator[Step]:
    for dest, _ in scope.links:
        check_destination(dest)
    for dest, source in scope.links:
        if read_link(dest) == source:
            continue
        message = f"link {show(dest)}"
        commands = [["mkdir", "-p", dest.parent], ["ln", "-s", source, dest]]
        if dest.is_symlink():
            message += f", which now points to {dest.readlink()}"
            commands.insert(1, ["rm", dest])
        elif dest.exists():
            backup, number = dest.with_name(f"{dest.name}.backup"), 1
            while os.path.lexists(backup):
                number += 1
                backup = dest.with_name(f"{dest.name}.backup{number}")
            message += f", keeping the old one as {backup.name}"
            commands.insert(1, ["mv", dest, backup])
        yield message, commands


def plan_build(scope: Scope) -> Iterator[Step]:
    binary = scope.binary
    options = [scope.folder / name for name in ("Info.plist", "entitlements.plist")]
    info, entitlements = (path if path.exists() else None for path in options)
    code = sorted(path.name for path in scope.folder.glob("*.swift"))
    sources = [scope.folder / name for name in code] + [p for p in (info, entitlements) if p]
    if binary.exists() and binary.stat().st_mtime > max(p.stat().st_mtime for p in sources):
        return
    # The same names and order every time: macOS ties a permission to the exact binary, and
    # the path of the output is part of it.
    fresh = binary.with_name(f"{binary.name}.new")
    build = ["swiftc", "-O", *code, "-o", fresh]
    if info:
        section = ["-sectcreate", "__TEXT", "__info_plist", info.name]
        build += [arg for part in section for arg in ("-Xlinker", part)]
    sign = ["codesign", "--force", "--sign", "-", "--options", "runtime"]
    if entitlements:
        sign += ["--entitlements", entitlements.name]
    # Moved into place last, so that a failed signature leaves no open binary behind.
    commands = [["mkdir", "-p", binary.parent], build, [*sign, fresh], ["mv", fresh, binary]]
    # Reloaded and not only restarted: launchd remembers the binary that it loaded, and kills
    # another one at its first start.
    domain = f"gui/{os.getuid()}"
    if scope.agent and is_loaded(domain, scope.agent[-1][1]):
        commands += reload_job(domain, scope.agent[-1][1])
    yield f"build {show(binary)}", commands


def is_loaded(domain: str, plist: Path) -> bool:
    target = f"{domain}/{plist.stem}"
    return subprocess.run(["launchctl", "print", target], capture_output=True).returncode == 0


def load_job(domain: str, plist: Path) -> list:
    sudo = ["sudo"] if domain == "system" else []
    return [*sudo, "launchctl", "bootstrap", domain, plist]


def reload_job(domain: str, plist: Path) -> list[list]:
    sudo = ["sudo"] if domain == "system" else []
    # Without --wait the job can still be stopping, and loading it then fails.
    stop = [*sudo, "launchctl", "bootout", "--wait", f"{domain}/{plist.stem}"]
    return [stop, load_job(domain, plist)]


def plan_job(job: Job, domain: str) -> Iterator[Step]:
    sudo = ["sudo"] if domain == "system" else []
    owner = ["-o", "root", "-g", "wheel"] if domain == "system" else []
    plist = job[-1][1]
    is_changed = False
    for source, dest, mode in job:
        content = source.read_bytes()
        has_home = source.suffix == ".plist" and b"__HOME__" in content
        if has_home:
            content = content.replace(b"__HOME__", bytes(HOME))
        if not dest.exists() or dest.read_bytes() != content:
            is_changed = True
            commands = [
                [*sudo, "mkdir", "-p", dest.parent],
                [*sudo, "install", *owner, "-m", mode, source, dest],
            ]
            if has_home:
                commands.append([*sudo, "sed", "-i", "", f"s|__HOME__|{HOME}|g", dest])
            yield f"install {show(dest)}", commands
    if not is_loaded(domain, plist):
        yield f"load {plist.stem}", [load_job(domain, plist)]
    elif is_changed:
        yield f"reload {plist.stem}", reload_job(domain, plist)


def plan_scope(scope: Scope, has_needs: bool) -> Iterator[Step]:
    yield from plan_links(scope)
    if scope.script:
        # No message: the script says what it changed.
        yield "", [[scope.script]]
    if scope.binary:
        yield from plan_build(scope)
    if scope.agent and has_needs:
        yield from plan_job(scope.agent, f"gui/{os.getuid()}")
    if scope.daemon and has_needs:
        yield from plan_job(scope.daemon, "system")


# --- actions ---


def set_up(scopes: list[Scope], is_check: bool) -> bool:
    """Apply these scopes, or only report what is left to do. Return whether that is fine."""
    packages = list_packages()
    new = [s.name for s in scopes if s.manual and s.links and not is_installed(s)]
    failed = set()
    findings = 0
    for scope in scopes:
        missing = find_missing(scope, packages)
        missing += [f"scope {need}" for need in scope.needs["scopes"] if need in failed]
        if missing:
            findings += 1
            skipped = "; its launchd job has to wait" if scope.agent or scope.daemon else ""
            print(f"{scope.name}: missing {', '.join(missing)}{skipped}")
        try:
            for message, commands in plan_scope(scope, has_needs=not missing):
                if message:
                    findings += 1
                    print(f"{scope.name}: {'to do: ' if is_check else ''}{message}")
                for command in [] if is_check else commands:
                    subprocess.run([str(p) for p in command], cwd=scope.folder, check=True)
        except (SetupError, OSError, subprocess.CalledProcessError) as error:
            print(f"{scope.name}: FAILED: {error}", file=sys.stderr)
            failed.add(scope.name)
        for step in scope.manual if is_check else []:
            print(f"{scope.name}: by hand: {step}")
    needed = {name for scope in scopes for name in scope.needs["brew"]}
    if needed - packages:
        print(f"Install what is missing: brew install {' '.join(sorted(needed - packages))}")
        if shutil.which("brew") is None:
            print("Homebrew itself is missing: https://brew.sh")
    if is_check:
        needed &= list_packages("--formula") - list_packages("--installed-on-request")
        if needed:
            findings += 1
            print("Only here as dependencies, so brew autoremove may drop them. To keep them:")
            print(f"  brew tab --installed-on-request {' '.join(sorted(needed))}")
    elif new:
        print(f"Steps left for you: ./_setup.py check {' '.join(new)}")
    return not failed and not (is_check and findings)


def check_leftovers(scopes: dict[str, Scope], selected: list[Scope]) -> bool:
    stale = find_stale_links(scopes)
    for link in stale:
        print(f"Stale, ./_setup.py prune removes it: {show(link)} -> {link.readlink()}")
    if others := [scope.name for scope in scopes.values() if scope not in selected]:
        print(f"Optional, not installed here: {' '.join(others)}")
    return not stale


def main(names: list[str]) -> bool:
    if "-h" in names or "--help" in names:
        print(__doc__)
        return True
    action = names.pop(0) if names and names[0] in ACTIONS else "apply"
    if len(names) > 1 and "--all" in names or names and action == "prune":
        raise SetupError("--all and prune take no scope names, see ./_setup.py --help")
    scopes = load_scopes()
    if action == "prune":
        for link in find_stale_links(scopes):
            print(f"remove {show(link)} -> {link.readlink()}")
            link.unlink()
        return True
    present = [s.name for s in scopes.values() if not s.is_optional or is_installed(s)]
    selected = order_scopes(scopes, scopes if names == ["--all"] else names or present)
    is_fine = set_up(selected, is_check=action == "check")
    if action == "check" and names in ([], ["--all"]):
        is_fine = check_leftovers(scopes, selected) and is_fine
    return is_fine


if __name__ == "__main__":
    # Line by line, so the output of sudo and run scripts lands in the right place.
    sys.stdout.reconfigure(line_buffering=True)
    try:
        sys.exit(0 if main(sys.argv[1:]) else 1)
    except SetupError as error:
        sys.exit(str(error))
    except KeyboardInterrupt:
        sys.exit(130)
