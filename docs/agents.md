# Connect an agent

Open Profile → Connect an agent, choose a name, then choose Create token.
The token appears once. Copy the connection instruction into your agent's settings.
If you lose the token, revoke it and create another. Keep it private: anyone
holding it can use its permissions. Only its SHA-256 digest and final four
characters are stored. The public guide never includes a token.

## Use with ChatGPT

### Access modes

- Read-write key with a Bearer header: read, post and correct meals. Existing keys retain read-write access.
- Read-only key with a Bearer header: read meals. Posting or correcting returns 403.
- Read-only key in an address: use GET `/agent/<key>/meals` or GET `/agent/<key>/meals/<id>`. The list supports the same `from`, `to` and `limit` as the header API. A read-write key in an address is refused with 403. Address writes are always refused.

Profile offers read-and-write tokens, read-only tokens and read-only links. Tokens last until revoked; links expire in 30 days. Paste the shown-once `/mcp/k/<key>` link into ChatGPT as its server address, without a Bearer header. Expired and revoked links return401. Revoke either kind from Profile → Agents. Revocation stops subsequent calls immediately. The same 60-call-per-minute key limit applies to address and Bearer reads.

Treat an address key as a password: anyone with the address can read your meals until you revoke the key. Do not share the address publicly. Responses use no-store, noindex and no-referrer. The app redacts secret paths in errors and never records the key in agent activity or analytics. Hosting-provider request logs can still retain the address; those logs are outside the app and accessible to authorized project members.


**1.** Create a token in Profile → Connect an agent.

**2.** In the GPT editor, create an Action and import the schema from the address shown below.

**3.** Choose API key authentication, select Bearer, and paste your My Food AI token.

**4.** Test the Action in the GPT editor. It can list and read your meals, post a meal, and correct a meal. Revoke its token in Profile → Connect an agent to remove access. Keep this GPT set to Only me. A GPT uses your token for everyone who runs it, so anyone you share it with can read, post and correct your meals.

Schema address:

```text
https://my-food-ai-ten.vercel.app/api/agent/openapi.json
```

On a local or preview deployment, use the same website address as this guide. The token goes in the Authorization header. Keep it out of the schema address. A read-write token permits reading, posting and correcting; a read-only key permits reading only.

## Connection

The deployed MCP address is `https://my-food-ai-ten.vercel.app/mcp`.
The public reference is `/api`; its plain-text twin is `/api.txt`, also
served from `/api` when Accept prefers text/plain. The legacy `/agents/guide`
and `/agents/guide.md` addresses redirect to those pages. This repository
reference retains the detailed schemas and error catalogue.
Use `Authorization: Bearer <token>` and `Content-Type: application/json`.
Replace `<token>` with your private token. On a local or preview deployment,
use that deployment's origin for all addresses.

The MCP server accepts JSON-RPC 2.0 over HTTP POST. It implements protocol
version `2025-06-18`: initialize, notifications/initialized, ping, tools/list
and tools/call. Responses are JSON; there is no server-initiated event stream
or resumable session. GET /mcp returns 405 for programs; explicit Accept: text/html shows the
public server-address page without authenticating or calling a tool. Authenticated DELETE /mcp returns
204, ending the stateless session; it does not revoke a token or delete a meal.
Notifications return 202 with no body. Each batch entry is a separate call.

The examples below are one real local sequence with identifiers and timestamps
normalized. Use the meal id returned by your own log_meal call in later get_meal
and correct_meal calls; the printed example ids do not identify deployed meals.

A request uses {jsonrpc, id, method, params}. Tool calls use method tools/call
and params {name, arguments}. The server's tools/list includes the same input
schemas below, with descriptions. Types, required fields and numeric limits
are machine-readable JSON; additionalProperties: false describes the advertised
contract, so send only the documented fields.

## log_meal

Post a meal as the token owner. Processing starts asynchronously.

`time_zone` is optional. Supply the current named IANA zone, for example
`Asia/Tokyo`, when known. When omitted, the server uses the most recently
created, undeleted meal with a recorded capture zone belonging to the token
owner. Legacy meals with no recorded zone are ignored. If no prior zone is
recorded, supply one before posting; otherwise the request returns HTTP 400.
An invalid explicitly supplied zone also returns HTTP 400. No server-local or
UTC substitute is invented. The resolved canonical zone commits with the meal.

Input schema:

