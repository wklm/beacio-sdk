# Integrating the beacio SDK

With the beacio Safari extension enabled, websites can use `navigator.bluetooth` directly. The npm packages provide optional helpers.

<!-- beacio:shared-block:start (managed by scripts/sync-agent-rules.mjs — do not edit between markers) -->
## Safari on iPhone

Call `requestDevice()` from a user gesture. Use `getDevices()` to retrieve existing grants. With the beacio extension enabled, a cross-origin frame needs Bluetooth delegation from the embedding page through Permissions Policy.
<!-- beacio:shared-block:end -->

## Packages

- [Core SDK](core/AGENTS.md) for device discovery, GATT operations and reconnects.
- [Device profiles](core/src/profiles/AGENTS.md) for typed services and characteristics.
- [Detection](core/detect/AGENTS.md) for an installation prompt.
- [React](react-sdk/AGENTS.md) for hooks and components.
- [MCP tools and the CLI](mcp/AGENTS.md) for installation plans, examples and troubleshooting.
- [Integration skill](skill/AGENTS.md) for agent setup.
