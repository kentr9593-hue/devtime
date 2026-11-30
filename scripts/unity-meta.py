#!/usr/bin/env python3
"""Writes the .meta files Unity needs for the files in unity/com.devtime.bridge.

Packages installed from git are read-only in Unity, so every file and folder must already have a .meta
file (Unity ignores assets without one). GUIDs come from the file's path, so they never change.
Run after adding a file to the package:  python3 scripts/unity-meta.py
"""
import hashlib
import os

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "unity", "com.devtime.bridge")
TAIL = "  externalObjects: {}\n  userData: \n  assetBundleName: \n  assetBundleVariant: \n"


def guid(rel):
    return hashlib.md5(("com.devtime.bridge/" + rel).encode()).hexdigest()


def meta(rel, is_dir):
    head = f"fileFormatVersion: 2\nguid: {guid(rel)}\n"
    if is_dir:
        return head + "folderAsset: yes\nDefaultImporter:\n" + TAIL
    ext = os.path.splitext(rel)[1]
    if ext == ".cs":
        return head + "MonoImporter:\n  externalObjects: {}\n  serializedVersion: 2\n  defaultReferences: []\n  executionOrder: 0\n  icon: {instanceID: 0}\n  userData: \n  assetBundleName: \n  assetBundleVariant: \n"
    if ext == ".asmdef":
        return head + "AssemblyDefinitionImporter:\n" + TAIL
    if rel == "package.json":
        return head + "PackageManifestImporter:\n" + TAIL
    if ext in (".md", ".txt", ".json"):
        return head + "TextScriptImporter:\n" + TAIL
    return head + "DefaultImporter:\n" + TAIL


written = 0
for dirpath, dirnames, filenames in os.walk(ROOT):
    dirnames[:] = sorted(d for d in dirnames if not d.startswith("."))
    for name in sorted(dirnames) + sorted(f for f in filenames if not f.endswith(".meta") and not f.startswith(".")):
        full = os.path.join(dirpath, name)
        rel = os.path.relpath(full, ROOT).replace(os.sep, "/")
        text = meta(rel, os.path.isdir(full))
        path = full + ".meta"
        if not os.path.exists(path) or open(path).read() != text:
            with open(path, "w", newline="\n") as f:
                f.write(text)
            written += 1
# Remove .meta files whose asset is gone.
for dirpath, _, filenames in os.walk(ROOT):
    for f in filenames:
        if f.endswith(".meta") and not os.path.exists(os.path.join(dirpath, f[:-5])):
            os.remove(os.path.join(dirpath, f))
print(f"{written} .meta files written")