```json schema
{
  "type": "object",
  "properties": {
    "time_zone": {
      "type": "string",
      "minLength": 1,
      "maxLength": 100
    },
    "caption": {
      "type": "string",
      "minLength": 1,
      "maxLength": 2000
    },
    "eaten_at": {
      "type": "string",
      "format": "date-time"
    }
  },
  "required": [
    "caption"
  ],
  "additionalProperties": false
}
```

Output: An object with id (meal UUID), caption (trimmed string), eaten_at (ISO instant), time_zone (the resolved canonical capture zone), and status ("queued"). Nutrition is not returned until processing finishes. Supply eaten_at to preserve when the meal was eaten; omit it to use the current time.

Example request (UUIDs and timestamps normalized from the local run):

```json request
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "log_meal",
    "arguments": {
      "caption": "coffee",
      "eaten_at": "2026-11-22T08:00:00.000Z"
    }
  }
}
```

Example response (the actual JSON-RPC envelope):

```json response
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "content": [
      {
        "type": "text",
        "text": "{\"id\":\"00000001-1111-4111-8111-111111111111\",\"caption\":\"coffee\",\"eaten_at\":\"2026-11-22T08:00:00.000Z\",\"status\":\"queued\"}"
      }
    ]
  }
}
```

## list_meals

Read your meals, newest eaten_at first, then descending id.

Input schema:

```json schema
{
  "type": "object",
  "properties": {
    "from": {
      "type": "string"
    },
    "to": {
      "type": "string"
    },
    "limit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 50,
      "default": 20
    }
  },
  "required": [],
  "additionalProperties": false
}
```

Output: An object with meals (array). Each meal contains id, caption, eaten_at and status. A ready meal also has totals and summary (English string); other statuses omit those two fields. from is inclusive and to is exclusive. Both accept ISO dates or ISO date-times. With no date filters, the latest limit meals are returned. This interface has no pagination cursor.

Example request (UUIDs and timestamps normalized from the local run):

```json request
{
  "jsonrpc": "2.0",
  "id": 2,
  "method": "tools/call",
  "params": {
    "name": "list_meals",
    "arguments": {
      "limit": 1
    }
  }
}
```

Example response (the actual JSON-RPC envelope):

```json response
{
  "jsonrpc": "2.0",
  "id": 2,
  "result": {
    "content": [
      {
        "type": "text",
        "text": "{\"meals\":[{\"id\":\"00000001-1111-4111-8111-111111111111\",\"caption\":\"coffee\",\"eaten_at\":\"2026-11-22T08:00:00.000Z\",\"status\":\"queued\"}]}"
      }
    ]
  }
}
```

## get_meal

Read one meal that belongs to the token owner.

Input schema:

```json schema
{
  "type": "object",
  "properties": {
    "id": {
      "type": "string",
      "format": "uuid"
    }
  },
  "required": [
    "id"
  ],
  "additionalProperties": false
}
```

Output: A meal object with id, caption, eaten_at, status, items (array) and thread (array). Ready meals also contain totals and summary. Each thread entry has id, author, body and created_at. Items are the current detail records, with food identity, portion and nutrition fields; unavailable values can be null. The thread is ordered by created_at. A missing, deleted, malformed or other-owner id is refused as Not found.

Example request (UUIDs and timestamps normalized from the local run):

```json request
{
  "jsonrpc": "2.0",
  "id": 3,
  "method": "tools/call",
  "params": {
    "name": "get_meal",
    "arguments": {
      "id": "00000001-1111-4111-8111-111111111111"
    }
  }
}
```

Example response (the actual JSON-RPC envelope):

```json response
{
  "jsonrpc": "2.0",
  "id": 3,
  "result": {
    "content": [
      {
        "type": "text",
        "text": "{\"id\":\"00000001-1111-4111-8111-111111111111\",\"caption\":\"coffee\",\"eaten_at\":\"2026-11-22T08:00:00.000Z\",\"status\":\"queued\",\"items\":[],\"thread\":[]}"
      }
    ]
  }
}
```

## correct_meal

Add a correction to your meal and queue another analysis.

Input schema:

```json schema
{
  "type": "object",
  "properties": {
    "id": {
      "type": "string",
      "format": "uuid"
    },
    "text": {
      "type": "string",
      "minLength": 1,
      "maxLength": 4000
    }
  },
  "required": [
    "id",
    "text"
  ],
  "additionalProperties": false
}
```

Output: An object with id (the meal UUID), comment (the new post_comments record, including id, post_id, author, body and created_at), and status ("queued"). text is trimmed before storage. The original meal remains yours; this operation adds a thread entry rather than replacing the caption. Read the meal again after processing to inspect its updated items and totals.

