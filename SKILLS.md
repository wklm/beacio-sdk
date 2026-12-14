# Build Bluetooth LE web apps for iPhone or iPad

Give your coding agent the [quickstart](https://beacio.com/docs-md/quickstart.md) and describe the app. No skill or package is required. The beacio Safari extension supplies Web Bluetooth on HTTPS. Ask for the behavior you want, including connections while locked, iOS alerts, beacon scans, timed writes or having the phone advertise a custom GATT service.

## Keep the instructions offline

Use [web-bluetooth-device-app](web-bluetooth-device-app/SKILL.md) with its entire `references/` folder. Choose one installation method.

- Copy `web-bluetooth-device-app/` into your project's `.agents/skills/` for Codex, GitHub Copilot or Gemini CLI, `.claude/skills/` for Claude Code, or `.cursor/skills/` for Cursor. Preserve project instructions and review any existing installation first.
- With the optional [skills CLI](https://github.com/vercel-labs/skills), run `npx skills add beacio.com` after the [discovery index](https://beacio.com/.well-known/agent-skills/index.json) lists this skill. To use the GitHub mirror, run `npx skills add wklm/beacio-sdk --skill web-bluetooth-device-app`. That third-party CLI supports opting out of usage collection with `DISABLE_TELEMETRY=1`.
- Open the [web copy](https://beacio.com/.well-known/agent-skills/web-bluetooth-device-app/SKILL.md) or extract the [ZIP](https://beacio.com/.well-known/agent-skills/web-bluetooth-device-app.zip) inside a directory named `web-bluetooth-device-app`. The [discovery index](https://beacio.com/.well-known/agent-skills/index.json) contains the SHA-256 digest of the ZIP.

For existing users, `beacio-sdk-consumer` remains a compatibility name for the same workflow. When updating, replace that installation with the new directory to avoid loading both. For the site setup or an agent without browsing, use [Build with an agent](https://beacio.com/docs#build-with-an-agent).

These files are mirrored from the beacio project. Changes made directly in this public mirror are overwritten.
