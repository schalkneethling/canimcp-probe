# Field-test runbook for issue #2

This runbook gets a real MCP client talking to the scratch Worker on your machine and turns the Worker's log into a findings table. Nothing is deployed, and nothing leaves your machine except what each client sends to `localhost`.

It covers four client setups (Claude Code, Cursor, MCP Inspector, `mcp-remote`), the same client at two versions, and the summary script. Write the results into [`field-test-2026-12.md`](field-test-2026-12.md).

## What the Worker logs

With field-log mode on, the Worker writes one JSON line to its console for every request to `/mcp` whose reply it reads to the end, whatever the HTTP method. A request whose reply stays open as a stream, or whose reply cannot be read, gets no line (see section 2). The line holds the arrival time, method, path, a few headers (`MCP-Protocol-Version`, `Mcp-Method`, `Mcp-Name`, `Mcp-Session-Id`, `Origin`, `Accept`, `User-Agent`, `Content-Type`), what the client declared (versions, `clientInfo`, capabilities), how the probe classified the request, and what it replied. It never holds the request body, tool-call arguments, or any other header, so an `Authorization` or `Cookie` header cannot appear (`test/field-log.test.ts` checks this).

Field-log mode is off unless you pass the variable on the command line. It is not in `wrangler.jsonc`, but a deploy could still set it (`wrangler deploy --var`, or a dashboard variable), so the Worker also logs only requests addressed to `localhost`, `127.0.0.1` or `[::1]`, which a deployed Worker never receives.

## 1. Start the Worker with field-log mode

Run these from `spikes/issue-1`. Use one log file per client run, named after the client and its version, so the summary script never mixes two runs.

```sh
cd spikes/issue-1
npm ci                      # first time only
mkdir -p .tmp               # .tmp/ is in .gitignore (checked: `git check-ignore spikes/issue-1/.tmp/x.log` matches)
npx wrangler dev --local --var FIELD_LOG:1 2>&1 | tee .tmp/field-claude-code-<version>.log
```

- `--var FIELD_LOG:1` is the `KEY:VALUE` form from `npx wrangler dev --help` ("A key-value pair to be injected into the script as a variable"). Wrangler 4.160.1 splits it on the first colon (`collectKeyValues` in `node_modules/wrangler/wrangler-dist/cli.js`). Wrangler prints the variable as `env.FIELD_LOG ("(hidden)")` at startup, which is expected.
- The Worker listens on `http://localhost:8787` unless wrangler says otherwise on its `Ready on ...` line.
- Stop it with Ctrl+C when the client run is done, then start it again with a new file name for the next run.
- `--local` keeps everything on your machine. Do not run `wrangler login`, `wrangler deploy` or any `--remote` command for this test.

Check the setup before you involve a client. In a second terminal, send one request and confirm a field-log line appears in the first terminal:

```sh
curl -s -o /dev/null -X OPTIONS http://localhost:8787/mcp -H "origin: https://check.example.test"
```

You should see a line that starts with `{"fieldLog":1,` and has `"method":"OPTIONS"`, and wrangler's own `OPTIONS /mcp 405` line. That check line will show up in the summary as its own sequence. Delete the log file and restart if you want it gone.

## 2. Call the diagnostic tool

Every client run ends the same way: ask the client to call the `spike_echo` tool on the server. The tool takes no arguments. It returns the era, the `Mcp-Session-Id` header it saw, and the envelope capabilities. A call that returns means the whole sequence (connect, list tools, call) happened. It does not prove every request is in the field log: a line is written only after the reply has been read to the end, so a request whose reply stays open as a stream (or whose read fails) has no line, even when a later `spike_echo` call succeeds. wrangler's own `[wrangler:info]` access lines in the same file still show that such a request arrived, so compare their count with the field-log lines.

Record the client's exact version for every run (`claude --version`, the Cursor "About" dialog, `npx @modelcontextprotocol/inspector --version`, and so on). Each version is its own shape.

## 3. Per-client steps

Each block names the source for the syntax and the date it was read (all 2026-11-21). Where a source did not cover something, the block says "not verified" and leaves it to you.

### Claude Code (command-line)

Source: <https://code.claude.com/docs/en/mcp>, read 2026-11-21.

```sh
claude mcp add --transport http probe http://localhost:8787/mcp
claude mcp list          # shows whether "probe" connected
```

- The syntax is `claude mcp add --transport http <name> <url>`. The default scope is `local`, which is available only to you in the current project. Add `--scope user` only if you want it in every project, and remove it afterwards.
- `/mcp` inside Claude Code shows server status.
- In a Claude Code session, ask it to call the `spike_echo` tool from the `probe` server. The page does not say how tools are named or shown in the session, so use whatever the session lists.
- Clean up afterwards: `claude mcp remove probe`.
- Not verified: how Claude Code reaches an older version for the two-version run. The page does not cover installing a specific version, so check Anthropic's install documentation for the way you installed it.