Example request (UUIDs and timestamps normalized from the local run):

```json request
{
  "jsonrpc": "2.0",
  "id": 4,
  "method": "tools/call",
  "params": {
    "name": "correct_meal",
    "arguments": {
      "id": "00000001-1111-4111-8111-111111111111",
      "text": "It was black coffee."
    }
  }
}
```

Example response (the actual JSON-RPC envelope):

```json response
{
  "jsonrpc": "2.0",
  "id": 4,
  "result": {
    "content": [
      {
        "type": "text",
        "text": "{\"id\":\"00000001-1111-4111-8111-111111111111\",\"comment\":{\"id\":\"00000002-1111-4111-8111-111111111111\",\"post_id\":\"00000001-1111-4111-8111-111111111111\",\"author\":\"user\",\"body\":\"It was black coffee.\",\"created_at\":\"2026-11-22T08:00:00.000Z\",\"reverted_at\":null,\"message\":null},\"status\":\"queued\"}"
      }
    ]
  }
}
```

## Limits

- 60 calls per minute per token, shared by MCP and the HTTP API. Each MCP batch entry counts; an over-limit batch is refused as a whole before any tool runs. Retry in the next minute after HTTP 429.
- The whole request body is limited to 65536 bytes, including multibyte text. Exceeding it returns HTTP 413.
- A token name is nonblank, at most 40 Unicode characters after trimming, and cannot contain NUL.
- Meal captions are nonblank, at most 2000 UTF-16 code units, and cannot contain NUL. Corrections are nonblank, at most 4000 UTF-16 code units, and cannot contain NUL.
- eaten_at must be in the past (or equal to now), contain a time-zone offset or Z, and be an ISO date-time. The default is the server's current time. Date ranges accept ISO dates; from must not be after to.
- list_meals defaults to 20 meals, with an integer limit from 1 through 50.

## HTTP API

GET /api/agent/openapi.json returns the public OpenAPI description without a token or account data.

Use the same Bearer header. POST bodies are JSON. Successful reads return
HTTP 200 and successful writes return HTTP 201. HTTP results are the tool data
objects directly, without the JSON-RPC envelope or text-content wrapper.

- POST /api/agent/meals: log_meal fields caption and optional eaten_at.
- GET /api/agent/meals: list_meals query parameters from, to and limit.
- GET /api/agent/meals/<id>: get_meal, with the UUID in the path.
- POST /api/agent/meals/<id>: correct_meal, with JSON body {"text":"the correction"}.

## Ownership and unsupported operations

Read-write tokens can post meals, read their owner's meals and add corrections. Agents with read-only tokens can only read meals. Tokens
cannot delete meals, access other people's meals, change accounts or see
passwords. There is no photo-upload tool, batch
meal mutation tool or subscription API. Do not infer extra tools or access modes
from HTTP paths. The schemas above are the supported MCP surface.

Agent posts remain the owner's posts, marked via the agent's name. Profile →
Agents shows activity and allows revocation. Revocation applies on the next
request and preserves existing posts and activity. Do not put tokens in public
URLs, repository files, logs or a shared conversation. The guide endpoints are
public and contain no personal data. A ready meal's totals reflect consumed
nutrition: calories (kcal), protein_g, carbs_g, fat_g, fibre_g, sugar_g (grams),
and sodium_mg (milligrams), each a number or null. null means unavailable rather than zero. A partial total can include
missing item names. Summary text remains English in the agent interface.

## Errors

Read-only write attempts return HTTP 403. A read-only MCP batch containing a write is refused before any entry runs. A read-write key in an address also returns HTTP 403.

There are three distinct response forms. Transport or authentication failures
return an HTTP error status and {"error":"English message"}. Tool failures
return HTTP 200 with a result containing isError: true and content entries whose
type is text and whose text is the plain text message. A JSON-RPC error uses an
error object with code and message, rather than a tool result. Protocol errors
normally use HTTP 200 as well. Check both the HTTP status and the result envelope.

The message_code values below identify reference entries; they are internal
identifiers, not additional fields promised in wire responses. statuses lists
HTTP statuses from the service/transport path; a service error inside tools/call
is wrapped as the HTTP 200 tool failure described above. rpcCode is present only
for protocol errors. No error includes a credential. HTTP 500 can also carry the
generic failure message; fix the failed operation visibly before trying again.

