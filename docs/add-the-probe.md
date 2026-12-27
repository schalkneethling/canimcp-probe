# Add the probe to your MCP client

The probe is one public endpoint with one tool. Connect your Model Context Protocol (MCP) client to
it, call the tool, and read what the client declared about itself: its name, its protocol version and
the features it supports.

```text
https://canimcp-probe.browser-compat.dev/mcp
```

It uses the Streamable HTTP transport. There is nothing to install, and you need no account or key.

**The probe stores what your client declares**, for 90 days, and publishes it in aggregated reports.
It does not store your IP address or anything from your conversation. Cloudflare, which hosts it, does
keep IP addresses for a while. Read the
[privacy notice](https://canimcp-probe.browser-compat.dev/privacy) first.

## Make a reporter label (optional, recommended)

A reporter label is a random string your client sends with each request. Connecting stores several
observations, not one, and **only a label lets you delete all of them**. It also lets the report count
how many different people saw the same thing. The cost is that it links your observations to each
other.

Make one on macOS or Linux, or use the button on the
[landing page](https://canimcp-probe.browser-compat.dev/):

```bash
openssl rand -base64 12 | tr '+/' '-_'
```

Put it where the snippets below say `<your-label>`, in place of the angle brackets too, and keep it, because you need it to delete your
data. Do not share it: anyone who knows it can delete your observations. If you do not want a label,
leave the header out.

## Connect your client

Each section says when its steps were checked, and with which version.

### Claude Code

```bash
claude mcp add --transport http canimcp-probe https://canimcp-probe.browser-compat.dev/mcp --header "Reporter-Label: <your-label>"
```

This adds the probe to the current project only. Start `claude` in that project and ask:

> Call the describe_observation tool from the canimcp-probe server and show me its full result.

Claude Code shows the result as JSON. `storage` says whether the observation was stored, and gives the
command that deletes it.

To remove the probe again:

```bash
claude mcp remove canimcp-probe
```

**Checked:** 2026-12-27 with Claude Code 2.1.358, with `claude -p` instead of an interactive session.
[Claude Code's MCP documentation](https://code.claude.com/docs/en/mcp)

### Cursor

Create `.cursor/mcp.json` in a project folder:

```json
{
  "mcpServers": {
    "canimcp-probe": {
      "url": "https://canimcp-probe.browser-compat.dev/mcp",
      "headers": {
        "Reporter-Label": "<your-label>"
      }
    }
  }
}
```

Restart Cursor, open the folder, make sure the server is on, and ask the agent:

> Call the describe_observation tool from the canimcp-probe server and show me its full result.

The label is now in a file in your project, so do not commit it. To remove the probe, delete its entry
from the file.

**Checked:** 2026-12-12 with Cursor 3.34.14, without the `headers` part and against a local copy of the
probe. On 2026-12-27, Cursor's command line (2026.01.23) read the file above and found the tool on the
public probe. [Cursor's MCP documentation](https://cursor.com/docs/mcp)

### MCP Inspector

Version 2 needs a recent Node.js: 22.23.4, 24.22.1 or 26.12.1, or later in the same line.

```bash
npx @modelcontextprotocol/inspector@2.21.0 --server-url https://canimcp-probe.browser-compat.dev/mcp --transport http --header "Reporter-Label: <your-label>"
```

1. Open the URL it prints, with its token.
2. Turn on the switch on the server's card, and wait for **Connected**.
3. Open **Tools**, select **Describe this observation**, then **Execute Tool**.

Or do it all in the terminal. This is a separate client, which calls itself `inspector-cli`:

```bash
npx @modelcontextprotocol/inspector@2.21.0 --cli --server-url https://canimcp-probe.browser-compat.dev/mcp --transport http --header "Reporter-Label: <your-label>" --method tools/call --tool-name describe_observation
```

**Checked:** 2026-12-27 with MCP Inspector 2.21.0, both ways.
[The Inspector's documentation](https://modelcontextprotocol.io/docs/tools/inspector)

### mcp-remote

Some clients can only start a local program. `mcp-remote` is such a program, and it passes everything
on to a remote server. Clients that read an `mcpServers` file take this entry:

```json
{
  "mcpServers": {
    "canimcp-probe": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote@0.20.0",
        "https://canimcp-probe.browser-compat.dev/mcp",
        "--transport",
        "http-only",
        "--header",
        "Reporter-Label:<your-label>"
      ]
    }
  }
}
```

There is no space after `Reporter-Label:`. `mcp-remote`'s documentation writes it that way because some
clients break arguments that contain spaces.

If your client can connect to a URL itself, do that instead. `mcp-remote` adds its own name to your
client's, for example `my-client (via mcp-remote 0.20.0)`, and sends one connection of its own first.

**Checked:** 2026-12-27 with mcp-remote 0.20.0, started with these arguments by a small test script, not
by a released client. [mcp-remote's documentation](https://github.com/geelen/mcp-remote)

### Any other client

Look for a way to add a remote or HTTP server, and give it:

| Setting                  | Value                                          |
| ------------------------ | ---------------------------------------------- |
| Name                     | `canimcp-probe`                                |
| Transport                | Streamable HTTP, sometimes `http`; never `sse` |
| URL                      | `https://canimcp-probe.browser-compat.dev/mcp` |
| Authentication           | None                                           |
| Request header, optional | `Reporter-Label: <your-label>`                 |

If the client cannot send a header, put the label in the URL instead. Cloudflare, which hosts the
probe, records URLs, so prefer the header:

```text
https://canimcp-probe.browser-compat.dev/mcp/r/<your-label>
```

These steps are general and were not checked with a particular client.

## What the tool shows

The tool takes no input. It describes the request that called it, and starts like this:

```text
Observation id: 95f2e00c-6176-4f6d-8607-5df41f7209f2
Received at: 2026-12-27T18:35:03.693Z
Protocol revision: (not sent)
Era: legacy
Method: tools/call
```

- **Era** is `modern` if the client sends its declaration with every request (protocol revision
  `2026-07-28`), or `legacy` if it sends it once, when it connects. For a legacy client, read the lines
  that start with **Declared**.
- **(not sent)** means the client left that out. It is not an error.
- **Retention** says how long the observation is kept, and the next line is the command that deletes it. If
  a daily limit was reached, the line is **Stored: no (daily cap)** instead.

Some clients show JSON instead. It holds what the probe saw in this request, and `storage` says whether
the observation was stored and how to delete it. It leaves out the list of what the probe never records
and, for a legacy client, everything about its session, including the **Declared** lines. An assistant may
also shorten or reword the result, so ask for the full result.

## What the probe cannot see

MCP has two generations of its protocol, modern and legacy, and some clients can speak both. Many of
those have a setting for it, and some use legacy unless you change that.

**A client that asks the server which generation it knows always gets the answer "modern" here**, because
the probe knows both. So the probe never sees how that client behaves with an older server, and a missing
legacy result does not mean that the client lacks legacy support.

If your client has such a setting, connect once with each value. For MCP Inspector, add
`--protocol-era legacy`, which is the default, or `--protocol-era modern` to the command.

The probe also sees only what a client **declares**. It does not test whether a feature works.

## Delete what you sent

These commands work in a macOS or Linux shell. A reply of `204` means it is deleted, and `404` means
there was nothing to delete.

Everything sent with your label:

```bash
curl -i 'https://canimcp-probe.browser-compat.dev/forget' -H 'Content-Type: application/json' -d '{"reporter_label":"REPORTER_LABEL"}'
```

One observation, by the id the tool showed:

```bash
curl -i 'https://canimcp-probe.browser-compat.dev/forget' -H 'Content-Type: application/json' -d '{"observation_id":"OBSERVATION_ID"}'
```

The second command deletes only the request that called the tool. The requests your client made to
connect stay until the 90 days are over, and without a label you cannot delete them yourself.

Remove the probe from your client first, because a client that is still connected can send new
observations. If the reply is `404` right after you used the probe, try again after a few seconds. A
deleted observation can still be recovered from the database's backups for 30 days, and
a published report is not changed. The
[privacy notice](https://canimcp-probe.browser-compat.dev/privacy) has the details.

## If it does not work

| What you see                                 | What to do                                                                                             |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| The server connects but no tool is listed    | Ask for `describe_observation` by name, and check that your client lets you use tools from this server |
| `405` when you open the URL in a browser     | Nothing is wrong. The endpoint answers MCP clients, not browsers                                       |
| The tool shows no reporter label             | The label must be 8 to 32 characters from `A-Za-z0-9_-`. The probe ignores any other                   |
| `429`                                        | Too many requests. Wait a minute                                                                       |
| The tool says `Stored: no (daily cap)`       | A daily limit was reached. The rest of the reply is still correct                                      |
| Your client tries the old HTTP+SSE transport | The probe does not support it. Choose Streamable HTTP                                                  |

For anything else, [open an issue](https://github.com/schalkneethling/canimcp-probe/issues). Leave your
reporter label out of it.
