# n8n-nodes-pegalaunchpad

This is an n8n community node that lets you interact with the **Pega Launchpad** DX API directly from your n8n workflows.

[n8n](https://n8n.io/) is a [fair-code licensed](https://docs.n8n.io/reference/license/) workflow automation platform.

## Features

| Resource       | Operations |
|----------------|------------|
| **Case**       | Create, Get, Get Many, Get Attachments, Get History, Query Cases |
| **Attachment** | Get, Delete, Link to Case, Upload |
| **Assignment** | Get, Perform Action |
| **Pulse**      | Add, Get, Reply |
| **User**       | Create Persona, Get Many, Mark as Active, Mark as Inactive |
| **Agent**      | Initiate Conversation, Send Message, Get Final Response |

## Prerequisites

- An [n8n](https://n8n.io/) instance (self-hosted or cloud)
- A Pega Launchpad instance with an **OAuth2 Client Credentials** profile configured  
  ([Pega docs: Configure OAuth2](https://docs.pega.com/bundle/launchpad/page/platform/launchpad/configure-oauth2-authentication-profile.html))

## Installation

### Community Nodes (recommended)

1. Go to **Settings → Community Nodes** in your n8n instance.
2. Select **Install a community node**.
3. Enter `n8n-nodes-pegalaunchpad` and click **Install**.

### Manual installation

```bash
cd ~/.n8n
npm install n8n-nodes-pegalaunchpad
```

Then restart n8n.

## Credentials

1. In n8n, create a new credential of type **Pega Launchpad OAuth2 API**.
2. Fill in:
   - **Base URL** — Your Pega Launchpad instance URL (e.g. `https://my-org.pegalaunchpad.io`)
   - **Access Token URL** — The OAuth2 token endpoint (e.g. `https://my-org.pegalaunchpad.io/prweb/PRRestService/oauth2/v1/token`)
   - **Client ID** / **Client Secret** — From your Pega OAuth2 profile
   - **Scope** _(optional)_

## Compatibility

Tested with n8n version 1.x.

## License

[MIT](LICENSE)
