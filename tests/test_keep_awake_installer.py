"""Small pure settings-merge checks. No real configuration is edited here."""

import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

path = Path(__file__).resolve().parents[1] / "setup-scripts/install_keep_awake.py"
spec = importlib.util.spec_from_file_location("keep_awake_installer", path)
installer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)

OLD = '"C:/Python313/python.exe" "C:/Joro/keep_awake.py" hook'
MOD = r"C:\Joro\integrations\claude\joro-keep-awake"
KEY = installer.PLUGIN_DIRS


def former_install(extra=None):
    """Settings as the hook-based installer left them, plus anything the user had."""
    groups = {}
    for event in ("UserPromptSubmit", "PreToolUse", "Notification", "SessionEnd"):
        group = {"hooks": [{"type": "command", "command": OLD, "timeout": 5}]}
        if event == "Notification":
            group["matcher"] = "idle_prompt"
        groups[event] = [group]
    settings = {"hooks": groups}
    for key, value in (extra or {}).items():
        settings[key] = value
    return settings


class InstallerTests(unittest.TestCase):
    def test_upgrade_removes_joro_hooks_and_keeps_user_hooks(self):
        original = former_install()
        original["hooks"]["Stop"] = [{"hooks": [{"type": "command", "command": "user-stop"}]}]
        original["hooks"]["PreToolUse"].append({"matcher": "Bash", "hooks": [
            {"command": OLD}, {"command": "user-command"}]})
        updated = installer.remove_hooks(original, OLD)
        self.assertEqual(updated["hooks"], {
            "Stop": [{"hooks": [{"type": "command", "command": "user-stop"}]}],
            "PreToolUse": [{"matcher": "Bash", "hooks": [{"command": "user-command"}]}]})

    def test_only_joro_hooks_leaves_no_hooks_key(self):
        self.assertEqual(installer.remove_hooks(former_install({"model": "x"}), OLD), {"model": "x"})

    def test_hook_removal_without_a_former_command_changes_nothing(self):
        original = {"hooks": {"Stop": [{"hooks": []}]}}
        self.assertEqual(installer.remove_hooks(original, None), original)
        self.assertEqual(installer.remove_hooks(original, OLD), original)

    def test_mod_folder_is_added_beside_user_entries(self):
        user = r"D:\my-mods\one"
        updated = installer.plugin_dirs({"env": {KEY: user, "OTHER": "keep"}}, None, MOD)
        self.assertEqual(updated["env"], {KEY: user + os.pathsep + MOD, "OTHER": "keep"})

    def test_repeat_install_does_not_duplicate_and_moves_an_old_folder(self):
        once = installer.plugin_dirs({}, None, MOD)
        self.assertEqual(once, {"env": {KEY: MOD}})
        self.assertEqual(installer.plugin_dirs(once, MOD, MOD), once)
        self.assertEqual(installer.plugin_dirs(once, None, MOD.lower()), {"env": {KEY: MOD.lower()}})
        moved = installer.plugin_dirs(once, MOD, r"E:\Joro\joro-keep-awake")
        self.assertEqual(moved, {"env": {KEY: r"E:\Joro\joro-keep-awake"}})

    def test_uninstall_removes_only_the_mod_folder(self):
        user = r"D:\my-mods\one"
        both = {"env": {KEY: user + os.pathsep + MOD}}
        self.assertEqual(installer.plugin_dirs(both, MOD, None), {"env": {KEY: user}})
        self.assertEqual(installer.plugin_dirs({"env": {KEY: MOD}}, MOD, None), {})
        self.assertEqual(installer.plugin_dirs({"env": {KEY: MOD, "A": "b"}}, MOD, None), {"env": {"A": "b"}})

    def test_unexpected_env_shapes_are_refused(self):
        with self.assertRaises(ValueError):
            installer.plugin_dirs({"env": []}, None, MOD)
        with self.assertRaises(ValueError):
            installer.plugin_dirs({"env": {KEY: 3}}, None, MOD)

    def test_edit_settings_upgrades_a_real_file_with_a_backup(self):
        with tempfile.TemporaryDirectory(prefix="joro-installer-test-") as temp:
            settings, install = Path(temp) / "settings.json", Path(temp) / "install"
            settings.write_text(json.dumps(former_install({"env": {"KEEP": "1"}})), encoding="utf-8")
            with patch.object(installer, "CLAUDE", settings), patch.object(installer, "INSTALL", install):
                installer.edit_settings(OLD, None, MOD)
                self.assertEqual(json.loads(settings.read_text(encoding="utf-8")), {"env": {"KEEP": "1", KEY: MOD}})
                self.assertEqual(len(list((install / "backups").glob("claude-settings-*.json"))), 1)
                installer.edit_settings(None, MOD, None)
                self.assertEqual(json.loads(settings.read_text(encoding="utf-8")), {"env": {"KEEP": "1"}})

    def test_mod_files_are_installed(self):
        for name in ("/.claude-plugin/plugin.json", "/hooks/hooks.json", "/hooks/register.ts", "/hooks/rule.ts"):
            self.assertIn(installer.CLAUDE_MOD + name, installer.FILES)
            self.assertTrue((path.parents[1] / (installer.CLAUDE_MOD + name)).is_file())

    def test_version_file_is_the_manifest_source(self):
        declared = (path.parents[1] / "VERSION").read_text(encoding="utf-8").strip()
        self.assertRegex(declared, r"^\d+\.\d+\.\d+$")
        self.assertEqual(installer.version(), declared)


if __name__ == "__main__":
    unittest.main()
