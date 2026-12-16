# BUBU BRAIN MCP Bridge

Connect a desktop client that launches a local process to your existing [BUBU BRAIN](https://bubu-brain.com/) MCP gateway. The client sends newline-delimited JSON-RPC over stdio. The bridge forwards requests over Streamable HTTP and returns JSON or server-sent events to the client.

**Node.js 20+ · No runtime dependencies · [MIT](LICENSE)**

## Choose your connection

| What you have | Where to start |
| --- | --- |
| A stdio client and an agent gateway URL | Follow the steps below |
| A client with native Streamable HTTP and custom headers | Connect directly to the gateway with your scoped key |
| A local Microstack on port 18920 | Use the [kernel CLI](https://github.com/bubu-brain-com/bubu-brain/blob/main/CLI.md) or REST API. This bridge requires a separate MCP gateway |
| A file or repository workflow | See [BUBU DATA](https://github.com/bubu-brain-com/bubu-data) and [agent skills](https://github.com/bubu-brain-com/skills) |

## Start with the published npm package

Version 1.0.0 is published on [npm](https://www.npmjs.com/package/bubu-brain-mcp/v/1.0.0). Configure the existing gateway and exactly one scoped credential source before starting the bridge.

    npx -y bubu-brain-mcp@1.0.0

The process reads JSON-RPC on stdin. Let your MCP client launch it. For the client configuration shown below, use `npx` as the command and `["-y", "bubu-brain-mcp@1.0.0"]` as the arguments instead of the local `node` / `index.mjs` pair. Retain the same gateway URL and scoped credential settings. Use the executable path required by your client and operating system. If the package cannot be retrieved, use the source checkout below.

## Run from source

Use a maintained Node.js release and Git. The tests use a temporary loopback server and synthetic credentials. No account or install step is needed.

~~~sh
git clone https://github.com/bubu-brain-com/bubu-brain-mcp.git
cd bubu-brain-mcp
node --version
node --test bridge.test.mjs
node -p "require('node:path').resolve('index.mjs')"
~~~

Copy the last line of output into your client's arguments. Create a key scoped to the intended agent and store it as plain text in a private file outside this checkout, readable only by the client account. Replace the example paths and URL before starting.

### Windows PowerShell

~~~powershell
$env:BUBU_MCP_URL = 'https://gateway.example.org/mcp'
$env:BUBU_API_KEY_FILE = Join-Path $HOME 'bubu-agent.key'
node .\index.mjs
~~~

### Linux and macOS

~~~sh
export BUBU_MCP_URL='https://gateway.example.org/mcp'
export BUBU_API_KEY_FILE="$HOME/.config/bubu/agent.key"
node ./index.mjs
~~~

A quiet terminal means the process is waiting for input. End it before configuring your client. The client launches its own process.

### Desktop client configuration

Merge this server into your existing configuration. On Windows, forward slashes work in Node paths. On Unix, use absolute paths such as /opt/bubu/index.mjs and /home/alex/.config/bubu/agent.key.

~~~json
{
  "mcpServers": {
    "bubu-brain": {
      "command": "node",
      "args": ["C:/Tools/bubu-brain-mcp/index.mjs"],
      "env": {
        "BUBU_MCP_URL": "https://gateway.example.org/mcp",
        "BUBU_API_KEY_FILE": "C:/Users/Alex/bubu-agent.key"
      }
    }
  }
}
~~~

Restart the client and inspect its tool list. A successful initialize exchange followed by notifications/initialized and tools/list verifies discovery without writing memories. Review permissions before enabling writes.

## Configuration

| Variable | Contract |
| --- | --- |
| BUBU_MCP_URL | Full agent endpoint including path. Use HTTPS remotely. Plain HTTP is limited to loopback. Credentials, query strings and fragments are rejected. |
| BUBU_API_KEY_FILE | Preferred key source. The bridge reads the file at startup. Restart after rotation. |
| BUBU_API_KEY | Alternative injected secret sent as X-API-Key. Set exactly one key source. |
| BUBU_TENANT_ID | Optional X-Tenant-Id. Use 1–128 letters (ASCII), digits, underscores or hyphens. |
| BUBU_TIMEOUT_MS | Request timeout in milliseconds. Default 30000, range 1–600000. |

## Memory retrieval across MCP clients

The bridge forwards the gateway's advertised tools. It does not create additional tools or expose the Microstack's native REST routes. Inspect `tools/list` and the input schemas after initialization; the actual gateway connection and agent permissions determine which operations are available.

A read-only recall workflow starts with the discovered lexical search or recall operation. Evaluate the matching records, select an appropriate anchor, retain its full entry hash and actual timestamp, and use exact lookup if offered. A keyword-filtered time range can omit replies with different wording. If the connection offers no authorized keyword-free context operation, report that limitation rather than claiming that the whole conversation was examined. An error or timeout is not an empty search result.

See the [native REST reference](https://github.com/bubu-brain-com/bubu-brain/blob/main/REST_API.md) for the separate local interface and the [skills repository](https://github.com/bubu-brain-com/skills) for agent workflow guidance.

## Transport and troubleshooting

Each process maintains one gateway session. It forwards the negotiated protocol version and session ID, rejects redirects and checks response IDs. Closing stdin drains pending calls and attempts a session DELETE. Input lines and HTTP responses have a 16 MiB limit each. The bridge does not install a kernel or start a listener.

| Symptom | Check |
| --- | --- |
| Client cannot start Node | Use the absolute executable path from Get-Command node or command -v node |
| Startup fails | Check the key file under the client account and remove any competing key variable |
| 401 or 403 | Check agent scope, key rotation and tenant |
| 404 or HTML response | Check the full MCP route and proxy configuration |
| Timeout after a write | Check the operation on the server before retrying |

[Support](SUPPORT.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Changes](CHANGELOG.md)

The [registry manifest](server.json) identifies the published stdio package. The bridge and native memory kernel have independent version and license terms. The gateway's actual tool catalogue and permissions determine memory capabilities.
