# Minimal image so Glama (and other MCP hosts) can sandbox-run the beacio MCP
# server over stdio. It launches the published npm package, which speaks the
# Model Context Protocol on stdin/stdout, so no ports are exposed.
FROM node:26-slim
ENTRYPOINT ["npx", "--yes", "--package=@beacio/mcp", "beacio-mcp"]