### Cursor (desktop)

Source: <https://cursor.com/docs/context/mcp>, read 2026-11-21.

Create `.cursor/mcp.json` in a throwaway project folder (the page names this as the project-level file; `~/.cursor/mcp.json` is the global one, so avoid it):

```json
{
  "mcpServers": {
    "probe": {
      "url": "http://localhost:8787/mcp"
    }
  }
}
```

- The page's own example shape is a `url` key under the server name inside `mcpServers`, with an optional `headers` object. It gives `http://localhost:3000/mcp` as its example URL.
- The page says to restart Cursor after changing local files, to use the toggle under **Customize** in the sidebar to enable or disable a server, and to read **MCP Logs** in the Output panel (Cmd+Shift+U) for connection problems.
- Open the throwaway folder in Cursor, then ask the agent chat to call the `spike_echo` tool. The page does not describe the chat flow, so follow Cursor's own prompts.
- Not verified: how to get an older Cursor version for the two-version run.

### MCP Inspector 2.x (protocol-era runs, not the browser client)

Sources: <https://modelcontextprotocol.io/docs/tools/inspector>, <https://modelcontextprotocol.io/docs/2026-07-28/tools/inspector/web.md>, <https://modelcontextprotocol.io/docs/2026-07-28/tools/inspector/configuration.md>, <https://modelcontextprotocol.io/docs/2026-07-28/tools/inspector/protocol-eras.md>, <https://modelcontextprotocol.io/docs/2026-07-28/tools/inspector/security.md>, all read 2026-11-21. The npm registry listed `@modelcontextprotocol/inspector` 2.16.0 as `latest` and 1.0.6 as `v1-latest` on the same day.

```sh
npx @modelcontextprotocol/inspector --server-url http://localhost:8787/mcp --transport http
```

The command prints a URL that carries a per-launch token. Open that exact URL, not `localhost:6274` typed from memory. In the Tools tab, select `spike_echo` and execute it.

Three things to know before you rely on this client for the browser findings:

1. **Inspector 2.x is not the browser-based client for this test.** The 2.x docs say a small Node server behind the web page owns the MCP connections and issues the upstream requests, so the probe sees a Node request, not a browser one: no browser `Origin` and no `OPTIONS` preflight. Use it for the protocol-era runs below, and record its row as a Node client. The browser-based run uses Inspector 1.x in Direct mode, described in the next section.
2. **The default protocol era is `legacy`.** The Inspector sends a plain `initialize` and never probes `server/discover` unless you ask. The era setting is in **Server Settings** (`legacy`, `auto`, `modern`) and as `--protocol-era <legacy|auto|modern>` on the command line (ad-hoc targets only, on the web client). To see the modern and fallback behaviour, make a second run with `--protocol-era auto`, and a third with `--protocol-era modern`. Each is a separate log file. According to the page, `auto` tries `server/discover` first and falls back to `initialize`, and `modern` pins `2026-07-28` with no fallback.
3. **Pin the version for the two-version run.** `npx @modelcontextprotocol/inspector@<version> ...` runs a named release (standard `npx` behaviour; the versions above come from the registry). The two published lines are 1.x and 2.x, which may behave differently.

Optional, and not a browser client: the same package has a CLI mode that repeats a run without clicking, for example `npx @modelcontextprotocol/inspector --cli --server-url http://localhost:8787/mcp --transport http --method tools/call --tool-name spike_echo`. Do not count it as the browser-based client.

### MCP Inspector 1.x in Direct mode (the browser-based client)

Sources: the README in `@modelcontextprotocol/inspector@1.0.6`, and the web UI bundle in `@modelcontextprotocol/inspector-client@1.0.6` (`dist/assets/index-CMQjLqo6.js`), both read from the npm tarballs on 2026-11-21. The bundle defines `CONNECTION_TYPES = ["direct", "proxy"]`, and the UI has a **Connection Type** selector with the options **Via Proxy** (the default) and **Direct**. In Direct mode the page's own `fetch` calls the server, so the browser sends `Origin` and, because the request carries `Content-Type: application/json` and MCP headers, an `OPTIONS` preflight first.

```sh
npx @modelcontextprotocol/inspector@1.0.6
```

