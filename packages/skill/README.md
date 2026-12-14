# @beacio/skill

Help your coding agent build or adapt Bluetooth Low Energy web apps for iPhone and iPad. Start with the [quickstart](https://beacio.com/docs-md/quickstart.md) or give your agent a local copy. No package is required for a working Web Bluetooth site. Safari gains `navigator.bluetooth` through the beacio extension. Connections while locked, alerts, beacon scans, timed writes and peripheral mode have [additional requirements](https://beacio.com/docs-md/premium.md).

## Use the skill offline

For projects that keep agent resources in npm, install with `npm install --save-dev @beacio/skill`. This package contains instructions and examples. It has no application runtime. An npm install alone does not configure a coding agent.

Copy the entire `node_modules/@beacio/skill/skills/web-bluetooth-device-app/` directory, including `references/`, into the skill directory your agent reads. Review existing files first.

| Agent | Project directory |
| --- | --- |
| Codex, GitHub Copilot, Gemini CLI | `.agents/skills/` |
| Claude Code | `.claude/skills/` |
| Cursor | `.cursor/skills/` |

Or read [the instructions](skills/web-bluetooth-device-app/SKILL.md) directly. Try “Build a BLE dashboard for my sensor on iPhone. Alert me when a reading crosses a threshold.” Supply a protocol if the device uses custom services.

## Integration files

- `skills/web-bluetooth-device-app/SKILL.md` and its references form the portable skill. Use that single folder for new installs. It includes local examples for a central and a peripheral.
- `SKILL.md` at the package root remains a compatibility entry for consumers reading the package's main file.
- `mcp-skill.json` contains a [Skills over MCP](https://modelcontextprotocol.io/extensions/skills/overview) entry. Its resource URIs refer to files under the named folder. Verify raw byte sizes and SHA-256 digests before serving them. The file alone neither starts a server nor activates a skill.

See [other installation options](https://github.com/wklm/beacio-sdk/blob/main/SKILLS.md).