```json errors
[
  {
    "message_code": "route_5e56bcb7c8d1",
    "message": "Enter a name up to 40 characters.",
    "statuses": [
      400
    ]
  },
  {
    "message_code": "route_e9844fc0e758",
    "message": "The token could not be created.",
    "statuses": [
      503
    ]
  },
  {
    "message_code": "route_9ebe5656058e",
    "message": "Token required",
    "statuses": [
      401
    ]
  },
  {
    "message_code": "route_eae7adbc54c7",
    "message": "Token could not be checked",
    "statuses": [
      503
    ]
  },
  {
    "message_code": "route_3e6b7ba7b910",
    "message": "Call limit could not be checked",
    "statuses": [
      503
    ]
  },
  {
    "message_code": "route_802600d12446",
    "message": "Too many requests",
    "statuses": [
      429
    ]
  },
  {
    "message_code": "route_4441b4b45947",
    "message": "Token not found",
    "statuses": [
      404
    ]
  },
  {
    "message_code": "route_f60c824125e6",
    "message": "Invalid JSON",
    "statuses": [
      400
    ]
  },
  {
    "message_code": "route_91d213c5adb6",
    "message": "The request could not be completed",
    "statuses": [
      500
    ]
  },
  {
    "message_code": "route_c88c8ae8515e",
    "message": "Enter a meal up to 2000 characters",
    "statuses": [
      400
    ]
  },
  {
    "message_code": "route_9ab6fd52348f",
    "message": "Use an ISO time with a time-zone offset",
    "statuses": [
      400
    ]
  },
  {
    "message_code": "route_f6ff28f5e782",
    "message": "Time eaten must be in the past",
    "statuses": [
      400
    ]
  },
  {
    "message_code": "route_e3ebaa16dd9d",
    "message": "Not found",
    "statuses": [
      404
    ]
  },
  {
    "message_code": "route_1e0443a0f2c1",
    "message": "The meal could not be read",
    "statuses": [
      503
    ]
  },
  {
    "message_code": "route_a5adf0a4e619",
    "message": "Agent activity could not be saved",
    "statuses": [
      503
    ]
  },
  {
    "message_code": "route_c31449d6d045",
    "message": "The meal could not be posted",
    "statuses": [
      503
    ]
  },
  {
    "message_code": "route_644b13e9d68e",
    "message": "Limit must be between 1 and 50",
    "statuses": [
      400
    ]
  },
  {
    "message_code": "route_9588923e9714",
    "message": "Invalid date range",
    "statuses": [
      400
    ]
  },
  {
    "message_code": "route_077b160e9e33",
    "message": "Meals could not be read",
    "statuses": [
      503
    ]
  },
  {
    "message_code": "route_430f651d1ea0",
    "message": "The meal thread could not be read",
    "statuses": [
      503
    ]
  },
  {
    "message_code": "route_8d4ba958c623",
    "message": "Enter a correction up to 4000 characters",
    "statuses": [
      400
    ]
  },
  {
    "message_code": "route_57691a365e05",
    "message": "The correction could not be saved",
    "statuses": [
      404,
      503
    ]
  },
  {
    "message_code": "route_31ddb0abd2ff",
    "message": "Unknown tool",
    "statuses": [
      400
    ]
  },
  {
    "message_code": "route_66228a295b6f",
    "message": "Request too large",
    "statuses": [
      413
    ]
  },
  {
    "message_code": "route_65837ce7a4be",
    "message": "Parse error",
    "statuses": [
      200
    ],
    "rpcCode": -32700
  },
  {
    "message_code": "route_97b1d0e9352f",
    "message": "Invalid Request",
    "statuses": [
      200
    ],
    "rpcCode": -32600
  },
  {
    "message_code": "route_7a57cdae960d",
    "message": "Invalid params",
    "statuses": [
      200
    ],
    "rpcCode": -32602
  },
  {
    "message_code": "route_a362d1ab7712",
    "message": "Method not found",
    "statuses": [
      200
    ],
    "rpcCode": -32601
  },
  {
    "message_code": "agentReadOnly",
    "message": "This key is read-only.",
    "statuses": [
      403
    ]
  },
  {
    "message_code": "agentAddressReadOnly",
    "message": "Only read-only keys can be used in an address.",
    "statuses": [
      403
    ]
  },
  {
    "message_code": "agentModeInvalid",
    "message": "Choose read-only or read-write.",
    "statuses": [
      400
    ]
  }
]
```