1. Open the URL the command prints. It carries an `MCP_PROXY_AUTH_TOKEN` query parameter, so open that exact URL (README, "Authentication").
2. Set **Transport Type** to **Streamable HTTP**, the URL to `http://localhost:8787/mcp`, and **Connection Type** to **Direct**. Then connect.
3. Expect the connection to fail. The probe answers `OPTIONS` with 405 and no CORS headers (ADR-0001, section on CORS), so the browser blocks the real request after the preflight. That is fine: the field log still records the preflight with its `Origin`, which is what the issue asks for. Write down the error the Inspector shows.
4. Repeat once with **Connection Type** set to **Via Proxy**, in its own log file, so the findings can show the two side by side. In this mode the Inspector's Node proxy (port 6277 by default) makes the request, and the connection should succeed.

Not verified: the exact `Origin` value. It should be the page's own origin, `http://localhost:6274` by default (README: the UI runs on port 6274), but record what the log shows, not this guess.

### `mcp-remote` in front of a stdio-only client

Source: <https://github.com/geelen/mcp-remote> (README), read 2026-11-21. The npm registry listed version 0.16.7 the same day.

`mcp-remote` is a local stdio process that forwards to a remote HTTP URL, so a client that only starts stdio servers can reach the probe through it. The README shows this config shape, which it says Claude Desktop, Cursor and Windsurf use:

```json
{
  "mcpServers": {
    "probe-via-mcp-remote": {
      "command": "npx",
      "args": [
        "mcp-remote",
        "http://localhost:8787/mcp",
        "--allow-http",
        "--transport",
        "http-only"
      ]
    }
  }
}
```

- `--allow-http` is needed because the probe is plain `http`; the README warns it is for secure private networks only, and `localhost` qualifies. `--transport http-only` makes it use HTTP transport and fail if the server does not support it.
- `--debug` writes verbose logs to `~/.mcp-auth/{server_hash}_debug.log`.
- Put this block in Cursor's `.cursor/mcp.json` in the throwaway folder (the same file as above) so the end client is one you already tested directly, then call `spike_echo` from the agent chat.
- Record which `clientInfo` name appears in the summary: the proxy's or Cursor's. The README does not say which name `mcp-remote` sends, so the log is the only evidence.
- Pin a version for the two-version run with `mcp-remote@<version>` in `args` (standard `npx` behaviour).

### Claude Desktop remote connectors cannot be tested this way

Source: <https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp>, read 2026-11-21.

The page says Claude reaches your remote server from Anthropic's own cloud infrastructure, and that servers on a private network, behind a VPN or blocked by a firewall will not connect. A server on `localhost` is on your private machine, so the remote-connector path cannot reach the probe. The page says that a server set up through `claude_desktop_config.json` is a separate, local mechanism. This runbook does not verify that file's location or syntax, so use the `mcp-remote` approach above only if you have confirmed it for your Claude Desktop version.

## 4. The same client at two versions

For each client you can run at two versions (the Inspector and `mcp-remote` are pinned with `npx ...@<version>`; for Claude Code and Cursor see the "not verified" notes above):

1. Start the Worker with a log file named for version A, run the client, call `spike_echo`, stop the Worker.
2. Start it again with a log file named for version B and repeat.
3. Summarise each file. The two versions get separate rows in the findings table, because each version is its own shape.

## 5. Turn the log into findings

From `spikes/issue-1`:

```sh
node scripts/field-summary.ts .tmp/field-claude-code-<version>.log
```

To also compare each `clientInfo` name with canimcp's client list, clone canimcp and pass the checkout with `--canimcp`:

```sh
git clone --depth 1 https://github.com/blues/canimcp.git ../../../canimcp
```

```sh
node scripts/field-summary.ts .tmp/field-claude-code-<version>.log --canimcp ../../../canimcp
```

The script reads `id` and `clientInfo_name` from every `data/clients/*.yaml` file and matches each name the way canimcp's own conformance import does: exact `clientInfo_name`, then `id`, then the slugified name (`scripts/canimcp-match.ts` cites the canimcp source). It prints the canimcp commit it compared against, a table of how each name matched, and a "Names that need an alias" list. A name that matches only by slug is in that list, because the issue asks for every name that does not match a `clientInfo_name` or `id` exactly.

`node` runs the `.ts` file directly, so there is no build step (Node v26.13.1 was used for the spike). The script prints Markdown: a summary table with one row per client sequence and every per-client fact, one request-by-request table per sequence with timestamps to the second, and the list of `clientInfo` names seen. Paste those into `field-test-2026-12.md`. To pipe a run straight into a file, redirect it: `node scripts/field-summary.ts .tmp/<log> > .tmp/<log>.md`.

How the script groups requests: by `Mcp-Session-Id` (minted by the probe, then echoed), otherwise by user agent plus `clientInfo` name and version, and it starts a new sequence after five minutes of silence. A value the client did not send prints as the word `absent`. Check the output against the log by eye once, because the grouping is a heuristic.

When you are done, close every client you pointed at the probe and remove the throwaway configuration (`claude mcp remove probe`, delete the `.cursor` folder you created).
