# Changelog

## Unreleased · 1.0.0 candidate

- Forward stdio calls to a Streamable HTTP gateway with JSON and SSE response handling.
- Carry session and protocol headers through initialization and attempt cleanup on EOF.
- Resolve linked command paths, serialize initialization and require HTTPS outside loopback.
